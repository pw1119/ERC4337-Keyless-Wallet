const { ethers } = require("hardhat");
const fs = require("fs");

async function main() {
  console.log("═══════════════════════════════════════════════");
  console.log("  AnonAAPaymaster 单独部署脚本");
  console.log("═══════════════════════════════════════════════\n");

  const [deployer] = await ethers.getSigners();
  console.log("部署者地址:", deployer.address);

  // 读取已部署的 EntryPoint 地址
  let entryPointAddr = process.env.ENTRY_POINT_ADDRESS;
  if (!entryPointAddr) {
    try {
      const deployment = JSON.parse(fs.readFileSync("deployment.json", "utf-8"));
      entryPointAddr = deployment.contracts.entryPoint;
    } catch {
      throw new Error("请设置 ENTRY_POINT_ADDRESS 环境变量或确保 deployment.json 存在");
    }
  }
  console.log("EntryPoint:", entryPointAddr);

  // verifyingSigner 默认为 deployer
  const verifyingSigner = process.env.PAYMASTER_SIGNER || deployer.address;
  console.log("VerifyingSigner:", verifyingSigner);

  // 部署
  const AnonAAPaymaster = await ethers.getContractFactory("AnonAAPaymaster");
  const paymaster = await AnonAAPaymaster.deploy(entryPointAddr, verifyingSigner);
  await paymaster.waitForDeployment();
  const paymasterAddr = await paymaster.getAddress();
  console.log("✓ AnonAAPaymaster:", paymasterAddr);

  // 存入 deposit
  const depositAmount = process.env.PAYMASTER_DEPOSIT || "3";
  try {
    console.log(`  向 Paymaster 存入 ${depositAmount} ETH deposit...`);
    const tx = await paymaster.deposit({ value: ethers.parseEther(depositAmount) });
    await tx.wait();
    console.log("  ✓ Paymaster deposit 完成");
  } catch (e) {
    console.log("  ⚠ Deposit 失败:", e.message?.slice(0, 80));
  }

  // 更新 deployment.json
  try {
    const deployment = JSON.parse(fs.readFileSync("deployment.json", "utf-8"));
    deployment.contracts.paymaster = paymasterAddr;
    deployment.paymaster = {
      address: paymasterAddr,
      verifyingSigner,
      depositAmount,
      deployedAt: new Date().toISOString(),
    };
    fs.writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
    console.log("  ✓ deployment.json 已更新");
  } catch {
    console.log("  ⚠ deployment.json 更新失败，请手动添加 paymaster 地址");
  }

  console.log("\n═══════════════════════════════════════════════");
  console.log("  后端 .env 需要更新：");
  console.log(`  PAYMASTER_ADDRESS=${paymasterAddr}`);
  console.log("  PAYMASTER_ENABLED=true");
  console.log("═══════════════════════════════════════════════");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("部署失败:", error);
    process.exit(1);
  });
