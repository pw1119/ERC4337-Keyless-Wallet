const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const blockchain = require('../services/blockchain');

// ─── 公共链信息 ────────────────────────────────────────

// GET /api/blockchain/network - 网络信息
router.get('/network', async (req, res) => {
  try {
    const [network, blockNumber, gasPrice] = await Promise.all([
      blockchain.getNetwork(),
      blockchain.getBlockNumber(),
      blockchain.getGasPrice(),
    ]);
    res.json({
      code: 200,
      data: {
        network,
        blockNumber,
        gasPrice,
        entryPoint: blockchain.ADDRESSES.ENTRY_POINT,
        accountFactory: blockchain.ADDRESSES.ACCOUNT_FACTORY,
        ultraVerifier: blockchain.ADDRESSES.ULTRA_VERIFIER,
        paymaster: blockchain.ADDRESSES.PAYMASTER,
        mockAccount: blockchain.ADDRESSES.MOCK_ACCOUNT,
        smartAccount: blockchain.ADDRESSES.SMART_ACCOUNT,
        demoSmartAccount: blockchain.ADDRESSES.DEMO_SMART_ACCOUNT,
        demoVerifier: blockchain.ADDRESSES.DEMO_VERIFIER,
        rpcUrl: process.env.ETH_RPC_URL || 'http://127.0.0.1:8545',
      }
    });
  } catch (err) {
    console.error('Network info error:', err.message);
    res.json({
      code: 200,
      data: {
        network: { name: 'unknown', chainId: 0 },
        blockNumber: 0,
        gasPrice: { gasPrice: '0', maxFeePerGas: '0', maxPriorityFeePerGas: '0' },
        entryPoint: blockchain.ADDRESSES.ENTRY_POINT,
        accountFactory: blockchain.ADDRESSES.ACCOUNT_FACTORY,
        ultraVerifier: blockchain.ADDRESSES.ULTRA_VERIFIER,
        paymaster: blockchain.ADDRESSES.PAYMASTER,
        mockAccount: blockchain.ADDRESSES.MOCK_ACCOUNT,
        smartAccount: blockchain.ADDRESSES.SMART_ACCOUNT,
        demoSmartAccount: blockchain.ADDRESSES.DEMO_SMART_ACCOUNT,
        demoVerifier: blockchain.ADDRESSES.DEMO_VERIFIER,
        rpcUrl: process.env.ETH_RPC_URL || 'http://127.0.0.1:8545',
        offline: true,
      }
    });
  }
});

// GET /api/blockchain/balance/:address - ETH 余额
router.get('/balance/:address', async (req, res) => {
  try {
    const balance = await blockchain.getBalance(req.params.address);
    res.json({ code: 200, data: { address: req.params.address, balance, unit: 'ETH' } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `获取余额失败: ${err.message}` });
  }
});

// GET /api/blockchain/tx/:hash - 交易详情
router.get('/tx/:hash', async (req, res) => {
  try {
    const [tx, receipt] = await Promise.all([
      blockchain.getTransaction(req.params.hash),
      blockchain.getTransactionReceipt(req.params.hash),
    ]);
    res.json({ code: 200, data: { transaction: tx, receipt } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `查询交易失败: ${err.message}` });
  }
});

// ─── 智能账户（需登录） ───────────────────────────────

// GET /api/blockchain/account/:address - 读取链上账户状态
router.get('/account/:address', authenticate, async (req, res) => {
  try {
    const addr = req.params.address;
    const results = await Promise.allSettled([
      blockchain.getBalance(addr),
      blockchain.getAccountOwner(addr),
      blockchain.getAccountVerifiers(addr),
      blockchain.getAccountDeposit(addr),
      blockchain.getRecoveryThreshold(addr),
      blockchain.getPendingPeriod(addr),
      blockchain.getInheritanceCount(addr),
    ]);

    const getValue = (r) => r.status === 'fulfilled' ? r.value : null;

    res.json({
      code: 200,
      data: {
        address: addr,
        balance: getValue(results[0]),
        ownerHash: getValue(results[1]),
        zkVerifiers: getValue(results[2]),
        entryPointDeposit: getValue(results[3]),
        recoveryThreshold: getValue(results[4]),
        pendingPeriod: getValue(results[5]),
        inheritanceCount: getValue(results[6]),
      }
    });
  } catch (err) {
    res.status(500).json({ code: 500, message: `读取账户失败: ${err.message}` });
  }
});

// POST /api/blockchain/account/predict - 预测账户地址（创建前）
router.post('/account/predict', authenticate, authorize('owner'), async (req, res) => {
  try {
    const {
      ownerHash,
      verifier,
      ownershipVerifier,
      recoveryVerifier,
      inheritanceVerifier,
      guardians,
      threshold,
      pendingPeriod,
      beneficiary,
      salt
    } = req.body;
    const predicted = ownershipVerifier && recoveryVerifier && inheritanceVerifier
      ? await blockchain.predictAccountAddressWithVerifiers(
        ownerHash,
        ownershipVerifier,
        recoveryVerifier,
        inheritanceVerifier,
        guardians,
        threshold,
        pendingPeriod,
        beneficiary,
        salt || 0
      )
      : await blockchain.predictAccountAddress(
        ownerHash,
        verifier,
        guardians,
        threshold,
        pendingPeriod,
        beneficiary,
        salt || 0
      );
    res.json({ code: 200, data: { predictedAddress: predicted } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `地址预测失败: ${err.message}` });
  }
});

// ─── Guardian 链上验证 ────────────────────────────────

// GET /api/blockchain/guardian/check - 检查是否是链上守护者
router.get('/guardian/check', authenticate, async (req, res) => {
  try {
    const { accountAddress, guardianHash } = req.query;
    if (!accountAddress || !guardianHash) {
      return res.status(400).json({ code: 400, message: '缺少参数' });
    }
    const result = await blockchain.isGuardian(accountAddress, guardianHash);
    res.json({ code: 200, data: { isGuardian: result } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `验证失败: ${err.message}` });
  }
});

// ─── Recovery 链上状态 ────────────────────────────────

// GET /api/blockchain/recovery/:accountAddress/:newOwnerHash
router.get('/recovery/:accountAddress/:newOwnerHash', authenticate, async (req, res) => {
  try {
    const { accountAddress, newOwnerHash } = req.params;
    const [approvalCount, threshold] = await Promise.all([
      blockchain.getApprovalCount(accountAddress, newOwnerHash),
      blockchain.getRecoveryThreshold(accountAddress),
    ]);
    res.json({
      code: 200,
      data: { approvalCount, threshold, completed: approvalCount >= threshold }
    });
  } catch (err) {
    res.status(500).json({ code: 500, message: `查询恢复状态失败: ${err.message}` });
  }
});

// ─── Inheritance 链上状态 ──────────────────────────────

// GET /api/blockchain/inheritance/:accountAddress/:count
router.get('/inheritance/:accountAddress/:count', authenticate, async (req, res) => {
  try {
    const { accountAddress, count } = req.params;
    const inheritance = await blockchain.getInheritance(accountAddress, count);
    res.json({ code: 200, data: inheritance });
  } catch (err) {
    res.status(500).json({ code: 500, message: `查询继承状态失败: ${err.message}` });
  }
});

// ─── UserOp Events ────────────────────────────────────

// GET /api/blockchain/events/:sender
router.get('/events/:sender', authenticate, async (req, res) => {
  try {
    const events = await blockchain.getUserOpEvents(req.params.sender, req.query.fromBlock || 0);
    res.json({ code: 200, data: events });
  } catch (err) {
    res.json({ code: 200, data: [], message: err.message });
  }
});

module.exports = router;
