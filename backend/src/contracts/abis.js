// ABI definitions extracted from Solidity contracts in zk-ecdsAA-main/src/

// EntryPoint (ERC-4337) - core functions
const EntryPointABI = [
  'function handleOps(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature)[] ops, address payable beneficiary)',
  'function simulateValidation(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp)',
  'function getSenderAddress(bytes initCode) external',
  'function getUserOpHash(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp) view returns (bytes32)',
  'function balanceOf(address account) view returns (uint256)',
  'function depositTo(address account) payable',
  'function getNonce(address sender, uint192 key) view returns (uint256)',
  'error FailedOp(uint256 opIndex, string reason)',
  'error ValidationResult(tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) returnInfo, tuple(uint256 stake, uint256 unstakeDelaySec) senderInfo, tuple(uint256 stake, uint256 unstakeDelaySec) factoryInfo, tuple(uint256 stake, uint256 unstakeDelaySec) paymasterInfo)',
  'error ValidationResultWithAggregation(tuple(uint256 preOpGas, uint256 prefund, bool sigFailed, uint48 validAfter, uint48 validUntil, bytes paymasterContext) returnInfo, tuple(uint256 stake, uint256 unstakeDelaySec) senderInfo, tuple(uint256 stake, uint256 unstakeDelaySec) factoryInfo, tuple(uint256 stake, uint256 unstakeDelaySec) paymasterInfo, tuple(address aggregator, tuple(uint256 stake, uint256 unstakeDelaySec) stakeInfo) aggregatorInfo)',
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
];

// ZkECDSAA (Smart Account) - main wallet contract
const ZkECDSAABI = [
  // Account
  'function owner() view returns (bytes32)',
  'function verifier() view returns (address)',
  'function recoveryVerifier() view returns (address)',
  'function inheritanceVerifier() view returns (address)',
  'function setZKVerifier(uint8 authType, address _verifier)',
  'function setZKVerifiers(address ownership, address recovery, address inheritance)',
  'function entryPoint() view returns (address)',
  'function getDeposit() view returns (uint256)',
  'function addDeposit() payable',
  'function execute(address dest, uint256 value, bytes calldata func)',
  'function executeBatch(address[] calldata dest, bytes[] calldata func)',
  'function validateUserOp(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp, bytes32 userOpHash, uint256 missingAccountFunds) returns (uint256)',
  'function initialize(bytes32 _owner, address _verifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary)',
  'function initializeWithVerifiers(bytes32 _owner, address _ownershipVerifier, address _recoveryVerifier, address _inheritanceVerifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary)',

  // Recovery Module
  'function guardians(bytes32) view returns (bool)',
  'function recoveryThreshold() view returns (uint8)',
  'function recoveryTimelockPeriod() view returns (uint)',
  'function proposeRecovery(bytes32 _newOwner, uint _deadline)',
  'function approveRecovery(bytes32 _newOwner, bytes32 _guardian)',
  'function executeRecovery(bytes32 _newOwner)',
  'function cancelRecovery(bytes32 _newOwner)',
  'function getApprovalCount(bytes32 _hashedAddr) view returns (uint)',
  'function getVoted(bytes32 _newOwner, bytes32 _approver) view returns (bool)',
  'function setGuardian(bytes32[] _guardians)',
  'function removeGuardian(bytes32[] _guardians)',
  'function setThreshold(uint8 _threshold)',
  'function setRecoveryTimelockPeriod(uint _timelockPeriod)',

  // Inheritance Module
  'function pendingPeriod() view returns (uint)',
  'function inheritanceCount() view returns (uint)',
  'function beneficiaries(bytes32) view returns (bool)',
  'function inheritances(uint) view returns (bytes32 beneficiary, bool succeed, uint deadline)',
  'function proposeInheritance(bytes32 _beneficiary) returns (uint)',
  'function executeInheritance(bytes32 _beneficiary, uint _inheritanceCount)',
  'function approveInheritance(uint _inheritanceCount)',
  'function rejectInheritance(uint _inheritanceCount)',
  'function getBeneficiary(uint _count) view returns (bytes32)',
  'function setPendingPeriod(uint _pendingPeriod)',
  'function setBeneficiary(bytes32 _beneficiary)',
  'function removeBeneficiary(bytes32 _beneficiary)',

  // Events
  'event ZKECDSAInitialized(address indexed entryPoint, bytes32 indexed owner)',
  'event ZKVerifierUpdated(uint8 indexed authType, address indexed verifier)',
];

// AccountFactory
const AccountFactoryABI = [
  'function accountImplementation() view returns (address)',
  'function createAccount(bytes32 _owner, address _verifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary, uint256 salt) returns (address)',
  'function getAddress(bytes32 _owner, address _verifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary, uint256 salt) view returns (address)',
  'function createAccountWithVerifiers(bytes32 _owner, address _ownershipVerifier, address _recoveryVerifier, address _inheritanceVerifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary, uint256 salt) returns (address)',
  'function getAddressWithVerifiers(bytes32 _owner, address _ownershipVerifier, address _recoveryVerifier, address _inheritanceVerifier, bytes32[] _guardians, uint8 _threshold, uint _pendingPeriod, bytes32 _beneficiary, uint256 salt) view returns (address)',
];

// UltraVerifier (ZK Proof Verifier)
const UltraVerifierABI = [
  'function verify(bytes proof, bytes32[] publicInputs) view returns (bool)',
];

const AnonAAPaymasterABI = [
  'function getHash(tuple(address sender, uint256 nonce, bytes initCode, bytes callData, uint256 callGasLimit, uint256 verificationGasLimit, uint256 preVerificationGas, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, bytes paymasterAndData, bytes signature) userOp, uint48 validUntil, uint48 validAfter) view returns (bytes32)',
  'function getDeposit() view returns (uint256)',
  'function deposit() payable',
  'function senderNonce(address) view returns (uint256)',
];

// ERC-20 token (for token transfers)
const ERC20ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function name() view returns (string)',
];

module.exports = {
  EntryPointABI,
  ZkECDSAABI,
  AccountFactoryABI,
  UltraVerifierABI,
  AnonAAPaymasterABI,
  ERC20ABI,
};
