const hre = require("hardhat");
const { ethers } = hre;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function decodeRevertReason(data) {
  if (!data || data === "0x") return "(no reason)";
  try {
    if (data.startsWith("0x08c379a0")) {
      return ethers.toUtf8String("0x" + data.slice(10));
    }
    return data;
  } catch {
    return data;
  }
}

async function main() {
  const signers = await ethers.getSigners();
  const [deployer, g1, g2, g3, beneficiary, attacker] = signers;

  const chainId = (await ethers.provider.getNetwork()).chainId;
  const isHardhat = chainId === 31337n;
  console.log("network chainId:", chainId.toString(), isHardhat ? "(in-memory)" : "(external)");

  const EP = await ethers.getContractFactory("EntryPoint");
  const ep = await EP.deploy();
  await ep.waitForDeployment();

  const DV = await ethers.getContractFactory("DemoVerifier");
  const dv = await DV.deploy();
  await dv.waitForDeployment();

  const AF = await ethers.getContractFactory("AccountFactory");
  const factory = await AF.deploy(await ep.getAddress());
  await factory.waitForDeployment();

  const H = (addr) => ethers.keccak256(ethers.zeroPadValue(addr, 32));
  const ownerHash = H(deployer.address);
  const h1 = H(g1.address);
  const h2 = H(g2.address);
  const h3 = H(g3.address);
  const bHash = H(beneficiary.address);
  const dvAddr = await dv.getAddress();
  const salt = BigInt(Date.now());

  const args = [ownerHash, dvAddr, dvAddr, dvAddr, [h1, h2, h3], 2, 60, bHash, salt];
  const accountAddr = await factory.createAccountWithVerifiers.staticCall(...args);
  await (await factory.createAccountWithVerifiers(...args)).wait();
  const account = await ethers.getContractAt("ZkECDSAA", accountAddr);
  await (await deployer.sendTransaction({ to: accountAddr, value: ethers.parseEther("5") })).wait();
  await (await ep.depositTo(accountAddr, { value: ethers.parseEther("3") })).wait();

  async function buildOp(signerHash, authType, innerCallData, nonceKey = 0) {
    const callData = account.interface.encodeFunctionData("execute", [accountAddr, 0, innerCallData]);
    const signature = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "bytes32", "bytes"],
      [authType, signerHash, "0x"]
    );
    return {
      sender: accountAddr,
      nonce: await ep.getNonce(accountAddr, nonceKey),
      initCode: "0x",
      callData,
      callGasLimit: 900000n,
      verificationGasLimit: 2200000n,
      preVerificationGas: 120000n,
      maxFeePerGas: ethers.parseUnits("30", "gwei"),
      maxPriorityFeePerGas: ethers.parseUnits("10", "gwei"),
      paymasterAndData: "0x",
      signature,
    };
  }

  // 直接以 EntryPoint 身份模拟 validateUserOp，拿到精确 revert 原因
  async function validateOp(op) {
    const hash = await ep.getUserOpHash(op);
    try {
      await ethers.provider.call({
        from: await ep.getAddress(),
        to: accountAddr,
        data: account.interface.encodeFunctionData("validateUserOp", [op, hash, 0]),
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.reason || e.shortMessage || decodeRevertReason(e.data) };
    }
  }

  async function submitOp(op) {
    const tx = await ep.handleOps([op], deployer.address);
    const rc = await tx.wait();
    const parsed = rc.logs
      .map((l) => { try { return ep.interface.parseLog(l); } catch { return null; } })
      .filter(Boolean);
    const ev = parsed.find((p) => p.name === "UserOperationEvent");
    return { success: ev ? ev.args.success : null, hash: tx.hash };
  }

  async function advance(seconds) {
    if (isHardhat) {
      await hre.network.provider.send("evm_increaseTime", [seconds]);
      await hre.network.provider.send("evm_mine");
    } else {
      await sleep((seconds + 1) * 1000);
    }
  }

  let failures = 0;
  function check(name, cond, detail = "") {
    if (cond) {
      console.log("  PASS  " + name);
    } else {
      failures += 1;
      console.log("  FAIL  " + name + (detail ? "  -> " + detail : ""));
    }
  }

  const block = await ethers.provider.getBlock("latest");
  const deadline = block.timestamp + 600;
  const newOwner = H(attacker.address);
  const newOwner2 = H(g3.address);

  console.log("\naccount:", accountAddr);
  console.log("threshold:", (await account.recoveryThreshold()).toString(), "pendingPeriod:", (await account.pendingPeriod()).toString());

  // 0. 设置较短的 recovery timelock 便于测试
  const setTimelockOp = await buildOp(ownerHash, 1, account.interface.encodeFunctionData("setRecoveryTimelockPeriod", [5]));
  check("owner 设置 recoveryTimelockPeriod=5", (await submitOp(setTimelockOp)).success === true);
  check("recoveryTimelockPeriod == 5", (await account.recoveryTimelockPeriod()).toString() === "5");

  // 1. 外部 EOA 直接 proposeRecovery 必须 revert
  let direct = "unexpected success";
  try {
    await account.connect(attacker).proposeRecovery.staticCall(newOwner, deadline);
  } catch (e) {
    direct = e.reason || e.shortMessage || decodeRevertReason(e.data);
  }
  check("外部 EOA 直接 proposeRecovery 被拒绝", /ONLY_SELF/.test(direct), direct);

  // 2. Guardian 通过 UserOp 发起提案
  const proposeOp = await buildOp(h1, 2, account.interface.encodeFunctionData("proposeRecovery", [newOwner, deadline]));
  const proposeVal = await validateOp(proposeOp);
  check("guardian proposeRecovery 通过 validateUserOp", proposeVal.ok, proposeVal.reason);
  check("guardian proposeRecovery 上链成功", (await submitOp(proposeOp)).success === true);
  check("链上 deadline 已写入", (await account.recoveries(newOwner)).deadline > 0n);

  // 3. G1 以自己身份投票
  const approve1 = await buildOp(h1, 2, account.interface.encodeFunctionData("approveRecovery", [newOwner, h1]));
  check("G1 approveRecovery(h1) 成功", (await submitOp(approve1)).success === true);
  check("approvalCount == 1", (await account.getApprovalCount(newOwner)).toString() === "1");

  // 4. G1 冒充 G2 投票必须失败（P0 核心修复）
  const forge = await buildOp(h1, 2, account.interface.encodeFunctionData("approveRecovery", [newOwner, h2]));
  const forgeVal = await validateOp(forge);
  check("G1 冒充 G2 投票被拒绝", !forgeVal.ok && /GUARDIAN_MISMATCH/.test(forgeVal.reason), forgeVal.reason);

  // 5. G2 以自己身份投票，达到阈值
  const approve2 = await buildOp(h2, 2, account.interface.encodeFunctionData("approveRecovery", [newOwner, h2]));
  check("G2 approveRecovery(h2) 成功", (await submitOp(approve2)).success === true);
  const rec = await account.recoveries(newOwner);
  check("approvalCount == 2 (阈值)", rec.approvalCount.toString() === "2");
  check("executionTime 已设置", rec.executionTime > 0n);

  // 6. 外部 EOA 无法重置投票
  try {
    await account.connect(attacker).proposeRecovery.staticCall(newOwner, deadline + 100);
    direct = "unexpected success";
  } catch (e) {
    direct = e.reason || e.shortMessage || decodeRevertReason(e.data);
  }
  check("外部 EOA 无法重置投票/Timelock", /ONLY_SELF/.test(direct), direct);
  check("approvalCount 仍为 2", (await account.getApprovalCount(newOwner)).toString() === "2");

  // 7. Owner 在 Timelock 期间取消恢复
  const cancelOp = await buildOp(ownerHash, 1, account.interface.encodeFunctionData("cancelRecovery", [newOwner]));
  check("owner cancelRecovery 成功", (await submitOp(cancelOp)).success === true);
  check("cancel 后 approvalCount == 0", (await account.getApprovalCount(newOwner)).toString() === "0");

  // 8. 重新提案 -> 投票 -> 等待 -> 执行
  const propose2 = await buildOp(h1, 2, account.interface.encodeFunctionData("proposeRecovery", [newOwner2, deadline]));
  check("重新 proposeRecovery 成功", (await submitOp(propose2)).success === true);
  check("G1 对新提案投票", (await submitOp(await buildOp(h1, 2, account.interface.encodeFunctionData("approveRecovery", [newOwner2, h1])))).success === true);
  check("G2 对新提案投票", (await submitOp(await buildOp(h2, 2, account.interface.encodeFunctionData("approveRecovery", [newOwner2, h2])))).success === true);
  await advance(6);
  const executeOp = await buildOp(h1, 2, account.interface.encodeFunctionData("executeRecovery", [newOwner2]));
  check("Timelock 到期后 executeRecovery 成功", (await submitOp(executeOp)).success === true);
  check("owner 已变更为 newOwner2", (await account.owner()) === newOwner2);

  // changeOwner 会清空旧受益人，新 owner 需要重新添加后才能继续测试继承
  const reAddBeneficiary = await buildOp(newOwner2, 1, account.interface.encodeFunctionData("setBeneficiary", [bHash]));
  check("新 owner 重新添加受益人", (await submitOp(reAddBeneficiary)).success === true);

  // 9. 继承：受益人发起，Owner 在等待期内拒绝
  const inheritOp = await buildOp(bHash, 3, account.interface.encodeFunctionData("proposeInheritance", [bHash]));
  const inheritVal = await validateOp(inheritOp);
  check("受益人 proposeInheritance 通过 validateUserOp", inheritVal.ok, inheritVal.reason);
  check("受益人 proposeInheritance 成功", (await submitOp(inheritOp)).success === true);
  check("inheritanceCount == 1", (await account.inheritanceCount()).toString() === "1");

  const rejectOp = await buildOp(newOwner2, 1, account.interface.encodeFunctionData("rejectInheritance", [1]));
  const rejectVal = await validateOp(rejectOp);
  check("Owner 在等待期内 rejectInheritance 通过 validateUserOp", rejectVal.ok, rejectVal.reason);
  check("Owner 在等待期内 rejectInheritance 成功", (await submitOp(rejectOp)).success === true);
  const inh = await account.inheritances(1);
  check("reject 后 succeed == false", inh.succeed === false);

  const lateExecuteData = account.interface.encodeFunctionData("executeInheritance", [bHash, 1]);
  try {
    await ethers.provider.call({ from: accountAddr, to: accountAddr, data: lateExecuteData });
    check("被拒绝后受益人无法再执行继承", false, "unexpected success");
  } catch (e) {
    const reason = e.reason || e.shortMessage || decodeRevertReason(e.data);
    check("被拒绝后受益人无法再执行继承", /INVALID_ACTION/.test(reason), reason);
  }

  // 10. 受益人身份绑定：B1 不能替另一个受益人发起
  const secondBeneficiary = H(signers[6] ? signers[6].address : attacker.address);
  const addB2 = await buildOp(newOwner2, 1, account.interface.encodeFunctionData("setBeneficiary", [secondBeneficiary]));
  check("Owner 添加第二个受益人", (await submitOp(addB2)).success === true);
  const wrongBen = await buildOp(bHash, 3, account.interface.encodeFunctionData("proposeInheritance", [secondBeneficiary]));
  const wrongVal = await validateOp(wrongBen);
  check("受益人不能替他人发起继承", !wrongVal.ok && /BENEFICIARY_MISMATCH/.test(wrongVal.reason), wrongVal.reason);

  console.log("\n" + (failures === 0 ? "ALL P0 CHECKS PASSED" : failures + " CHECK(S) FAILED"));
  if (failures !== 0) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
