const { ethers } = require("hardhat");
const fs = require("fs");

async function main() {
  console.log("═══════════════════════════════════════════════");
  console.log("  Mock4337Account 本地演示账户部署脚本");
  console.log("═══════════════════════════════════════════════\n");

  const [deployer] = await ethers.getSigners();
  console.log("部署者地址:", deployer.address);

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

  const Mock4337Account = await ethers.getContractFactory("Mock4337Account");
  const account = await Mock4337Account.deploy(entryPointAddr);
  await account.waitForDeployment();
  const accountAddr = await account.getAddress();
  console.log("✓ Mock4337Account:", accountAddr);

  const fundAmount = process.env.MOCK_ACCOUNT_FUND || "1";
  try {
    console.log(`  向 Mock4337Account 转入 ${fundAmount} ETH...`);
    const fundTx = await deployer.sendTransaction({
      to: accountAddr,
      value: ethers.parseEther(fundAmount),
    });
    await fundTx.wait();
    console.log("  ✓ Mock account ETH 转入完成");
  } catch (e) {
    console.log("  ⚠ Mock account 转入失败:", e.message?.slice(0, 80));
  }

  const depositAmount = process.env.MOCK_ACCOUNT_DEPOSIT || "2";
  try {
    const EntryPoint = await ethers.getContractAt("EntryPoint", entryPointAddr);
    console.log(`  向 EntryPoint 为 Mock4337Account 存入 ${depositAmount} ETH deposit...`);
    const depositTx = await EntryPoint.depositTo(accountAddr, {
      value: ethers.parseEther(depositAmount),
    });
    await depositTx.wait();
    console.log("  ✓ Mock account EntryPoint deposit 完成");
  } catch (e) {
    console.log("  ⚠ Mock account deposit 失败:", e.message?.slice(0, 80));
  }

  try {
    const deployment = JSON.parse(fs.readFileSync("deployment.json", "utf-8"));
    deployment.contracts.mock4337Account = accountAddr;
    deployment.mock4337Account = {
      address: accountAddr,
      fundAmount,
      depositAmount,
      deployedAt: new Date().toISOString(),
    };
    fs.writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
    console.log("  ✓ deployment.json 已更新");
  } catch {
    console.log("  ⚠ deployment.json 更新失败，请手动添加 mock4337Account 地址");
  }

  console.log("\n═══════════════════════════════════════════════");
  console.log("  后端 .env 可选更新：");
  console.log(`  MOCK_ACCOUNT_ADDRESS=${accountAddr}`);
  console.log("═══════════════════════════════════════════════");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("部署失败:", error);
    process.exit(1);
  });
