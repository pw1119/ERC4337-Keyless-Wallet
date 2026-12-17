const { ethers } = require('ethers');
const blockchain = require('../services/blockchain');
const userOpBuilder = require('../aa/userOpBuilder');

const mempool = [];

function stringifyDeep(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(stringifyDeep);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stringifyDeep(item)]));
  }
  return value;
}

async function getBundlerSigner() {
  const privateKey = process.env.BUNDLER_PRIVATE_KEY || process.env.PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
  if (privateKey) {
    return new ethers.Wallet(privateKey, blockchain.provider);
  }
  const accounts = await blockchain.provider.listAccounts();
  if (!accounts.length) {
    throw new Error('No unlocked account available. Set BUNDLER_PRIVATE_KEY or unlock a Geth account.');
  }
  return accounts[0];
}

function userOpKey(userOp) {
  return `${userOp.sender.toLowerCase()}:${userOp.nonce.toString()}`;
}

function hasDuplicate(userOp) {
  const key = userOpKey(userOp);
  return mempool.some(item => item.key === key);
}

function sortMempool() {
  mempool.sort((a, b) => {
    if (a.userOp.maxPriorityFeePerGas === b.userOp.maxPriorityFeePerGas) {
      return Number(b.receivedAt - a.receivedAt);
    }
    return a.userOp.maxPriorityFeePerGas > b.userOp.maxPriorityFeePerGas ? -1 : 1;
  });
}

function parseEntryPointError(error) {
  if (!error?.data) {
    return null;
  }
  try {
    return blockchain.entryPoint.interface.parseError(error.data);
  } catch {
    return null;
  }
}

async function simulateValidation(userOpInput) {
  const userOp = userOpBuilder.normalizeUserOp(userOpInput);
  const userOpHash = await blockchain.entryPoint.getUserOpHash(userOp);

  try {
    await blockchain.entryPoint.simulateValidation.staticCall(userOp);
    return {
      ok: true,
      userOpHash,
      reason: null,
    };
  } catch (error) {
    const parsed = parseEntryPointError(error);
    if (parsed?.name === 'ValidationResult' || parsed?.name === 'ValidationResultWithAggregation') {
      return {
        ok: true,
        userOpHash,
        reason: null,
        validationResult: {
          name: parsed.name,
          args: stringifyDeep(parsed.args),
        },
      };
    }
    if (parsed?.name === 'FailedOp') {
      return {
        ok: false,
        userOpHash,
        reason: parsed.args.reason,
        failedOpIndex: parsed.args.opIndex.toString(),
      };
    }
    const message = error?.shortMessage || error?.reason || error?.message || 'simulateValidation reverted';
    return {
      ok: false,
      userOpHash,
      reason: message,
    };
  }
}

async function addUserOp(userOpInput, options = {}) {
  const userOp = userOpBuilder.normalizeUserOp(userOpInput);
  const validation = await simulateValidation(userOp);

  if (!options.allowInvalid && !validation.ok) {
    throw new Error(`simulateValidation failed: ${validation.reason}`);
  }

  if (hasDuplicate(userOp)) {
    throw new Error('duplicate UserOperation in mempool');
  }

  const item = {
    key: userOpKey(userOp),
    userOp,
    userOpHash: validation.userOpHash,
    validation,
    receivedAt: Date.now(),
  };

  mempool.push(item);
  sortMempool();

  return item;
}

function getMempool() {
  return mempool.map(item => ({
    key: item.key,
    userOpHash: item.userOpHash,
    userOp: userOpBuilder.serializeUserOp(item.userOp),
    validation: item.validation,
    receivedAt: item.receivedAt,
  }));
}

function removeFromMempool(keys) {
  const keySet = new Set(keys);
  for (let i = mempool.length - 1; i >= 0; i--) {
    if (keySet.has(mempool[i].key)) {
      mempool.splice(i, 1);
    }
  }
}

async function handleOps({ maxOps = 10, beneficiary } = {}) {
  if (mempool.length === 0) {
    return {
      submitted: false,
      reason: 'mempool is empty',
      txHash: null,
      count: 0,
    };
  }

  const signer = await getBundlerSigner();
  const entryPointWithSigner = blockchain.entryPoint.connect(signer);
  const selected = mempool.slice(0, maxOps);
  const ops = selected.map(item => item.userOp);
  const signerAddress = await signer.getAddress();
  const bundlerBeneficiary = beneficiary || signerAddress;

  try {
    const tx = await entryPointWithSigner.handleOps(ops, bundlerBeneficiary);
    const receipt = await tx.wait();
    removeFromMempool(selected.map(item => item.key));

    return {
      submitted: true,
      txHash: tx.hash,
      blockNumber: receipt.blockNumber,
      count: ops.length,
      beneficiary: bundlerBeneficiary,
    };
  } catch (error) {
    return {
      submitted: false,
      reason: error?.shortMessage || error?.reason || error?.message || 'handleOps failed',
      txHash: null,
      count: ops.length,
      beneficiary: bundlerBeneficiary,
    };
  }
}

async function submitUserOperation(userOpInput, { beneficiary } = {}) {
  const userOp = userOpBuilder.normalizeUserOp(userOpInput);
  const signer = await getBundlerSigner();
  const entryPointWithSigner = blockchain.entryPoint.connect(signer);
  const signerAddress = await signer.getAddress();
  const bundlerBeneficiary = beneficiary || signerAddress;
  const userOpHash = await blockchain.entryPoint.getUserOpHash(userOp);

  try {
    const tx = await entryPointWithSigner.handleOps([userOp], bundlerBeneficiary);
    const receipt = await tx.wait();
    removeFromMempool([userOpKey(userOp)]);
    const userOperationEvent = receipt.logs
      .map(log => {
        try {
          return blockchain.entryPoint.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find(parsed => parsed?.name === 'UserOperationEvent' && parsed.args.userOpHash === userOpHash);

    return {
      submitted: true,
      txHash: tx.hash,
      blockNumber: receipt.blockNumber,
      count: 1,
      beneficiary: bundlerBeneficiary,
      userOpHash,
      event: userOperationEvent ? stringifyDeep({
        userOpHash: userOperationEvent.args.userOpHash,
        sender: userOperationEvent.args.sender,
        paymaster: userOperationEvent.args.paymaster,
        nonce: userOperationEvent.args.nonce,
        success: userOperationEvent.args.success,
        actualGasCost: userOperationEvent.args.actualGasCost,
        actualGasUsed: userOperationEvent.args.actualGasUsed,
      }) : null,
    };
  } catch (error) {
    return {
      submitted: false,
      reason: error?.shortMessage || error?.reason || error?.message || 'handleOps failed',
      txHash: null,
      count: 1,
      beneficiary: bundlerBeneficiary,
      userOpHash,
    };
  }
}

async function resolveClosedLoopTarget(to) {
  const signer = await getBundlerSigner();
  const signerAddress = await signer.getAddress();
  const target = to || signerAddress;
  if (!ethers.isAddress(target)) {
    throw new Error('target address is invalid');
  }
  return target;
}

async function queueUserOperation(userOp, userOpHash) {
  try {
    return await addUserOp(userOp, { allowInvalid: false });
  } catch (error) {
    if (!String(error.message || '').includes('duplicate UserOperation')) {
      throw error;
    }
    return {
      key: userOpKey(userOp),
      userOpHash,
      receivedAt: Date.now(),
      duplicate: true,
    };
  }
}

async function runClosedLoop({
  accountAddress,
  configError,
  deployedName,
  depositError,
  to,
  value,
  nonceKey,
  beneficiary,
  prepare = async () => ({}),
  buildUserOp,
  beforeExtra = async () => ({}),
  afterExtra = async () => ({}),
  responseExtra = () => ({}),
  flow,
}) {
  if (!accountAddress || !ethers.isAddress(accountAddress) || accountAddress === ethers.ZeroAddress) {
    throw new Error(configError);
  }

  const code = await blockchain.provider.getCode(accountAddress);
  if (!code || code === '0x') {
    throw new Error(`${deployedName} is not deployed at ${accountAddress}`);
  }

  const target = await resolveClosedLoopTarget(to);
  const deposit = await blockchain.entryPoint.balanceOf(accountAddress);
  if (deposit === 0n) {
    throw new Error(depositError);
  }

  const context = await prepare({ accountAddress, target });
  const before = {
    senderBalance: ethers.formatEther(await blockchain.provider.getBalance(accountAddress)),
    targetBalance: ethers.formatEther(await blockchain.provider.getBalance(target)),
    entryPointDeposit: ethers.formatEther(deposit),
    ...(await beforeExtra(context)),
  };
  const callData = userOpBuilder.encodeTransfer(target, BigInt(value || '0'));
  const { userOp, extra = {} } = await buildUserOp({ accountAddress, callData, nonceKey, context });
  const userOpHash = await blockchain.entryPoint.getUserOpHash(userOp);
  const simulation = await simulateValidation(userOp);

  if (!simulation.ok) {
    throw new Error(`simulateValidation failed: ${simulation.reason}`);
  }

  const queued = await queueUserOperation(userOp, userOpHash);
  const submission = await submitUserOperation(userOp, { beneficiary });
  const after = {
    senderBalance: ethers.formatEther(await blockchain.provider.getBalance(accountAddress)),
    targetBalance: ethers.formatEther(await blockchain.provider.getBalance(target)),
    entryPointDeposit: ethers.formatEther(await blockchain.entryPoint.balanceOf(accountAddress)),
    ...(await afterExtra(context)),
  };

  return {
    closedLoop: submission.submitted && submission.event?.success === true,
    flow,
    sender: accountAddress,
    target,
    value: value.toString(),
    ...responseExtra(context),
    ...extra,
    callData,
    userOp: userOpBuilder.serializeUserOp(userOp),
    userOpHash,
    simulation,
    queued: {
      key: queued.key,
      userOpHash: queued.userOpHash,
      receivedAt: queued.receivedAt,
      duplicate: !!queued.duplicate,
    },
    submission,
    before,
    after,
  };
}

async function runMockTransferClosedLoop({ sender, to, value = '0', nonceKey = 0, beneficiary } = {}) {
  const mockAccount = sender || blockchain.ADDRESSES.MOCK_ACCOUNT;
  return runClosedLoop({
    accountAddress: mockAccount,
    configError: 'MOCK_ACCOUNT_ADDRESS is not configured',
    deployedName: 'Mock4337Account',
    depositError: 'Mock4337Account has no EntryPoint deposit',
    to,
    value,
    nonceKey,
    beneficiary,
    buildUserOp: async ({ accountAddress, callData, nonceKey }) => ({
      userOp: await userOpBuilder.buildUserOperation({
        sender: accountAddress,
        callData,
        nonceKey,
        signature: '0x',
      }),
    }),
    flow: [
      'Frontend',
      'UserOperation Builder',
      'Bundler receive',
      'EntryPoint.simulateValidation',
      'EntryPoint.handleOps',
      'Mock4337Account.validateUserOp',
      'Mock4337Account.execute',
    ],
  });
}

async function runDemoSmartAccountClosedLoop({ sender, to, value = '0', nonceKey = 0, beneficiary } = {}) {
  const smartAccount = sender || blockchain.ADDRESSES.DEMO_SMART_ACCOUNT;
  return runClosedLoop({
    accountAddress: smartAccount,
    configError: 'DEMO_SMART_ACCOUNT_ADDRESS is not configured. Run npm run deploy:demo-smart-account in contracts first.',
    deployedName: 'Demo SmartAccount',
    depositError: 'Demo SmartAccount has no EntryPoint deposit',
    to,
    value,
    nonceKey,
    beneficiary,
    prepare: async ({ accountAddress }) => {
      const account = blockchain.getAccountContract(accountAddress);
      return {
        account,
        ownerHash: await account.owner(),
      };
    },
    beforeExtra: async context => ({
      ownerHash: context.ownerHash,
    }),
    afterExtra: async context => ({
      ownerHash: await context.account.owner(),
    }),
    responseExtra: () => ({
      authType: 1,
    }),
    buildUserOp: async ({ accountAddress, callData, nonceKey, context }) => {
      const signature = userOpBuilder.encodeSignature({
        authType: 1,
        identityCommitment: context.ownerHash,
        proof: '0x',
      });
      return {
        userOp: await userOpBuilder.buildUserOperation({
          sender: accountAddress,
          callData,
          nonceKey,
          callGasLimit: 500000n,
          verificationGasLimit: 2000000n,
          preVerificationGas: 100000n,
          signature,
        }),
        extra: {
          signature,
        },
      };
    },
    flow: [
      'Frontend',
      'UserOperation Builder',
      'Bundler receive',
      'EntryPoint.simulateValidation',
      'EntryPoint.handleOps',
      'ZkECDSAA.validateUserOp',
      'ZkECDSAA._validateSignature',
      'DemoVerifier.verify',
      'ZkECDSAA.execute',
    ],
  });
}

async function inspectDemoSmartAccountUserOp({ sender, to, value = '0', nonceKey = 0 } = {}) {
  const smartAccount = sender || blockchain.ADDRESSES.DEMO_SMART_ACCOUNT;
  if (!smartAccount || !ethers.isAddress(smartAccount) || smartAccount === ethers.ZeroAddress) {
    throw new Error('DEMO_SMART_ACCOUNT_ADDRESS is not configured');
  }

  const signer = await getBundlerSigner();
  const signerAddress = await signer.getAddress();
  const target = to || signerAddress;
  const account = blockchain.getAccountContract(smartAccount);
  const ownerHash = await account.owner();
  const verifier = await account.verifier();
  const recoveryVerifier = await account.recoveryVerifier();
  const inheritanceVerifier = await account.inheritanceVerifier();
  const deposit = await blockchain.entryPoint.balanceOf(smartAccount);
  const callData = userOpBuilder.encodeTransfer(target, BigInt(value || '0'));
  const signature = userOpBuilder.encodeSignature({
    authType: 1,
    identityCommitment: ownerHash,
    proof: '0x',
  });
  const userOp = await userOpBuilder.buildUserOperation({
    sender: smartAccount,
    callData,
    nonceKey,
    callGasLimit: 500000n,
    verificationGasLimit: 2000000n,
    preVerificationGas: 100000n,
    signature,
  });
  const userOpHash = await blockchain.entryPoint.getUserOpHash(userOp);
  const simulation = await simulateValidation(userOp);
  let directValidation;

  try {
    const validationData = await account.validateUserOp.staticCall(userOp, userOpHash, 0n);
    directValidation = {
      ok: true,
      validationData: validationData.toString(),
    };
  } catch (error) {
    directValidation = {
      ok: false,
      reason: error?.shortMessage || error?.reason || error?.message || 'validateUserOp reverted',
      data: error?.data || null,
    };
  }

  return {
    smartAccount,
    target,
    ownerHash,
    verifier,
    recoveryVerifier,
    inheritanceVerifier,
    entryPoint: blockchain.ADDRESSES.ENTRY_POINT,
    deposit: deposit.toString(),
    callData,
    signature,
    userOp: userOpBuilder.serializeUserOp(userOp),
    userOpHash,
    simulation,
    directValidation,
  };
}

module.exports = {
  simulateValidation,
  addUserOp,
  getMempool,
  handleOps,
  submitUserOperation,
  runMockTransferClosedLoop,
  runDemoSmartAccountClosedLoop,
  inspectDemoSmartAccountUserOp,
};
