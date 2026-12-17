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
  if (!real) throw new Error('deployment.real missing; run deploy-real-geth.js first');
  const entryPointAddr = deployment.contracts.entryPoint;
  const accountAddr = real.account;
  const owner = real.owner.address;
  const ownerHash = real.owner.hash;

  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const target = signers[1].address;
  const entryPoint = await ethers.getContractAt('EntryPoint', entryPointAddr);
  const account = await ethers.getContractAt('ZkECDSAA', accountAddr);

  console.log('entryPoint:', entryPointAddr);
  console.log('real account:', accountAddr);
  console.log('owner:', owner, 'ownerHash:', ownerHash);
  console.log('target:', target);

  const value = ethers.parseEther('0.001');
  const callData = account.interface.encodeFunctionData('execute', [target, value, '0x']);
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
  console.log('userOpHash:', userOpHash);
  console.log('messageHash (EIP-191):', messageHash);

  const sig = await ethers.provider.send('eth_sign', [owner, userOpHash]);
  const recovered = ethers.recoverAddress(messageHash, sig);
  if (recovered.toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`signature recovered ${recovered}, expected ${owner}`);
  }
  const recoveredPub = ethers.SigningKey.recoverPublicKey(messageHash, sig);
  const publicKey = typeof recoveredPub === 'string' ? recoveredPub : recoveredPub.publicKey;
  const pubKey64 = ethers.getBytes(publicKey).slice(1);
  const parsed = ethers.Signature.from(sig);
  const signature64 = ethers.getBytes(ethers.concat([parsed.r, parsed.s]));
  console.log('recovered owner:', recovered, 'pubkey bytes:', pubKey64.length);

  const messageBytes = ethers.getBytes(messageHash);
  const proverToml = [
    `hashedAddr = "${ownerHash}"`,
    `pub_key = ${tomlArray(pubKey64)}`,
    `signature = ${tomlArray(signature64)}`,
    `message_hash = ${tomlArray(messageBytes)}`,
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(CIRCUIT_DIR, 'Prover.toml'), proverToml, 'utf8');

  const verifierToml = [
    `hashedAddr = "${ownerHash}"`,
    `message_hash = [${Array.from(messageBytes).map((b) => `"0x${b.toString(16).padStart(2, '0')}"`).join(', ')}]`,
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(CIRCUIT_DIR, 'Verifier.toml'), verifierToml, 'utf8');

  fs.mkdirSync(path.join(CIRCUIT_DIR, 'proofs'), { recursive: true });
  const proofName = 'geth-transfer';
  console.log('generating real proof on Geth account...');
  execFileSync(NARGO, ['prove', proofName, 'main'], {
    cwd: CIRCUIT_DIR,
    stdio: 'inherit',
    timeout: 30 * 60 * 1000,
  });
  const proofFile = path.join(CIRCUIT_DIR, 'proofs', `${proofName}.proof`);
  let proof = fs.readFileSync(proofFile, 'utf8').trim();
  if (!proof.startsWith('0x')) proof = '0x' + proof;
  console.log('proof bytes:', (proof.length - 2) / 2);

  userOp.signature = ethers.AbiCoder.defaultAbiCoder().encode(
    ['uint8', 'bytes32', 'bytes'],
    [1, ownerHash, proof]
  );

  const before = await ethers.provider.getBalance(target);
  const tx = await entryPoint.connect(deployer).handleOps([userOp], deployer.address);
  const receipt = await tx.wait();
  const event = receipt.logs
    .map((log) => { try { return entryPoint.interface.parseLog(log); } catch { return null; } })
    .find((parsedLog) => parsedLog && parsedLog.name === 'UserOperationEvent');
  const after = await ethers.provider.getBalance(target);

  console.log('handleOps tx:', tx.hash);
  console.log('UserOperationEvent.success:', event ? event.args.success : null);
  console.log('target received:', ethers.formatEther(after - before), 'ETH');
  if (!event || event.args.success !== true) throw new Error('Geth real ZK userOp failed');
  if (after - before !== value) throw new Error('target balance mismatch');
  console.log('REAL ZK PROOF ON GETH PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
