const { ethers } = require('ethers');
const userOpBuilder = require('../aa/userOpBuilder');
const blockchain = require('../services/blockchain');

const sponsoredUsage = new Map();

const DEFAULT_POLICY = {
  enabled: process.env.PAYMASTER_ENABLED === 'true',
  paymasterAddress: process.env.PAYMASTER_ADDRESS || '',
  dailyLimit: BigInt(process.env.PAYMASTER_DAILY_LIMIT || '10'),
  allowedOperations: (process.env.PAYMASTER_ALLOWED_OPERATIONS || 'transfer,recovery,inheritance').split(','),
  whitelist: (process.env.PAYMASTER_WHITELIST || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean),
};

function todayKey(address) {
  const day = new Date().toISOString().slice(0, 10);
  return `${address.toLowerCase()}:${day}`;
}

function getUsage(address) {
  return sponsoredUsage.get(todayKey(address)) || 0n;
}

function incrementUsage(address) {
  const key = todayKey(address);
  const next = (sponsoredUsage.get(key) || 0n) + 1n;
  sponsoredUsage.set(key, next);
  return next;
}

function getPolicy() {
  return {
    ...DEFAULT_POLICY,
    dailyLimit: DEFAULT_POLICY.dailyLimit.toString(),
    signerConfigured: !!(process.env.PAYMASTER_SIGNER_PRIVATE_KEY || process.env.BUNDLER_PRIVATE_KEY || process.env.PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY),
  };
}

async function getPaymasterSigner() {
  const signerKey = process.env.PAYMASTER_SIGNER_PRIVATE_KEY || process.env.BUNDLER_PRIVATE_KEY || process.env.PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
  if (signerKey) {
    return new ethers.Wallet(signerKey, blockchain.provider);
  }
  const accounts = await blockchain.provider.listAccounts();
  if (!accounts.length) {
    throw new Error('PAYMASTER_SIGNER_PRIVATE_KEY is not configured and no unlocked Geth account is available');
  }
  return accounts[0];
}

async function signPaymasterHash(hash) {
  const signer = await getPaymasterSigner();
  if (signer instanceof ethers.Wallet) {
    return signer.signMessage(ethers.getBytes(hash));
  }

  try {
    return await signer.signMessage(ethers.getBytes(hash));
  } catch (error) {
    const message = String(error?.message || '');
    if (!message.includes('personal_sign')) {
      throw error;
    }
    const signerAddress = await signer.getAddress();
    return await blockchain.provider.send('eth_sign', [signerAddress, hash]);
  }
}

function inferOperationType(userOp) {
  if (!userOp?.callData || userOp.callData === '0x') {
    return 'unknown';
  }
  return 'transfer';
}

function isWhitelisted(sender) {
  if (!DEFAULT_POLICY.whitelist.length) {
    return true;
  }
  return DEFAULT_POLICY.whitelist.includes(sender.toLowerCase());
}

function validateSponsorship(userOpInput, operationType) {
  const userOp = userOpBuilder.normalizeUserOp(userOpInput);
  const opType = operationType || inferOperationType(userOp);

  if (!DEFAULT_POLICY.enabled) {
    return {
      ok: false,
      reason: 'Paymaster is disabled. Set PAYMASTER_ENABLED=true to enable sponsorship policy.',
      operationType: opType,
    };
  }

  if (!DEFAULT_POLICY.paymasterAddress || !ethers.isAddress(DEFAULT_POLICY.paymasterAddress) || DEFAULT_POLICY.paymasterAddress === ethers.ZeroAddress) {
    return {
      ok: false,
      reason: 'PAYMASTER_ADDRESS is not configured',
      operationType: opType,
    };
  }

  if (!DEFAULT_POLICY.allowedOperations.includes(opType)) {
    return {
      ok: false,
      reason: `operation ${opType} is not allowed by paymaster policy`,
      operationType: opType,
    };
  }

  if (!isWhitelisted(userOp.sender)) {
    return {
      ok: false,
      reason: 'sender is not in paymaster whitelist',
      operationType: opType,
    };
  }

  const usage = getUsage(userOp.sender);
  if (usage >= DEFAULT_POLICY.dailyLimit) {
    return {
      ok: false,
      reason: 'daily sponsorship limit exceeded',
      operationType: opType,
      usage: usage.toString(),
      dailyLimit: DEFAULT_POLICY.dailyLimit.toString(),
    };
  }

  return {
    ok: true,
    reason: null,
    operationType: opType,
    usage: usage.toString(),
    dailyLimit: DEFAULT_POLICY.dailyLimit.toString(),
  };
}

async function sponsorUserOperation(userOpInput, options = {}) {
  const userOp = userOpBuilder.normalizeUserOp(userOpInput);
  const validation = validateSponsorship(userOp, options.operationType);

  if (!validation.ok) {
    throw new Error(validation.reason);
  }

  const validUntil = BigInt(options.validUntil || Math.floor(Date.now() / 1000) + 3600);
  const validAfter = BigInt(options.validAfter || 0);
  const paymasterContract = blockchain.getPaymasterContract();
  const hash = await paymasterContract.getHash(userOp, validUntil, validAfter);
  const signature = await signPaymasterHash(hash);
  const paymasterData = ethers.AbiCoder.defaultAbiCoder().encode(['uint48', 'uint48'], [validUntil, validAfter]);

  const paymasterAndData = ethers.concat([
    DEFAULT_POLICY.paymasterAddress,
    paymasterData,
    signature,
  ]);

  incrementUsage(userOp.sender);

  return {
    ...userOp,
    paymasterAndData,
  };
}

async function getPaymasterStatus() {
  const policy = getPolicy();
  let deposit = '0';
  let signerAddress = '';
  if (policy.paymasterAddress && ethers.isAddress(policy.paymasterAddress)) {
    try {
      deposit = await blockchain.getPaymasterDeposit(policy.paymasterAddress);
    } catch {
      deposit = '0';
    }
  }
  try {
    const signer = await getPaymasterSigner();
    signerAddress = signer.address || await signer.getAddress();
  } catch {
    signerAddress = '';
  }
  return {
    ...policy,
    deposit,
    signerAddress,
  };
}

module.exports = {
  getPolicy,
  getPaymasterStatus,
  validateSponsorship,
  sponsorUserOperation,
};
