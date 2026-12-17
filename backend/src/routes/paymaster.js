const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const paymaster = require('../paymaster/paymasterService');
const userOpBuilder = require('../aa/userOpBuilder');

router.get('/policy', authenticate, async (req, res) => {
  res.json({ code: 200, data: paymaster.getPolicy() });
});

router.get('/status', authenticate, async (req, res) => {
  const status = await paymaster.getPaymasterStatus();
  res.json({ code: 200, data: status });
});

router.post('/validate', authenticate, async (req, res) => {
  try {
    const result = paymaster.validateSponsorship(req.body.userOp || req.body, req.body.operationType);
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `Paymaster 策略校验失败: ${err.message}` });
  }
});

router.post('/sponsor', authenticate, async (req, res) => {
  try {
    const sponsored = await paymaster.sponsorUserOperation(req.body.userOp || req.body, {
      operationType: req.body.operationType,
      validUntil: req.body.validUntil,
      validAfter: req.body.validAfter,
      policyId: req.body.policyId,
    });
    res.json({
      code: 200,
      data: {
        userOp: userOpBuilder.serializeUserOp(sponsored),
        paymasterAndData: sponsored.paymasterAndData,
      },
    });
  } catch (err) {
    res.status(500).json({ code: 500, message: `Paymaster 赞助失败: ${err.message}` });
  }
});

module.exports = router;
