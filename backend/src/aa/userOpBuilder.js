const { ethers } = require('ethers');
const blockchain = require('../services/blockchain');
const { ZkECDSAABI } = require('../contracts/abis');

const USER_OP_DEFAULTS = {
  initCode: '0x',
  callData: '0x',
  callGasLimit: 200000n,
  verificationGasLimit: 500000n,
  preVerificationGas: 50000n,
  paymasterAndData: '0x',
  signature: '0x',
};

function toBigIntValue(value, fallback = 0n) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number') {
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string') {
    return BigInt(value);
  }
  return fallback;
}

function serializeUserOp(userOp) {
  return {
    sender: userOp.sender,
    nonce: userOp.nonce.toString(),
    initCode: userOp.initCode,
    callData: userOp.callData,
    callGasLimit: userOp.callGasLimit.toString(),
    verificationGasLimit: userOp.verificationGasLimit.toString(),
    preVerificationGas: userOp.preVerificationGas.toString(),
    maxFeePerGas: userOp.maxFeePerGas.toString(),
    maxPriorityFeePerGas: userOp.maxPriorityFeePerGas.toString(),
    paymasterAndData: userOp.paymasterAndData,
    signature: userOp.signature,
  };
}

function normalizeUserOp(userOp) {
  return {
    sender: ethers.getAddress(userOp.sender),
    nonce: toBigIntValue(userOp.nonce),
    initCode: userOp.initCode || USER_OP_DEFAULTS.initCode,
    callData: userOp.callData || USER_OP_DEFAULTS.callData,
    callGasLimit: toBigIntValue(userOp.callGasLimit, USER_OP_DEFAULTS.callGasLimit),
    verificationGasLimit: toBigIntValue(userOp.verificationGasLimit, USER_OP_DEFAULTS.verificationGasLimit),
    preVerificationGas: toBigIntValue(userOp.preVerificationGas, USER_OP_DEFAULTS.preVerificationGas),
    maxFeePerGas: toBigIntValue(userOp.maxFeePerGas),
    maxPriorityFeePerGas: toBigIntValue(userOp.maxPriorityFeePerGas),
    paymasterAndData: userOp.paymasterAndData || USER_OP_DEFAULTS.paymasterAndData,
    signature: userOp.signature || USER_OP_DEFAULTS.signature,
  };
}

async function getFeeData() {
  const feeData = await blockchain.provider.getFeeData();
  const gasPrice = feeData.gasPrice || ethers.parseUnits('1', 'gwei');
  return {
    maxFeePerGas: feeData.maxFeePerGas || gasPrice,
    maxPriorityFeePerGas: feeData.maxPriorityFeePerGas || gasPrice,
  };
}

async function estimateCallGas(sender, callData) {
  try {
    return await blockchain.provider.estimateGas({ to: sender, data: callData });
  } catch {
    return USER_OP_DEFAULTS.callGasLimit;
  }
}

async function buildUserOperation(params) {
  if (!params.sender) {
    throw new Error('sender is required');
  }

  const feeData = await getFeeData();
  const nonce = params.nonce !== undefined
    ? toBigIntValue(params.nonce)
    : await blockchain.getNonce(params.sender, params.nonceKey || 0);
  const callData = params.callData || USER_OP_DEFAULTS.callData;
  const callGasLimit = params.callGasLimit !== undefined
    ? toBigIntValue(params.callGasLimit)
    : await estimateCallGas(params.sender, callData);

  const userOp = normalizeUserOp({
    ...USER_OP_DEFAULTS,
    ...params,
    nonce,
    callData,
    callGasLimit,
    maxFeePerGas: params.maxFeePerGas || feeData.maxFeePerGas,
    maxPriorityFeePerGas: params.maxPriorityFeePerGas || feeData.maxPriorityFeePerGas,
  });

  return userOp;
}

function encodeExecute(target, value, data = '0x') {
  const iface = new ethers.Interface(ZkECDSAABI);
  return iface.encodeFunctionData('execute', [target, toBigIntValue(value), data]);
}

function encodeExecuteBatch(dest, func) {
  const iface = new ethers.Interface(ZkECDSAABI);
  return iface.encodeFunctionData('executeBatch', [dest, func]);
}

function encodeTransfer(to, valueInWei) {
  return encodeExecute(to, valueInWei, '0x');
}

function encodeSignature({ authType = 0, identityCommitment, proof = '0x' }) {
  return ethers.AbiCoder.defaultAbiCoder().encode(['uint8', 'bytes32', 'bytes'], [authType, identityCommitment, proof]);
}

async function getUserOpHash(userOp) {
  const normalized = normalizeUserOp(userOp);
  return blockchain.entryPoint.getUserOpHash(normalized);
}

module.exports = {
  buildUserOperation,
  normalizeUserOp,
  serializeUserOp,
  encodeExecute,
  encodeExecuteBatch,
  encodeTransfer,
  encodeSignature,
  getUserOpHash,
};
