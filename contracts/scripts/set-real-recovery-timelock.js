const hre = require('hardhat');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ethers } = hre;

const NARGO = process.env.NARGO_BIN || 'D:\\tools\\noir\\0.6.0\\nargo.exe';
const PROJECT = path.resolve(__dirname, '../..');
const CIRCUIT_DIR = path.join(PROJECT, 'zk-ecdsAA-main/circuits/zkecdsa');
const DEPLOYMENT_FILE = path.join(PROJECT, 'contracts/deployment.json');

function tomlArray(bytes) {
  return `[${Array.from(bytes).join(', ')}]`;
}

async function main() {
  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, 'utf8'));
  const real = deployment.real;
  const entryPointAddr = deployment.contracts.entryPoint;
  const accountAddr = real.account;
  const owner = real.owner.address;
  const ownerHash = real.owner.hash;

  const [deployer] = await ethers.getSigners();
  const entryPoint = await ethers.getContractAt('EntryPoint', entryPointAddr);
  const account = await ethers.getContractAt('ZkECDSAA', accountAddr);

  console.log('account:', accountAddr, 'owner:', owner);
  console.log('current timelock:', (await account.recoveryTimelockPeriod()).toString());

  const setTimelockData = account.interface.encodeFunctionData('setRecoveryTimelockPeriod', [300]);
  const callData = account.interface.encodeFunctionData('execute', [accountAddr, 0, setTimelockData]);
  const userOp = {
    sender: accountAddr,
    nonce: await entryPoint.getNonce(accountAddr, 0),
    initCode: '0x',
    callData,
    callGasLimit: 500000n,
    verificationGasLimit: 3000000n,
    preVerificationGas: 200000n,
    maxFeePerGas: ethers.parseUnits('20', 'gwei'),
    maxPriorityFeePerGas: ethers.parseUnits('10', 'gwei'),
    paymasterAndData: '0x',
    signature: '0x',
  };
  const userOpHash = await entryPoint.getUserOpHash(userOp);
  const messageHash = ethers.hashMessage(ethers.getBytes(userOpHash));
  const sig = await ethers.provider.send('eth_sign', [owner, userOpHash]);
  const recovered = ethers.recoverAddress(messageHash, sig);
  if (recovered.toLowerCase() !== owner.toLowerCase()) throw new Error('eth_sign recovery mismatch');
  const pub = ethers.SigningKey.recoverPublicKey(messageHash, sig);
  const pubKey64 = ethers.getBytes(pub).slice(1);
  const parsed = ethers.Signature.from(sig);
  const signature64 = ethers.getBytes(ethers.concat([parsed.r, parsed.s]));

  const messageBytes = ethers.getBytes(messageHash);
  fs.writeFileSync(path.join(CIRCUIT_DIR, 'Prover.toml'), [
    `hashedAddr = "${ownerHash}"`,
    `pub_key = ${tomlArray(pubKey64)}`,
    `signature = ${tomlArray(signature64)}`,
    `message_hash = ${tomlArray(messageBytes)}`,
  ].join('\n') + '\n', 'utf8');

  fs.mkdirSync(path.join(CIRCUIT_DIR, 'proofs'), { recursive: true });
  console.log('generating proof for setRecoveryTimelockPeriod...');
  execFileSync(NARGO, ['prove', 'set-timelock', 'main'], {
    cwd: CIRCUIT_DIR,
    stdio: 'inherit',
    timeout: 30 * 60 * 1000,
  });
  let proof = fs.readFileSync(path.join(CIRCUIT_DIR, 'proofs/set-timelock.proof'), 'utf8').trim();
  if (!proof.startsWith('0x')) proof = '0x' + proof;
  userOp.signature = ethers.AbiCoder.defaultAbiCoder().encode(['uint8', 'bytes32', 'bytes'], [1, ownerHash, proof]);

  const tx = await entryPoint.connect(deployer).handleOps([userOp], deployer.address);
  const receipt = await tx.wait();
  const event = receipt.logs
    .map((log) => { try { return entryPoint.interface.parseLog(log); } catch { return null; } })
    .find((parsedLog) => parsedLog && parsedLog.name === 'UserOperationEvent');
  console.log('handleOps tx:', tx.hash, 'success:', event?.args?.success);
  if (!event || event.args.success !== true) throw new Error('set timelock userOp failed');
  console.log('new timelock:', (await account.recoveryTimelockPeriod()).toString());
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
