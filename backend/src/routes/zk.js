const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const prover = require('../zk/proverService');

router.get('/circuits', authenticate, async (req, res) => {
  res.json({ code: 200, data: prover.listCircuits() });
});

router.get('/circuits/:key', authenticate, async (req, res) => {
  try {
    res.json({ code: 200, data: prover.getCircuit(req.params.key) });
  } catch (err) {
    res.status(404).json({ code: 404, message: err.message });
  }
});

router.post('/ownership/inputs', authenticate, async (req, res) => {
  try {
    const inputs = prover.buildOwnershipInputs(req.body);
    res.json({ code: 200, data: { circuit: 'ownership', inputs } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `构造 ownership witness 输入失败: ${err.message}` });
  }
});

router.post('/recovery/inputs', authenticate, async (req, res) => {
  try {
    const inputs = prover.buildRecoveryInputs(req.body);
    res.json({ code: 200, data: { circuit: 'recovery', inputs } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `构造 recovery witness 输入失败: ${err.message}` });
  }
});

router.post('/inheritance/inputs', authenticate, async (req, res) => {
  try {
    const inputs = prover.buildInheritanceInputs(req.body);
    res.json({ code: 200, data: { circuit: 'inheritance', inputs } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `构造 inheritance witness 输入失败: ${err.message}` });
  }
});

router.post('/commit', authenticate, async (req, res) => {
  try {
    const body = req.body || {};
    const addresses = Array.isArray(body.addresses)
      ? body.addresses
      : (body.address ? [body.address] : []);
    if (addresses.length === 0) {
      return res.status(400).json({ code: 400, message: 'addresses 不能为空' });
    }
    const result = await prover.commitAddresses(addresses);
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(500).json({ code: 500, message: `Pedersen commitment 失败: ${err.message}` });
  }
});

router.post('/:circuitKey/inputs', authenticate, async (req, res) => {
  try {
    const inputs = prover.buildInputs(req.params.circuitKey, req.body);
    res.json({ code: 200, data: { circuit: req.params.circuitKey, inputs } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `构造 ${req.params.circuitKey} witness 输入失败: ${err.message}` });
  }
});

router.post('/signature/encode', authenticate, async (req, res) => {
  try {
    const signature = prover.encodeZkSignature(req.body);
    res.json({ code: 200, data: { signature } });
  } catch (err) {
    res.status(500).json({ code: 500, message: `编码 ZK signature 失败: ${err.message}` });
  }
});

router.post('/prove', authenticate, async (req, res) => {
  try {
    const result = await prover.generateProof(req.body);
    res.json({ code: 200, data: result });
  } catch (err) {
    res.status(501).json({ code: 501, message: err.message });
  }
});

module.exports = router;
