const { ethers } = require("hardhat");
const fs = require("fs");

async function main() {
  const [deployer] = await ethers.getSigners();
  const deployment = JSON.parse(fs.readFileSync("deployment.json", "utf-8"));

  const entryPointAddr = process.env.ENTRY_POINT_ADDRESS || deployment.contracts.entryPoint;
  const factoryAddr = process.env.ACCOUNT_FACTORY_ADDRESS || deployment.contracts.accountFactory;
  const roles = deployment.roles || {};
  const config = deployment.config || {};

  if (!entryPointAddr || !factoryAddr || !roles.owner?.hash) {
    throw new Error("deployment.json 缺少 EntryPoint、AccountFactory 或 owner hash");
  }

  console.log("═══════════════════════════════════════════════");
  console.log("  Demo SmartAccount 强版本闭环部署脚本");
  console.log("═══════════════════════════════════════════════\n");
  console.log("部署者地址:", deployer.address);
  console.log("EntryPoint:", entryPointAddr);
  console.log("AccountFactory:", factoryAddr);

  const DemoVerifier = await ethers.getContractFactory("DemoVerifier");
  const demoVerifier = await DemoVerifier.deploy();
  await demoVerifier.waitForDeployment();
  const demoVerifierAddr = await demoVerifier.getAddress();
  console.log("✓ DemoVerifier:", demoVerifierAddr);

  const factory = await ethers.getContractAt("AccountFactory", factoryAddr);
  const ownerHash = roles.owner.hash;
  const guardians = [roles.guardian1?.hash, roles.guardian2?.hash, roles.guardian3?.hash].filter(Boolean);
  const threshold = config.threshold || 2;
  const pendingPeriod = config.pendingPeriod || 300;
  const beneficiaryHash = roles.beneficiary?.hash || ethers.ZeroHash;
  let salt = BigInt(process.env.DEMO_SMART_ACCOUNT_SALT || deployment.demoSmartAccount?.salt || 4337);

  let smartAccountAddr = await factory.createAccountWithVerifiers.staticCall(
    ownerHash,
    demoVerifierAddr,
    demoVerifierAddr,
    demoVerifierAddr,
    guardians,
    threshold,
    pendingPeriod,
    beneficiaryHash,
    salt
  );

  const existingCode = await ethers.provider.getCode(smartAccountAddr);
  if (existingCode !== "0x") {
    const existingAccount = await ethers.getContractAt("ZkECDSAA", smartAccountAddr);
    const existingVerifier = await existingAccount.verifier();
    const existingRecoveryVerifier = await existingAccount.recoveryVerifier();
    const existingInheritanceVerifier = await existingAccount.inheritanceVerifier();
    if (
      existingVerifier.toLowerCase() !== demoVerifierAddr.toLowerCase() ||
      existingRecoveryVerifier.toLowerCase() !== demoVerifierAddr.toLowerCase() ||
      existingInheritanceVerifier.toLowerCase() !== demoVerifierAddr.toLowerCase()
    ) {
      salt = BigInt(Date.now());
      smartAccountAddr = await factory.createAccountWithVerifiers.staticCall(
        ownerHash,
        demoVerifierAddr,
        demoVerifierAddr,
        demoVerifierAddr,
        guardians,
        threshold,
        pendingPeriod,
        beneficiaryHash,
        salt
      );
      console.log("旧 salt 对应账户 verifier 不匹配，改用新 salt:", salt.toString());
    }
  }

  console.log("预测 Demo SmartAccount:", smartAccountAddr);

  const createTx = await factory.createAccountWithVerifiers(
    ownerHash,
    demoVerifierAddr,
    demoVerifierAddr,
    demoVerifierAddr,
    guardians,
    threshold,
    pendingPeriod,
    beneficiaryHash,
    salt
  );
  const createReceipt = await createTx.wait();
  console.log("✓ Demo SmartAccount:", smartAccountAddr);
  console.log("✓ createAccount tx:", createReceipt.hash);

  const fundAmount = process.env.DEMO_SMART_ACCOUNT_FUND || "1";
  const fundTx = await deployer.sendTransaction({
    to: smartAccountAddr,
    value: ethers.parseEther(fundAmount),
  });
  await fundTx.wait();
  console.log(`✓ Demo SmartAccount 已转入 ${fundAmount} ETH`);

  const depositAmount = process.env.DEMO_SMART_ACCOUNT_DEPOSIT || "2";
  const entryPoint = await ethers.getContractAt("EntryPoint", entryPointAddr);
  const depositTx = await entryPoint.depositTo(smartAccountAddr, {
    value: ethers.parseEther(depositAmount),
  });
  await depositTx.wait();
  console.log(`✓ Demo SmartAccount EntryPoint deposit ${depositAmount} ETH`);

  // 演示环境：把 Recovery Timelock 从默认 1 天调短，方便在本地链走完整个恢复流程。
  // 生产环境不要这样做（保持 1 天以上，给原 Owner 留出取消窗口）。
  const demoTimelock = Number(process.env.DEMO_RECOVERY_TIMELOCK || 300);
  if (demoTimelock > 0) {
    const account = await ethers.getContractAt("ZkECDSAA", smartAccountAddr);
    const callData = account.interface.encodeFunctionData("execute", [
      smartAccountAddr,
      0,
      account.interface.encodeFunctionData("setRecoveryTimelockPeriod", [demoTimelock]),
    ]);
    const signature = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "bytes32", "bytes"],
      [1, ownerHash, "0x"]
    );
    const feeData = await ethers.provider.getFeeData();
    const userOp = {
      sender: smartAccountAddr,
      nonce: await entryPoint.getNonce(smartAccountAddr, 0),
      initCode: "0x",
      callData,
      callGasLimit: 300000n,
      verificationGasLimit: 1500000n,
      preVerificationGas: 100000n,
      maxFeePerGas: feeData.maxFeePerGas || ethers.parseUnits("20", "gwei"),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || ethers.parseUnits("10", "gwei"),
      paymasterAndData: "0x",
      signature,
    };
    const timelockTx = await entryPoint.handleOps([userOp], deployer.address);
    await timelockTx.wait();
    console.log(`✓ Demo recoveryTimelockPeriod = ${demoTimelock}s`);
  }

  deployment.contracts.demoVerifier = demoVerifierAddr;
  deployment.contracts.demoSmartAccount = smartAccountAddr;
  deployment.demoSmartAccount = {
    address: smartAccountAddr,
    ownershipVerifier: demoVerifierAddr,
    recoveryVerifier: demoVerifierAddr,
    inheritanceVerifier: demoVerifierAddr,
    ownerHash,
    guardians,
    threshold,
    pendingPeriod,
    beneficiaryHash,
    salt: salt.toString(),
    fundAmount,
    depositAmount,
    recoveryTimelock: demoTimelock,
    deployedAt: new Date().toISOString(),
  };

  fs.writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
  console.log("✓ deployment.json 已更新");
  console.log("\n后端可选 .env:");
  console.log(`DEMO_VERIFIER_ADDRESS=${demoVerifierAddr}`);
  console.log(`DEMO_SMART_ACCOUNT_ADDRESS=${smartAccountAddr}`);
  console.log("═══════════════════════════════════════════════");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("部署失败:", error);
    process.exit(1);
  });
