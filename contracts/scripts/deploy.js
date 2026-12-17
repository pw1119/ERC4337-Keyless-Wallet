const { ethers } = require("hardhat");

async function main() {
  console.log("═══════════════════════════════════════════════");
  console.log("  AnonAA 合约部署脚本 - Geth 私链");
  console.log("═══════════════════════════════════════════════\n");

  // 获取部署者账户（Geth dev chain 的第一个解锁账户）
  const [deployer] = await ethers.getSigners();
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("部署者地址:", deployer.address);
  console.log("部署者余额:", ethers.formatEther(balance), "ETH\n");

  const network = await ethers.provider.getNetwork();
  console.log("网络 Chain ID:", network.chainId.toString());
  console.log("");

  // ─── Step 1: 部署 EntryPoint ────────────────────────
  console.log("[1/5] 部署 EntryPoint...");
  const EntryPoint = await ethers.getContractFactory("EntryPoint");
  const entryPoint = await EntryPoint.deploy();
  await entryPoint.waitForDeployment();
  const entryPointAddr = await entryPoint.getAddress();
  console.log("  ✓ EntryPoint:", entryPointAddr);

  // ─── Step 2: 部署三组独立 Verifier ──────────────────
  console.log("[2/5] 部署三组独立 Verifier (ownership/recovery/inheritance)...");
  const OwnershipVerifier = await ethers.getContractFactory("OwnershipVerifier");
  const ownershipVerifier = await OwnershipVerifier.deploy();
  await ownershipVerifier.waitForDeployment();
  const ownershipVerifierAddr = await ownershipVerifier.getAddress();
  const RecoveryVerifier = await ethers.getContractFactory("RecoveryVerifier");
  const recoveryVerifier = await RecoveryVerifier.deploy();
  await recoveryVerifier.waitForDeployment();
  const recoveryVerifierAddr = await recoveryVerifier.getAddress();
  const InheritanceVerifier = await ethers.getContractFactory("InheritanceVerifier");
  const inheritanceVerifier = await InheritanceVerifier.deploy();
  await inheritanceVerifier.waitForDeployment();
  const inheritanceVerifierAddr = await inheritanceVerifier.getAddress();
  const verifierAddr = ownershipVerifierAddr;
  console.log("  ✓ OwnershipVerifier:", ownershipVerifierAddr);
  console.log("  ✓ RecoveryVerifier:", recoveryVerifierAddr);
  console.log("  ✓ InheritanceVerifier:", inheritanceVerifierAddr);

  // ─── Step 3: 部署 AccountFactory ────────────────────
  console.log("[3/5] 部署 AccountFactory...");
  const AccountFactory = await ethers.getContractFactory("AccountFactory");
  const factory = await AccountFactory.deploy(entryPointAddr);
  await factory.waitForDeployment();
  const factoryAddr = await factory.getAddress();
  console.log("  ✓ AccountFactory:", factoryAddr);

  const implAddr = await factory.accountImplementation();
  console.log("  ✓ ZkECDSAA Implementation:", implAddr);

  // ─── Step 4: 部署 Paymaster ────────────────────────
  console.log("[4/5] 部署 AnonAAPaymaster...");
  const AnonAAPaymaster = await ethers.getContractFactory("AnonAAPaymaster");
  const paymaster = await AnonAAPaymaster.deploy(entryPointAddr, deployer.address);
  await paymaster.waitForDeployment();
  const paymasterAddr = await paymaster.getAddress();
  console.log("  ✓ AnonAAPaymaster:", paymasterAddr);

  // ─── Step 5: 创建测试智能账户 ──────────────────────
  console.log("[5/5] 创建测试智能账户...");

  // 使用 geth 账户的哈希作为 owner/guardian/beneficiary
  const accounts = await ethers.getSigners();
  const ownerAddr = accounts[0].address;
  const guardian1Addr = accounts[1].address;
  const guardian2Addr = accounts[2].address;
  const guardian3Addr = accounts[3].address;
  const beneficiaryAddr = accounts[4].address;

  // 计算 Pedersen-like hash（使用 keccak256 作为替代）
  const hashAddr = (addr) => ethers.keccak256(ethers.zeroPadValue(addr, 32));

  const ownerHash = hashAddr(ownerAddr);
  const guardian1Hash = hashAddr(guardian1Addr);
  const guardian2Hash = hashAddr(guardian2Addr);
  const guardian3Hash = hashAddr(guardian3Addr);
  const beneficiaryHash = hashAddr(beneficiaryAddr);

  console.log("  Owner:", ownerAddr, "→ hash:", ownerHash.slice(0, 18) + "...");
  console.log("  Guardian 1:", guardian1Addr);
  console.log("  Guardian 2:", guardian2Addr);
  console.log("  Guardian 3:", guardian3Addr);
  console.log("  Beneficiary:", beneficiaryAddr);

  const guardians = [guardian1Hash, guardian2Hash, guardian3Hash];
  const threshold = 2;
  const pendingPeriod = 300;
  const salt = 0;

  // 先用 staticCall 获取预测地址
  const smartAccountAddr = await factory.createAccountWithVerifiers.staticCall(
    ownerHash,
    ownershipVerifierAddr,
    recoveryVerifierAddr,
    inheritanceVerifierAddr,
    guardians,
    threshold,
    pendingPeriod,
    beneficiaryHash,
    salt
  );
  console.log("  预测地址:", smartAccountAddr);

  // 实际创建
  const tx = await factory.createAccountWithVerifiers(
    ownerHash,
    ownershipVerifierAddr,
    recoveryVerifierAddr,
    inheritanceVerifierAddr,
    guardians,
    threshold,
    pendingPeriod,
    beneficiaryHash,
    salt
  );
  const receipt = await tx.wait();
  console.log("  ✓ Smart Account (ZkECDSAA):", smartAccountAddr);
  console.log("  ✓ 部署 tx hash:", receipt.hash);

  // 给智能账户转一些 ETH
  try {
    console.log("\n  向智能账户转入 10 ETH...");
    const fundTx = await deployer.sendTransaction({
      to: smartAccountAddr,
      value: ethers.parseEther("10"),
    });
    await fundTx.wait();
    const accountBalance = await ethers.provider.getBalance(smartAccountAddr);
    console.log("  ✓ 智能账户余额:", ethers.formatEther(accountBalance), "ETH");
  } catch (e) {
    console.log("  ⚠ ETH 转入失败 (可稍后手动转入):", e.message?.slice(0, 80));
  }

  // 向 EntryPoint 存入 deposit
  try {
    console.log("  向 EntryPoint 存入 5 ETH deposit...");
    const depositTx = await entryPoint.depositTo(smartAccountAddr, {
      value: ethers.parseEther("5"),
    });
    await depositTx.wait();
    console.log("  ✓ EntryPoint deposit 完成");
  } catch (e) {
    console.log("  ⚠ Deposit 失败:", e.message?.slice(0, 80));
  }

  try {
    console.log("  向 Paymaster 存入 3 ETH deposit...");
    const paymasterDepositTx = await paymaster.deposit({
      value: ethers.parseEther("3"),
    });
    await paymasterDepositTx.wait();
    console.log("  ✓ Paymaster deposit 完成");
  } catch (e) {
    console.log("  ⚠ Paymaster deposit 失败:", e.message?.slice(0, 80));
  }

  // ─── 输出汇总 ──────────────────────────────────────
  console.log("\n═══════════════════════════════════════════════");
  console.log("  部署完成！合约地址汇总:");
  console.log("═══════════════════════════════════════════════");
  console.log("  EntryPoint:       ", entryPointAddr);
  console.log("  OwnershipVerifier:", ownershipVerifierAddr);
  console.log("  RecoveryVerifier: ", recoveryVerifierAddr);
  console.log("  InheritanceVerifier:", inheritanceVerifierAddr);
  console.log("  AccountFactory:   ", factoryAddr);
  console.log("  AnonAAPaymaster:  ", paymasterAddr);
  console.log("  ZkECDSAA Impl:    ", implAddr);
  console.log("  Smart Account:    ", smartAccountAddr);
  console.log("═══════════════════════════════════════════════");
  console.log("\n  角色映射:");
  console.log("  Owner:       ", ownerAddr);
  console.log("  Guardian 1:  ", guardian1Addr);
  console.log("  Guardian 2:  ", guardian2Addr);
  console.log("  Guardian 3:  ", guardian3Addr);
  console.log("  Beneficiary: ", beneficiaryAddr);
  console.log("═══════════════════════════════════════════════");

  // 输出 .env 配置
  const envConfig = `
# ═══ 已部署合约地址（Geth 私链 chainId:${network.chainId}）═══
ETH_RPC_URL=http://127.0.0.1:8545
CHAIN_ID=${network.chainId}
ENTRY_POINT_ADDRESS=${entryPointAddr}
ACCOUNT_FACTORY_ADDRESS=${factoryAddr}
ULTRA_VERIFIER_ADDRESS=${verifierAddr}
OWNERSHIP_VERIFIER_ADDRESS=${ownershipVerifierAddr}
RECOVERY_VERIFIER_ADDRESS=${recoveryVerifierAddr}
INHERITANCE_VERIFIER_ADDRESS=${inheritanceVerifierAddr}
PAYMASTER_ADDRESS=${paymasterAddr}
PAYMASTER_ENABLED=true
PAYMASTER_DAILY_LIMIT=10
PAYMASTER_ALLOWED_OPERATIONS=transfer,recovery,inheritance
SMART_ACCOUNT_ADDRESS=${smartAccountAddr}
ZKECDSAA_IMPL_ADDRESS=${implAddr}
`;
  console.log("\n  后端 .env 配置:");
  console.log(envConfig);

  // 保存部署结果到文件
  const fs = require("fs");
  const deployResult = {
    network: { chainId: Number(network.chainId), name: "geth-dev" },
    deployer: deployer.address,
    contracts: {
      entryPoint: entryPointAddr,
      ultraVerifier: verifierAddr,
      ownershipVerifier: ownershipVerifierAddr,
      recoveryVerifier: recoveryVerifierAddr,
      inheritanceVerifier: inheritanceVerifierAddr,
      accountFactory: factoryAddr,
      paymaster: paymasterAddr,
      zkECDSAAImpl: implAddr,
      smartAccount: smartAccountAddr,
    },
    roles: {
      owner: { address: ownerAddr, hash: ownerHash },
      guardian1: { address: guardian1Addr, hash: guardian1Hash },
      guardian2: { address: guardian2Addr, hash: guardian2Hash },
      guardian3: { address: guardian3Addr, hash: guardian3Hash },
      beneficiary: { address: beneficiaryAddr, hash: beneficiaryHash },
    },
    config: { threshold, pendingPeriod, salt },
    deployedAt: new Date().toISOString(),
  };

  fs.writeFileSync(
    "deployment.json",
    JSON.stringify(deployResult, null, 2)
  );
  console.log("  部署结果已保存到 contracts/deployment.json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("部署失败:", error);
    process.exit(1);
  });
