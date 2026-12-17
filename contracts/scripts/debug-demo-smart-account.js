const { ethers } = require("hardhat");

function stringifyDeep(value) {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(stringifyDeep);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stringifyDeep(item)]));
  }
  return value;
}

function userOpTuple(userOp) {
  return [
    userOp.sender,
    userOp.nonce,
    userOp.initCode,
    userOp.callData,
    userOp.callGasLimit,
    userOp.verificationGasLimit,
    userOp.preVerificationGas,
    userOp.maxFeePerGas,
    userOp.maxPriorityFeePerGas,
    userOp.paymasterAndData,
    userOp.signature,
  ];
}

async function main() {
  const [deployer, beneficiary] = await ethers.getSigners();
  const EntryPoint = await ethers.getContractFactory("EntryPoint");
  const entryPoint = await EntryPoint.deploy();
  await entryPoint.waitForDeployment();

  const DemoVerifier = await ethers.getContractFactory("DemoVerifier");
  const demoVerifier = await DemoVerifier.deploy();
  await demoVerifier.waitForDeployment();

  const AccountFactory = await ethers.getContractFactory("AccountFactory");
  const factory = await AccountFactory.deploy(await entryPoint.getAddress());
  await factory.waitForDeployment();

  const ownerHash = ethers.keccak256(ethers.zeroPadValue(deployer.address, 32));
  const demoVerifierAddr = await demoVerifier.getAddress();
  const smartAccount = await factory.createAccountWithVerifiers.staticCall(
    ownerHash,
    demoVerifierAddr,
    demoVerifierAddr,
    demoVerifierAddr,
    [],
    0,
    0,
    ethers.ZeroHash,
    4337
  );
  await (await factory.createAccountWithVerifiers(ownerHash, demoVerifierAddr, demoVerifierAddr, demoVerifierAddr, [], 0, 0, ethers.ZeroHash, 4337)).wait();
  await (await deployer.sendTransaction({ to: smartAccount, value: ethers.parseEther("1") })).wait();
  await (await entryPoint.depositTo(smartAccount, { value: ethers.parseEther("2") })).wait();

  const account = await ethers.getContractAt("ZkECDSAA", smartAccount);
  const callData = account.interface.encodeFunctionData("execute", [beneficiary.address, 0, "0x"]);
  const signature = ethers.AbiCoder.defaultAbiCoder().encode(["uint8", "bytes32", "bytes"], [1, await account.owner(), "0x"]);
  const feeData = await ethers.provider.getFeeData();
  const gasPrice = feeData.gasPrice || ethers.parseUnits("1", "gwei");
  const userOp = {
    sender: smartAccount,
    nonce: await entryPoint.getNonce(smartAccount, 0),
    initCode: "0x",
    callData,
    callGasLimit: 500000n,
    verificationGasLimit: 2000000n,
    preVerificationGas: 100000n,
    maxFeePerGas: gasPrice,
    maxPriorityFeePerGas: gasPrice,
    paymasterAndData: "0x",
    signature,
  };
  const userOpHash = await entryPoint.getUserOpHash(userOpTuple(userOp));

  console.log(JSON.stringify({
    entryPoint: await entryPoint.getAddress(),
    demoVerifier: demoVerifierAddr,
    smartAccount,
    accountEntryPoint: await account.entryPoint(),
    owner: await account.owner(),
    verifier: await account.verifier(),
    deposit: (await entryPoint.balanceOf(smartAccount)).toString(),
    userOpHash,
  }, null, 2));

  try {
    await entryPoint.simulateValidation.staticCall(userOpTuple(userOp));
    console.log("simulateValidation unexpectedly returned");
  } catch (error) {
    try {
      const parsed = entryPoint.interface.parseError(error.data);
      console.log("simulateValidation parsed", parsed.name, JSON.stringify(stringifyDeep(parsed.args), null, 2));
    } catch {
      console.log("simulateValidation raw", error.shortMessage || error.reason || error.message, error.data || null);
    }
  }

  const tx = await entryPoint.handleOps([userOpTuple(userOp)], beneficiary.address);
  const receipt = await tx.wait();
  const event = receipt.logs
    .map((log) => {
      try {
        return entryPoint.interface.parseLog(log);
      } catch {
        return null;
      }
    })
    .find((parsed) => parsed?.name === "UserOperationEvent");
  console.log("handleOps", JSON.stringify({ txHash: tx.hash, event: stringifyDeep(event?.args || null) }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
