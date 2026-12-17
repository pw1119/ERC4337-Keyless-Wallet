const hre = require('hardhat');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ethers } = hre;

const NARGO = process.env.NARGO_BIN || 'D:\\tools\\noir\\0.6.0\\nargo.exe';
const PROJECT = path.resolve(__dirname, '../..');
const HASH_CIRCUIT = path.join(PROJECT, 'zk-ecdsAA-main/circuits/hash');
const DEPLOYMENT_FILE = path.join(PROJECT, 'contracts/deployment.json');
const ENV_FILE = path.join(PROJECT, 'backend/.env');

function pedersenCommitments(addresses) {
  const padded = addresses.slice(0, 5);
  while (padded.length < 5) padded.push('0x00');
  const toml = `addresses = [${padded.map((a) => `"${a}"`).join(', ')}]\n`;
  fs.writeFileSync(path.join(HASH_CIRCUIT, 'Prover.toml'), toml, 'utf8');
  const res = spawnSync(NARGO, ['execute', '--show-output'], { cwd: HASH_CIRCUIT, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`nargo execute failed: ${res.stderr || res.stdout}`);
  }
  const text = `${res.stdout}\n${res.stderr}`;
  const lines = text.split(/\r?\n/).filter((line) => /0x[0-9a-fA-F]{40,64}/.test(line));
  const commitments = lines
    .map((line) => (line.match(/(0x[0-9a-fA-F]{40,64})/) || [])[1])
    .filter(Boolean);
  if (commitments.length < addresses.length) {
    throw new Error('Failed to parse Pedersen commitments from nargo output');
  }
  return commitments;
}

function setEnv(env, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(env) ? env.replace(re, `${key}=${value}`) : `${env.trimEnd()}\n${key}=${value}`;
}

async function main() {
  const signers = await ethers.getSigners();
  const [deployer, guardian1, guardian2, guardian3] = signers;
  const beneficiaryIndex = Number(process.env.REAL_BENEFICIARY_INDEX || 4);
  const beneficiary = signers[beneficiaryIndex];
  console.log('network:', (await ethers.provider.getNetwork()).chainId.toString());
  console.log('deployer/owner:', deployer.address);

  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, 'utf8'));
  const entryPointAddr = deployment.contracts.entryPoint;
  console.log('existing EntryPoint:', entryPointAddr);

  const addresses = [deployer.address, guardian1.address, guardian2.address, guardian3.address, beneficiary.address];
  const commitments = pedersenCommitments(addresses);
  const [ownerHash, guardian1Hash, guardian2Hash, guardian3Hash, beneficiaryHash] = commitments;
  console.log('Pedersen owner:', ownerHash);
  console.log('Pedersen guardians:', guardian1Hash, guardian2Hash, guardian3Hash);
  console.log('Pedersen beneficiary:', beneficiaryHash);

  console.log('deploying real verifiers...');
  const OwnershipVerifier = await ethers.getContractFactory('OwnershipVerifier');
  const ownership = await OwnershipVerifier.deploy();
  await ownership.waitForDeployment();
  const RecoveryVerifier = await ethers.getContractFactory('RecoveryVerifier');
  const recovery = await RecoveryVerifier.deploy();
  await recovery.waitForDeployment();
  const InheritanceVerifier = await ethers.getContractFactory('InheritanceVerifier');
  const inheritance = await InheritanceVerifier.deploy();
  await inheritance.waitForDeployment();
  const ov = await ownership.getAddress();
  const rv = await recovery.getAddress();
  const iv = await inheritance.getAddress();
  console.log('verifiers:', ov, rv, iv);

  console.log('deploying new AccountFactory (new Account implementation with EIP-191)...');
  const AccountFactory = await ethers.getContractFactory('AccountFactory');
  const factory = await AccountFactory.deploy(entryPointAddr);
  await factory.waitForDeployment();
  const factoryAddr = await factory.getAddress();
  const implAddr = await factory.accountImplementation();
  console.log('new factory:', factoryAddr, 'impl:', implAddr);

  const guardians = [guardian1Hash, guardian2Hash, guardian3Hash];
  const threshold = 2;
  const pendingPeriod = 300;
  const salt = process.env.REAL_SALT ? BigInt(process.env.REAL_SALT) : 0x4337n;
  const args = [ownerHash, ov, rv, iv, guardians, threshold, pendingPeriod, beneficiaryHash, salt];
  const accountAddr = await factory.createAccountWithVerifiers.staticCall(...args);
  console.log('predicted real account:', accountAddr);
  await (await factory.createAccountWithVerifiers(...args)).wait();

  const account = await ethers.getContractAt('ZkECDSAA', accountAddr);
  console.log('on-chain owner:', await account.owner());
  console.log('on-chain verifier:', await account.verifier());
  console.log('on-chain guardian1 active:', await account.guardians(guardian1Hash));
  console.log('on-chain beneficiary active:', await account.beneficiaries(beneficiaryHash));

  console.log('funding account and depositing to EntryPoint...');
  await (await deployer.sendTransaction({ to: accountAddr, value: ethers.parseEther('1') })).wait();
  const ep = await ethers.getContractAt('EntryPoint', entryPointAddr);
  await (await ep.depositTo(accountAddr, { value: ethers.parseEther('1') })).wait();

  deployment.real = {
    account: accountAddr,
    factory: factoryAddr,
    implementation: implAddr,
    ownershipVerifier: ov,
    recoveryVerifier: rv,
    inheritanceVerifier: iv,
    owner: { address: deployer.address, hash: ownerHash },
    guardians: [
      { address: guardian1.address, hash: guardian1Hash },
      { address: guardian2.address, hash: guardian2Hash },
      { address: guardian3.address, hash: guardian3Hash },
    ],
    beneficiary: { address: beneficiary.address, hash: beneficiaryHash },
    threshold,
    pendingPeriod,
    salt: '0x' + salt.toString(16),
    fundAmount: '1',
    depositAmount: '1',
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(DEPLOYMENT_FILE, JSON.stringify(deployment, null, 2));

  let env = fs.readFileSync(ENV_FILE, 'utf8');
  env = setEnv(env, 'ACCOUNT_FACTORY_ADDRESS', factoryAddr);
  env = setEnv(env, 'ULTRA_VERIFIER_ADDRESS', ov);
  env = setEnv(env, 'SMART_ACCOUNT_ADDRESS', accountAddr);
  fs.writeFileSync(ENV_FILE, env);

  console.log('=== REAL GETH ACCOUNT DEPLOYED ===');
  console.log('SMART_ACCOUNT_ADDRESS=' + accountAddr);
  console.log('ACCOUNT_FACTORY_ADDRESS=' + factoryAddr);
  console.log('ULTRA_VERIFIER_ADDRESS=' + ov);
  console.log('owner hash=' + ownerHash);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
