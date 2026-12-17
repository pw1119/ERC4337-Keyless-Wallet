const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const userOpBuilder = require('../aa/userOpBuilder');
const bundler = require('../bundler/bundlerService');
const blockchain = require('../services/blockchain');

router.get('/status', authenticate, async (req, res) => {
  res.json({
    code: 200,
    data: {
      service: 'lightweight-bundler',
      entryPoint: blockchain.ADDRESSES.ENTRY_POINT,
      mempoolSize: bundler.getMempool().length,
      capabilities: [
        'buildUserOperation',
        'simulateValidation',
        'mempool',
        'handleOps',
      ],
    },
  });
});

router.post('/userop/build', authenticate, async (req, res) => {
  try {
    const userOp = await userOpBuilder.buildUserOperation(req.body);
    const userOpHash = await userOpBuilder.getUserOpHash(userOp);
    res.json({
      code: 200,
      data: {
        userOp: userOpBuilder.serializeUserOp(userOp),
        userOpHash,
      },
    });
  } catch (err) {
    res.status(500).json({ code: 500, message: `构造 UserOperation 失败: ${err.message}` });
  }
});

router.post('/userop/encode', authenticate, async (req, res) => {
  try {
    const { type, params = {} } = req.body;
    let callData;

    switch (type) {
      case 'transfer':
        callData = userOpBuilder.encodeTransfer(params.to, params.value);
        break;
      case 'execute':
        callData = userOpBuilder.encodeExecute(params.target, params.value || 0, params.data || '0x');
        break;
      case 'executeBatch':
        callData = userOpBuilder.encodeExecuteBatch(params.dest || [], params.func || []);
        break;
      case 'approveRecovery':
        callData = blockchain.encodeApproveRecovery(params.accountAddress || params.sender, params.newOwnerHash, params.guardianHash);
        break;
      case 'executeRecovery':
        callData = blockchain.encodeExecuteRecovery(params.accountAddress || params.sender, params.newOwnerHash);
        break;
      case 'proposeInheritance':
        callData = blockchain.encodeProposeInheritance(params.accountAddress || params.sender, params.beneficiaryHash);
        break;
      case 'executeInheritance':
        callData = blockchain.encodeExecuteInheritance(params.accountAddress || params.sender, params.beneficiaryHash, params.inheritanceCount);
        break;
      case 'approveInheritance':
        callData = blockchain.encodeApproveInheritance(params.accountAddress || params.sender, params.inheritanceCount);
        break;
      case 'rejectInheritance':
        callData = blockchain.encodeRejectInheritance(params.accountAddress || params.sender, params.inheritanceCount);
        break;
      case 'setZKVerifier':
        callData = blockchain.encodeSetZKVerifier(params.accountAddress || params.sender, params.authType, params.verifierAddress);
        break;
      case 'setZKVerifiers':
        callData = blockchain.encodeSetZKVerifiers(
          params.accountAddress || params.sender,
          params.ownershipVerifier,
          params.recoveryVerifier,
          params.inheritanceVerifier
        );
        break;
      default:
        return res.status(400).json({ code: 400, message: '不支持的 UserOperation 编码类型' });
    }

    res.json({ code: 200, data: { type, callData } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `编码 UserOperation callData 失败: ${err.message}` });
  }
});

router.post('/userop/hash', authenticate, async (req, res) => {
  try {
    const userOp = userOpBuilder.normalizeUserOp(req.body.userOp || req.body);
    const userOpHash = await userOpBuilder.getUserOpHash(userOp);
    res.json({ code: 200, data: { userOpHash } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `计算 UserOperation hash 失败: ${err.message}` });
  }
});

router.post('/simulate', authenticate, async (req, res) => {
  try {
    const result = await bundler.simulateValidation(req.body.userOp || req.body);
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `模拟验证失败: ${err.message}` });
  }
});

router.post('/sendUserOperation', authenticate, async (req, res) => {
  try {
    const item = await bundler.addUserOp(req.body.userOp || req.body, {
      allowInvalid: !!req.body.allowInvalid,
    });
    res.json({
      code: 200,
      data: {
        userOpHash: item.userOpHash,
        validation: item.validation,
        queued: true,
      },
    });
  } catch (err) {
    res.status(500).json({ code: 500, message: `提交 UserOperation 失败: ${err.message}` });
  }
});

router.get('/mempool', authenticate, async (req, res) => {
  res.json({ code: 200, data: bundler.getMempool() });
});

router.post('/handleOps', authenticate, async (req, res) => {
  try {
    const result = await bundler.handleOps({
      maxOps: Number(req.body.maxOps || 10),
      beneficiary: req.body.beneficiary,
    });
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `打包提交失败: ${err.message}` });
  }
});

router.post('/demo/mock-transfer', authenticate, async (req, res) => {
  try {
    const result = await bundler.runMockTransferClosedLoop({
      sender: req.body.sender,
      to: req.body.to,
      value: req.body.value || '0',
      nonceKey: req.body.nonceKey || 0,
      beneficiary: req.body.beneficiary,
    });
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `真实 AA 闭环演示失败: ${err.message}` });
  }
});

router.post('/demo/smart-account-transfer', authenticate, async (req, res) => {
  try {
    const result = await bundler.runDemoSmartAccountClosedLoop({
      sender: req.body.sender,
      to: req.body.to,
      value: req.body.value || '0',
      nonceKey: req.body.nonceKey || 0,
      beneficiary: req.body.beneficiary,
    });
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `正式 SmartAccount AA 闭环演示失败: ${err.message}` });
  }
});

router.post('/demo/smart-account-inspect', authenticate, async (req, res) => {
  try {
    const result = await bundler.inspectDemoSmartAccountUserOp({
      sender: req.body.sender,
      to: req.body.to,
      value: req.body.value || '0',
      nonceKey: req.body.nonceKey || 0,
    });
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `正式 SmartAccount UserOp 诊断失败: ${err.message}` });
  }
});

module.exports = router;
