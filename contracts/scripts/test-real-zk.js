const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { ethers } = hre;

const PROJECT = "C:/Users/pw/Desktop/毕业设计/基于账户抽象（ERC-4337）的无私钥钱包与社交恢复系统设计与实现";
const CIRCUIT_DIR = path.join(PROJECT, "zk-ecdsAA-main/circuits/zkecdsa");
const NARGO = process.env.NARGO_BIN || "D:\\tools\\noir\\0.6.0\\nargo.exe";
const HARDHAT_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

// hash circuit 已确认的 Pedersen(Pedersen(eth_address))
const OWNER_HASH = "0x13ab2733d03b0c89ab8222acd18b002120fec289a54d5769536b3b758d8dc780";
const GUARDIAN1_HASH = "0x1c9fcea8cdb14e79710ec43e3f5a2c0b5c736586bd4a896c52033acab345577d";
const GUARDIAN2_HASH = "0x2cc5a2e55e9a482940665b3e3dc88a9e3b0cf90e6b4966f97c8b13fa686cfe5d";
const BENEFICIARY_HASH = "0x108206375df5b41c4d706cd9d4715c38781d22ee9ff66a5cb887bbec403dea74";

function tomlArray(hexOrBytes) {
  const bytes = typeof hexOrBytes === "string" ? ethers.getBytes(hexOrBytes) : hexOrBytes;
  return `[${Array.from(bytes).join(", ")}]`;
}

async function main() {
  const [deployer, , , , , target] = await ethers.getSigners();
  console.log("network:", (await ethers.provider.getNetwork()).chainId.toString());
  console.log("deployer:", deployer.address);

  const EntryPoint = await ethers.getContractFactory("EntryPoint");
  const ep = await EntryPoint.deploy();
  await ep.waitForDeployment();
  const OwnershipVerifier = await ethers.getContractFactory("OwnershipVerifier");
  const ownership = await OwnershipVerifier.deploy();
  await ownership.waitForDeployment();
  const RecoveryVerifier = await ethers.getContractFactory("RecoveryVerifier");
  const recovery = await RecoveryVerifier.deploy();
  await recovery.waitForDeployment();
  const InheritanceVerifier = await ethers.getContractFactory("InheritanceVerifier");
  const inheritance = await InheritanceVerifier.deploy();
  await inheritance.waitForDeployment();
  const AccountFactory = await ethers.getContractFactory("AccountFactory");
  const factory = await AccountFactory.deploy(await ep.getAddress());
  await factory.waitForDeployment();

  const epAddr = await ep.getAddress();
  const ov = await ownership.getAddress();
  const rv = await recovery.getAddress();
  const iv = await inheritance.getAddress();
  console.log("entryPoint:", epAddr);
  console.log("verifiers:", ov, rv, iv);

  const args = [OWNER_HASH, ov, rv, iv, [GUARDIAN1_HASH, GUARDIAN2_HASH], 2, 300, BENEFICIARY_HASH, 0x1234n];
  const accountAddr = await factory.createAccountWithVerifiers.staticCall(...args);
  await (await factory.createAccountWithVerifiers(...args)).wait();
  const account = await ethers.getContractAt("ZkECDSAA", accountAddr);
  console.log("account:", accountAddr);
  console.log("owner on chain:", await account.owner());

  await (await deployer.sendTransaction({ to: accountAddr, value: ethers.parseEther("1") })).wait();
  await (await ep.depositTo(accountAddr, { value: ethers.parseEther("2") })).wait();

  const value = ethers.parseEther("0.001");
  const callData = account.interface.encodeFunctionData("execute", [target.address, value, "0x"]);
  const userOp = {
    sender: accountAddr,
    nonce: await ep.getNonce(accountAddr, 0),
    initCode: "0x",
    callData,
    callGasLimit: 500000n,
    verificationGasLimit: 3000000n,
    preVerificationGas: 200000n,
    maxFeePerGas: ethers.parseUnits("20", "gwei"),
    maxPriorityFeePerGas: ethers.parseUnits("10", "gwei"),
    paymasterAndData: "0x",
    signature: "0x",
  };
  const userOpHash = await ep.getUserOpHash(userOp);
  console.log("userOpHash:", userOpHash);

  const messageHash = ethers.hashMessage(ethers.getBytes(userOpHash));
  const signingKey = new ethers.SigningKey(HARDHAT_PK);
  const sig = signingKey.sign(messageHash);
  const signature64 = ethers.concat([sig.r, sig.s]);
  const pubKey64 = ethers.getBytes(signingKey.publicKey).slice(1);
  console.log("signer address:", ethers.computeAddress(signingKey.publicKey));
  console.log("messageHash:", messageHash);

  const messageBytes = ethers.getBytes(messageHash);
  const proverToml = [
    `hashedAddr = "${OWNER_HASH}"`,
    `pub_key = ${tomlArray(pubKey64)}`,
    `signature = ${tomlArray(signature64)}`,
    `message_hash = ${tomlArray(messageBytes)}`,
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(CIRCUIT_DIR, "Prover.toml"), proverToml, "utf8");

  const verifierToml = [
    `hashedAddr = "${OWNER_HASH}"`,
    `message_hash = [${Array.from(messageBytes).map((b) => `"0x${b.toString(16).padStart(2, "0")}"`).join(", ")}]`,
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(CIRCUIT_DIR, "Verifier.toml"), verifierToml, "utf8");

  fs.mkdirSync(path.join(CIRCUIT_DIR, "proofs"), { recursive: true });
  const proofName = "transfer";
  console.log("generating real proof with nargo 0.6 ...");
  execFileSync(NARGO, ["prove", proofName, "main"], {
    cwd: CIRCUIT_DIR,
    stdio: "inherit",
    timeout: 30 * 60 * 1000,
  });

  const proofPath = path.join(CIRCUIT_DIR, "proofs", `${proofName}.proof`);
  let proof = fs.readFileSync(proofPath, "utf8").trim();
  if (!proof.startsWith("0x")) proof = "0x" + proof;
  console.log("proof bytes:", (proof.length - 2) / 2);

  userOp.signature = ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint8", "bytes32", "bytes"],
    [1, OWNER_HASH, proof]
  );

  const before = await ethers.provider.getBalance(target.address);
  const tx = await ep.handleOps([userOp], deployer.address);
  const receipt = await tx.wait();
  const event = receipt.logs
    .map((l) => { try { return ep.interface.parseLog(l); } catch { return null; } })
    .find((p) => p && p.name === "UserOperationEvent");
  const after = await ethers.provider.getBalance(target.address);

  console.log("handleOps tx:", tx.hash);
  console.log("UserOperationEvent.success:", event ? event.args.success : null);
  console.log("target received:", ethers.formatEther(after - before), "ETH");
  if (!event || event.args.success !== true) throw new Error("real ZK userOp failed");
  if (after - before !== value) throw new Error("target balance mismatch");
  console.log("REAL ZK PROOF CLOSED LOOP PASSED");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
