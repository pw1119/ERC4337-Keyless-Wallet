const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const { EntryPointABI, ZkECDSAABI, AccountFactoryABI, UltraVerifierABI, AnonAAPaymasterABI, ERC20ABI } = require('../contracts/abis');

// ═══════════════════════════════════════════════════════
// Deployed Contract Addresses (Sepolia / Goerli)
// ═══════════════════════════════════════════════════════
function readLocalDeployment() {
  try {
    const deploymentPath = path.resolve(__dirname, '../../../contracts/deployment.json');
    return JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  } catch {
    return {};
  }
}

const localDeployment = readLocalDeployment();
const deployedContracts = localDeployment.contracts || {};

const ADDRESSES = {
  ENTRY_POINT: process.env.ENTRY_POINT_ADDRESS || deployedContracts.entryPoint || '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789',
  ACCOUNT_FACTORY: process.env.ACCOUNT_FACTORY_ADDRESS || deployedContracts.accountFactory || '0x0000000000000000000000000000000000000000',
  ULTRA_VERIFIER: process.env.ULTRA_VERIFIER_ADDRESS || deployedContracts.ultraVerifier || '0x0000000000000000000000000000000000000000',
  PAYMASTER: process.env.PAYMASTER_ADDRESS || deployedContracts.paymaster || '0x0000000000000000000000000000000000000000',
  MOCK_ACCOUNT: process.env.MOCK_ACCOUNT_ADDRESS || deployedContracts.mock4337Account || '0x0000000000000000000000000000000000000000',
  DEMO_SMART_ACCOUNT: process.env.DEMO_SMART_ACCOUNT_ADDRESS || deployedContracts.demoSmartAccount || '',
  DEMO_VERIFIER: process.env.DEMO_VERIFIER_ADDRESS || deployedContracts.demoVerifier || '',
  SMART_ACCOUNT: process.env.SMART_ACCOUNT_ADDRESS || deployedContracts.smartAccount || '',
};

// Provider (read-only by default)
const RPC_URL = process.env.ETH_RPC_URL || (localDeployment.network?.chainId === 887766 ? 'http://127.0.0.1:8545' : 'https://rpc.sepolia.org');
const provider = new ethers.JsonRpcProvider(RPC_URL);

// Contract instances (read-only)
const entryPoint = new ethers.Contract(ADDRESSES.ENTRY_POINT, EntryPointABI, provider);

// ─── Utility Functions ────────────────────────────────

/**
 * Compute Pedersen-like hash of an Ethereum address
 * In production this uses Noir's Pedersen hash; here we use keccak256 as stand-in
 */
function hashAddress(address) {
  return ethers.keccak256(ethers.getBytes(ethers.zeroPadValue(address, 32)));
}

/**
 * Get a smart account contract instance
 */
function getAccountContract(accountAddress, signerOrProvider) {
  return new ethers.Contract(accountAddress, ZkECDSAABI, signerOrProvider || provider);
}

/**
 * Get the AccountFactory contract instance
 */
function getFactoryContract(signerOrProvider) {
  return new ethers.Contract(ADDRESSES.ACCOUNT_FACTORY, AccountFactoryABI, signerOrProvider || provider);
}

function getPaymasterContract(signerOrProvider) {
  return new ethers.Contract(ADDRESSES.PAYMASTER, AnonAAPaymasterABI, signerOrProvider || provider);
}

// ─── Chain Read Functions ─────────────────────────────

/**
 * Get ETH balance of any address
 */
async function getBalance(address) {
  const balance = await provider.getBalance(address);
  return ethers.formatEther(balance);
}

/**
 * Get the current block number
 */
async function getBlockNumber() {
  return await provider.getBlockNumber();
}

/**
 * Get network info
 */
async function getNetwork() {
  const network = await provider.getNetwork();
  return {
    name: network.name,
    chainId: Number(network.chainId),
  };
}

/**
 * Get gas price
 */
async function getGasPrice() {
  const feeData = await provider.getFeeData();
  return {
    gasPrice: feeData.gasPrice ? ethers.formatUnits(feeData.gasPrice, 'gwei') : '0',
    maxFeePerGas: feeData.maxFeePerGas ? ethers.formatUnits(feeData.maxFeePerGas, 'gwei') : '0',
    maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ? ethers.formatUnits(feeData.maxPriorityFeePerGas, 'gwei') : '0',
  };
}

/**
 * Get transaction receipt
 */
async function getTransactionReceipt(txHash) {
  return await provider.getTransactionReceipt(txHash);
}

/**
 * Get transaction by hash
 */
async function getTransaction(txHash) {
  return await provider.getTransaction(txHash);
}

// ─── Smart Account Functions ──────────────────────────

/**
 * Read owner hash from a deployed smart account
 */
async function getAccountOwner(accountAddress) {
  const account = getAccountContract(accountAddress);
  return await account.owner();
}

async function getAccountVerifiers(accountAddress) {
  const account = getAccountContract(accountAddress);
  const [ownership, recovery, inheritance] = await Promise.all([
    account.verifier(),
    account.recoveryVerifier(),
    account.inheritanceVerifier(),
  ]);
  return { ownership, recovery, inheritance };
}

/**
 * 判断账户是否使用 DemoVerifier（演示账户）。
 * 只有演示账户才允许后端用占位 proof 自动构造签名；真实 verifier 必须走 ZK 签名流程。
 */
async function isDemoVerifierAccount(accountAddress) {
  if (!accountAddress || !ethers.isAddress(accountAddress) || accountAddress === ethers.ZeroAddress) {
    return false;
  }
  const demoVerifier = (ADDRESSES.DEMO_VERIFIER || '').toLowerCase();
  if (!demoVerifier) {
    return false;
  }
  try {
    const verifiers = await getAccountVerifiers(accountAddress);
    return [verifiers.ownership, verifiers.recovery, verifiers.inheritance]
      .filter(Boolean)
      .some(address => address.toLowerCase() === demoVerifier);
  } catch {
    return false;
  }
}

/**
 * Read deposit balance of smart account in EntryPoint
 */
async function getAccountDeposit(accountAddress) {
  const deposit = await entryPoint.balanceOf(accountAddress);
  return ethers.formatEther(deposit);
}

async function getPaymasterDeposit(paymasterAddress = ADDRESSES.PAYMASTER) {
  const deposit = await entryPoint.balanceOf(paymasterAddress);
  return ethers.formatEther(deposit);
}

/**
 * Get recovery threshold
 */
async function getRecoveryThreshold(accountAddress) {
  const account = getAccountContract(accountAddress);
  return Number(await account.recoveryThreshold());
}

async function getRecoveryTimelockPeriod(accountAddress) {
  const account = getAccountContract(accountAddress);
  return Number(await account.recoveryTimelockPeriod());
}

/**
 * Check if a hashed address is a guardian
 */
async function isGuardian(accountAddress, hashedAddr) {
  const account = getAccountContract(accountAddress);
  return await account.guardians(hashedAddr);
}

/**
 * Get approval count for a recovery proposal
 */
async function getApprovalCount(accountAddress, newOwnerHash) {
  const account = getAccountContract(accountAddress);
  return Number(await account.getApprovalCount(newOwnerHash));
}

/**
 * Check if a guardian has voted on a recovery
 */
async function hasVoted(accountAddress, newOwnerHash, guardianHash) {
  const account = getAccountContract(accountAddress);
  return await account.getVoted(newOwnerHash, guardianHash);
}

/**
 * Get pending period for inheritance
 */
async function getPendingPeriod(accountAddress) {
  const account = getAccountContract(accountAddress);
  return Number(await account.pendingPeriod());
}

/**
 * Get inheritance info by count
 */
async function getInheritance(accountAddress, count) {
  const account = getAccountContract(accountAddress);
  const result = await account.inheritances(count);
  return {
    beneficiary: result.beneficiary,
    succeed: result.succeed,
    deadline: Number(result.deadline),
  };
}

/**
 * Get inheritance count
 */
async function getInheritanceCount(accountAddress) {
  const account = getAccountContract(accountAddress);
  return Number(await account.inheritanceCount());
}

/**
 * Check if a hashed address is a beneficiary
 */
async function isBeneficiary(accountAddress, hashedAddr) {
  const account = getAccountContract(accountAddress);
  return await account.beneficiaries(hashedAddr);
}

// ─── UserOperation Builder ────────────────────────────

/**
 * Build a UserOperation struct for ERC-4337
 */
function buildUserOp(params) {
  return {
    sender: params.sender,
    nonce: params.nonce || '0x0',
    initCode: params.initCode || '0x',
    callData: params.callData || '0x',
    callGasLimit: params.callGasLimit || 200000,
    verificationGasLimit: params.verificationGasLimit || 500000,
    preVerificationGas: params.preVerificationGas || 50000,
    maxFeePerGas: params.maxFeePerGas || ethers.parseUnits('10', 'gwei'),
    maxPriorityFeePerGas: params.maxPriorityFeePerGas || ethers.parseUnits('2', 'gwei'),
    paymasterAndData: params.paymasterAndData || '0x',
    signature: params.signature || '0x',
  };
}

/**
 * Encode callData for account.execute()
 */
function encodeExecute(target, value, data) {
  const iface = new ethers.Interface(ZkECDSAABI);
  return iface.encodeFunctionData('execute', [target, value, data]);
}

/**
 * Encode callData for proposeRecovery
 */
function encodeApproveRecovery(accountAddress, newOwnerHash, guardianHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('approveRecovery', [newOwnerHash, guardianHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeExecuteRecovery(accountAddress, newOwnerHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('executeRecovery', [newOwnerHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeProposeRecovery(accountAddress, newOwnerHash, deadline) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('proposeRecovery', [newOwnerHash, deadline]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeCancelRecovery(accountAddress, newOwnerHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('cancelRecovery', [newOwnerHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

/**
 * Encode callData for proposeInheritance
 */
function encodeProposeInheritance(accountAddress, beneficiaryHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('proposeInheritance', [beneficiaryHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

/**
 * Encode callData for executeInheritance
 */
function encodeExecuteInheritance(accountAddress, beneficiaryHash, inheritanceCount) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('executeInheritance', [beneficiaryHash, inheritanceCount]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeApproveInheritance(accountAddress, inheritanceCount) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('approveInheritance', [inheritanceCount]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeRejectInheritance(accountAddress, inheritanceCount) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('rejectInheritance', [inheritanceCount]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeSetGuardian(accountAddress, guardianHashes) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('setGuardian', [guardianHashes]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeRemoveGuardian(accountAddress, guardianHashes) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('removeGuardian', [guardianHashes]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeSetBeneficiary(accountAddress, beneficiaryHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('setBeneficiary', [beneficiaryHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeRemoveBeneficiary(accountAddress, beneficiaryHash) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('removeBeneficiary', [beneficiaryHash]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeSetZKVerifier(accountAddress, authType, verifierAddress) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('setZKVerifier', [authType, verifierAddress]);
  return encodeExecute(accountAddress, 0, innerData);
}

function encodeSetZKVerifiers(accountAddress, ownershipVerifier, recoveryVerifier, inheritanceVerifier) {
  const iface = new ethers.Interface(ZkECDSAABI);
  const innerData = iface.encodeFunctionData('setZKVerifiers', [ownershipVerifier, recoveryVerifier, inheritanceVerifier]);
  return encodeExecute(accountAddress, 0, innerData);
}

/**
 * Encode a simple ETH transfer via execute
 */
function encodeTransfer(to, valueInWei) {
  return encodeExecute(to, valueInWei, '0x');
}

/**
 * Build initCode for account creation via factory
 */
function buildInitCode(owner, verifier, guardians, threshold, pendingPeriod, beneficiary, salt) {
  const factory = getFactoryContract();
  const initCallData = factory.interface.encodeFunctionData('createAccount', [
    owner, verifier, guardians, threshold, pendingPeriod, beneficiary, salt
  ]);
  return ethers.concat([ADDRESSES.ACCOUNT_FACTORY, initCallData]);
}

function buildInitCodeWithVerifiers(owner, ownershipVerifier, recoveryVerifier, inheritanceVerifier, guardians, threshold, pendingPeriod, beneficiary, salt) {
  const factory = getFactoryContract();
  const initCallData = factory.interface.encodeFunctionData('createAccountWithVerifiers', [
    owner, ownershipVerifier, recoveryVerifier, inheritanceVerifier, guardians, threshold, pendingPeriod, beneficiary, salt
  ]);
  return ethers.concat([ADDRESSES.ACCOUNT_FACTORY, initCallData]);
}

/**
 * Predict counterfactual address from factory
 */
async function predictAccountAddress(owner, verifier, guardians, threshold, pendingPeriod, beneficiary, salt) {
  const factory = getFactoryContract();
  return await factory.getAddress(owner, verifier, guardians, threshold, pendingPeriod, beneficiary, salt);
}

async function predictAccountAddressWithVerifiers(owner, ownershipVerifier, recoveryVerifier, inheritanceVerifier, guardians, threshold, pendingPeriod, beneficiary, salt) {
  const factory = getFactoryContract();
  return await factory.getAddressWithVerifiers(
    owner,
    ownershipVerifier,
    recoveryVerifier,
    inheritanceVerifier,
    guardians,
    threshold,
    pendingPeriod,
    beneficiary,
    salt
  );
}

/**
 * Get nonce for a sender from EntryPoint
 */
async function getNonce(sender, key = 0) {
  try {
    return await entryPoint.getNonce(sender, key);
  } catch {
    return 0n;
  }
}

/**
 * Encode signature as (uint8 authType, bytes32 hashedAddr, bytes proof)
 */
function encodeSignature(hashedAddr, proofBytes, authType = 1) {
  return ethers.AbiCoder.defaultAbiCoder().encode(
    ['uint8', 'bytes32', 'bytes'],
    [authType, hashedAddr, proofBytes]
  );
}

// ─── Event Queries ────────────────────────────────────

/**
 * Query UserOperationEvent logs from EntryPoint
 */
async function getUserOpEvents(sender, fromBlock = 0) {
  const filter = entryPoint.filters.UserOperationEvent(null, sender);
  const events = await entryPoint.queryFilter(filter, fromBlock);
  return events.map(e => ({
    txHash: e.transactionHash,
    blockNumber: e.blockNumber,
    userOpHash: e.args.userOpHash,
    sender: e.args.sender,
    success: e.args.success,
    actualGasCost: ethers.formatEther(e.args.actualGasCost),
    actualGasUsed: e.args.actualGasUsed.toString(),
  }));
}

module.exports = {
  provider,
  entryPoint,
  ADDRESSES,
  // Utility
  hashAddress,
  getAccountContract,
  getFactoryContract,
  getPaymasterContract,
  // Chain reads
  getBalance,
  getBlockNumber,
  getNetwork,
  getGasPrice,
  getTransactionReceipt,
  getTransaction,
  // Account reads
  getAccountOwner,
  getAccountVerifiers,
  isDemoVerifierAccount,
  getAccountDeposit,
  getPaymasterDeposit,
  getRecoveryThreshold,
  getRecoveryTimelockPeriod,
  isGuardian,
  getApprovalCount,
  hasVoted,
  getPendingPeriod,
  getInheritance,
  getInheritanceCount,
  isBeneficiary,
  getNonce,
  // UserOp
  buildUserOp,
  encodeExecute,
  encodeApproveRecovery,
  encodeExecuteRecovery,
  encodeProposeRecovery,
  encodeCancelRecovery,
  encodeProposeInheritance,
  encodeExecuteInheritance,
  encodeApproveInheritance,
  encodeRejectInheritance,
  encodeSetGuardian,
  encodeRemoveGuardian,
  encodeSetBeneficiary,
  encodeRemoveBeneficiary,
  encodeSetZKVerifier,
  encodeSetZKVerifiers,
  encodeTransfer,
  buildInitCode,
  buildInitCodeWithVerifiers,
  predictAccountAddress,
  predictAccountAddressWithVerifiers,
  encodeSignature,
  // Events
  getUserOpEvents,
};
