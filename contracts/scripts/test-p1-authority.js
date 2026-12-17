const hre = require("hardhat");
const { ethers } = hre;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function decodeRevertReason(data) {
  if (!data || data === "0x") return "(no reason)";
  try {
    if (data.startsWith("0x08c379a0")) return ethers.toUtf8String("0x" + data.slice(10));
    return data;
  } catch {
    return data;
  }
}

async function main() {
  const signers = await ethers.getSigners();
  const [deployer, g1, g2, g3, beneficiary] = signers;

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

  const args = [ownerHash, dvAddr, dvAddr, dvAddr, [h1, h2, h3], 2, 5, bHash, salt];
  const accountAddr = await factory.createAccountWithVerifiers.staticCall(...args);
  await (await factory.createAccountWithVerifiers(...args)).wait();
  const account = await ethers.getContractAt("ZkECDSAA", accountAddr);
  await (await deployer.sendTransaction({ to: accountAddr, value: ethers.parseEther("5") })).wait();
  await (await ep.depositTo(accountAddr, { value: ethers.parseEther("3") })).wait();

  async function buildOp(signerHash, authType, innerCallData) {
    const callData = account.interface.encodeFunctionData("execute", [accountAddr, 0, innerCallData]);
    const signature = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "bytes32", "bytes"],
      [authType, signerHash, "0x"]
    );
    return {
      sender: accountAddr,
      nonce: await ep.getNonce(accountAddr, 0),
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
    const fail = parsed.find((p) => p.name === "UserOperationRevertReason");
    return {
      success: ev ? ev.args.success : null,
      revertReason: fail ? decodeRevertReason(fail.args.revertReason) : null,
    };
  }

  async function selfCall(callData) {
    try {
      await ethers.provider.call({ from: accountAddr, to: accountAddr, data: callData });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.reason || e.shortMessage || decodeRevertReason(e.data) };
    }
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
    if (cond) console.log("  PASS  " + name);
    else { failures += 1; console.log("  FAIL  " + name + (detail ? "  -> " + detail : "")); }
  }

  console.log("account:", accountAddr);
  const setTimelock = await buildOp(ownerHash, 1, account.interface.encodeFunctionData("setRecoveryTimelockPeriod", [5]));
  check("设置 recoveryTimelockPeriod=5", (await submitOp(setTimelock)).success === true);

  console.log("\n[A0] Owner 不能代 Guardian 投票");
  const ownerForge = await buildOp(
    ownerHash,
    1,
    account.interface.encodeFunctionData("approveRecovery", [
      ethers.keccak256(ethers.toUtf8Bytes("p1-owner-forge")),
      h1,
    ])
  );
  const ownerForgeVal = await validateOp(ownerForge);
  check("owner approveRecovery 被拒绝", !ownerForgeVal.ok && /OWNER_CANNOT_APPROVE/.test(ownerForgeVal.reason), ownerForgeVal.reason);

  // A. removeBeneficiary
  console.log("\n[A] removeBeneficiary / setBeneficiary");
  const removeB = await buildOp(ownerHash, 1, account.interface.encodeFunctionData("removeBeneficiary", [bHash]));
  check("Owner removeBeneficiary 成功", (await submitOp(removeB)).success === true);
  check("beneficiaries(bHash) == false", (await account.beneficiaries(bHash)) === false);

  const beneficiaryPropose = await buildOp(bHash, 3, account.interface.encodeFunctionData("proposeInheritance", [bHash]));
  const removedVal = await validateOp(beneficiaryPropose);
  check("被移除受益人无法通过 validateUserOp", !removedVal.ok && /INVALID_AUTHORITY/.test(removedVal.reason), removedVal.reason);

  const addB = await buildOp(ownerHash, 1, account.interface.encodeFunctionData("setBeneficiary", [bHash]));
  check("Owner setBeneficiary 重新添加成功", (await submitOp(addB)).success === true);
  check("beneficiaries(bHash) == true", (await account.beneficiaries(bHash)) === true);

  // B. changeOwner 清空旧权限 + 作废 pending 提案
  console.log("\n[B] changeOwner 清理权限与 pending 提案");
  const newOwner = ethers.keccak256(ethers.toUtf8Bytes("p1-new-owner"));
  const block = await ethers.provider.getBlock("latest");
  const longDeadline = block.timestamp + 600;

  // 先挂一个继承提案
  const inheritOp = await buildOp(bHash, 3, account.interface.encodeFunctionData("proposeInheritance", [bHash]));
  check("受益人 proposeInheritance 成功", (await submitOp(inheritOp)).success === true);
  check("inheritanceCount == 1", (await account.inheritanceCount()).toString() === "1");

  // R1、R2 两个恢复提案都达到阈值
  for (const [name, target] of [["R1", newOwner], ["R2", ethers.keccak256(ethers.toUtf8Bytes("p1-pending-owner"))]]) {
    const propose = await buildOp(h1, 2, account.interface.encodeFunctionData("proposeRecovery", [target, longDeadline]));
    check(name + " propose 成功", (await submitOp(propose)).success === true);
    const a1 = await buildOp(h1, 2, account.interface.encodeFunctionData("approveRecovery", [target, h1]));
    check(name + " G1 approve 成功", (await submitOp(a1)).success === true);
    const a2 = await buildOp(h2, 2, account.interface.encodeFunctionData("approveRecovery", [target, h2]));
    check(name + " G2 approve 成功", (await submitOp(a2)).success === true);
  }
  await advance(6);
  const execR1 = await buildOp(h1, 2, account.interface.encodeFunctionData("executeRecovery", [newOwner]));
  check("执行 R1 成功，owner 变更", (await submitOp(execR1)).success === true && (await account.owner()) === newOwner);
  check("旧 guardian h1 已失效", (await account.guardians(h1)) === false);
  check("旧 guardian h2 已失效", (await account.guardians(h2)) === false);
  check("旧 beneficiary 已失效", (await account.beneficiaries(bHash)) === false);

  const r2 = ethers.keccak256(ethers.toUtf8Bytes("p1-pending-owner"));
  const staleR = await selfCall(account.interface.encodeFunctionData("executeRecovery", [r2]));
  check("旧 pending recovery 失效 (RECOVERY_STALE)", !staleR.ok && /RECOVERY_STALE/.test(staleR.reason), staleR.reason);

  const staleI = await selfCall(account.interface.encodeFunctionData("executeInheritance", [bHash, 1]));
  check("旧 pending inheritance 失效 (INHERITANCE_STALE)", !staleI.ok && /INHERITANCE_STALE/.test(staleI.reason), staleI.reason);

  const staleReject = await selfCall(account.interface.encodeFunctionData("rejectInheritance", [1]));
  check("旧继承提案无法再 reject (INHERITANCE_STALE)", !staleReject.ok && /INHERITANCE_STALE/.test(staleReject.reason), staleReject.reason);

  // C. 新 owner 重新添加角色
  console.log("\n[C] 新 Owner 重新添加/移除角色");
  const newSetG = await buildOp(newOwner, 1, account.interface.encodeFunctionData("setGuardian", [[h1, h2]]));
  check("新 owner setGuardian 成功", (await submitOp(newSetG)).success === true);
  check("新 guardian h1 生效", (await account.guardians(h1)) === true);
  check("新 guardian h2 生效", (await account.guardians(h2)) === true);

  const newSetB = await buildOp(newOwner, 1, account.interface.encodeFunctionData("setBeneficiary", [bHash]));
  check("新 owner setBeneficiary 成功", (await submitOp(newSetB)).success === true);
  check("新 beneficiary 生效", (await account.beneficiaries(bHash)) === true);

  const rmG = await buildOp(newOwner, 1, account.interface.encodeFunctionData("removeGuardian", [[h1]]));
  check("新 owner removeGuardian 成功", (await submitOp(rmG)).success === true);
  check("guardian h1 已移除", (await account.guardians(h1)) === false);

  const rmB = await buildOp(newOwner, 1, account.interface.encodeFunctionData("removeBeneficiary", [bHash]));
  check("新 owner removeBeneficiary 成功", (await submitOp(rmB)).success === true);
  check("beneficiary 已移除", (await account.beneficiaries(bHash)) === false);

  console.log("\n" + (failures === 0 ? "ALL P1 AUTHORITY CHECKS PASSED" : failures + " CHECK(S) FAILED"));
  if (failures !== 0) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
