const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');
const blockchain = require('../services/blockchain');
const bundlerService = require('../bundler/bundlerService');
const userOpBuilder = require('../aa/userOpBuilder');

const ZERO_ADDRESS = '0x' + '0'.repeat(40);
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function isDeployedAccount(address) {
  return !!address && address !== ZERO_ADDRESS;
}

/**
 * 以 Owner 身份提交一个 execute(...) UserOperation。
 * DemoVerifier 演示账户由后端自动构造占位签名；真实 verifier 返回 requiresSignature。
 */
async function submitOwnerAction(wallet, callData) {
  const nonce = await blockchain.getNonce(wallet.account_address);
  const userOp = await userOpBuilder.buildUserOperation({
    sender: wallet.account_address,
    nonce,
    callData,
    signature: '0x',
  });
  const userOpHash = await userOpBuilder.getUserOpHash(userOp);

  const demoAccount = await blockchain.isDemoVerifierAccount(wallet.account_address);
  if (!demoAccount) {
    return {
      requiresSignature: true,
      callData,
      userOpHash,
      userOp: userOpBuilder.serializeUserOp(userOp),
    };
  }

  userOp.signature = userOpBuilder.encodeSignature({
    authType: 1,
    identityCommitment: wallet.owner_hash,
    proof: '0x',
  });
  const submission = await bundlerService.submitUserOperation(userOp);
  return {
    requiresSignature: false,
    callData,
    userOpHash,
    userOp: userOpBuilder.serializeUserOp(userOp),
    submission,
  };
}

function readRetryUserOp(req) {
  if (!req.body?.signature) return null;
  let userOp = req.body.userOp;
  if (typeof userOp === 'string') {
    try { userOp = JSON.parse(userOp); } catch { return null; }
  }
  if (!userOp || typeof userOp !== 'object') return null;
  return { ...userOp, signature: req.body.signature };
}

async function submitRetriedUserOp(userOp) {
  const submission = await bundlerService.submitUserOperation(userOp);
  if (!submission.submitted || submission.event?.success === false) {
    const error = new Error(submission.reason || '链上提交失败');
    error.submission = submission;
    throw error;
  }
  return submission;
}

const ZERO_BYTES32 = '0x' + '0'.repeat(64);

let realDeployment = {};
try {
  realDeployment = require('../../../contracts/deployment.json').real || {};
} catch {
  realDeployment = {};
}

function getDeployVerifiers() {
  return {
    ownership: process.env.ULTRA_VERIFIER_ADDRESS || realDeployment.ownershipVerifier,
    recovery: process.env.RECOVERY_VERIFIER_ADDRESS || realDeployment.recoveryVerifier,
    inheritance: process.env.INHERITANCE_VERIFIER_ADDRESS || realDeployment.inheritanceVerifier,
  };
}

async function loadDeployRoles(walletId) {
  const [guardians] = await pool.query(
    "SELECT guardian_hash FROM guardians WHERE wallet_id = ? AND status = 'active' ORDER BY id",
    [walletId]
  );
  const [beneficiaries] = await pool.query(
    "SELECT beneficiary_hash FROM beneficiaries WHERE wallet_id = ? AND status = 'active' ORDER BY id LIMIT 1",
    [walletId]
  );
  return {
    guardianHashes: guardians.map(item => item.guardian_hash),
    beneficiary: beneficiaries[0]?.beneficiary_hash || ZERO_BYTES32,
  };
}

async function computeDeployTarget(wallet) {
  const verifiers = getDeployVerifiers();
  if (!verifiers.ownership || !verifiers.recovery || !verifiers.inheritance) {
    throw new Error('未配置完整 verifier 地址，无法部署真实账户');
  }
  const { guardianHashes, beneficiary } = await loadDeployRoles(wallet.id);
  const salt = BigInt(wallet.id);
  const threshold = wallet.recovery_threshold || 1;
  const pendingPeriod = wallet.pending_period || 300;
  const accountAddress = await blockchain.predictAccountAddressWithVerifiers(
    wallet.owner_hash,
    verifiers.ownership,
    verifiers.recovery,
    verifiers.inheritance,
    guardianHashes,
    threshold,
    pendingPeriod,
    beneficiary,
    salt
  );
  const factory = blockchain.getFactoryContract();
  const calldata = factory.interface.encodeFunctionData('createAccountWithVerifiers', [
    wallet.owner_hash,
    verifiers.ownership,
    verifiers.recovery,
    verifiers.inheritance,
    guardianHashes,
    threshold,
    pendingPeriod,
    beneficiary,
    salt
  ]);
  return {
    verifiers,
    guardianHashes,
    beneficiary,
    salt,
    threshold,
    pendingPeriod,
    accountAddress,
    calldata,
    factoryAddress: blockchain.ADDRESSES.ACCOUNT_FACTORY
  };
}

// GET /api/wallets - 获取用户钱包列表 (Owner only)
router.get('/', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE user_id = ? ORDER BY created_at DESC',
      [req.user.id]
    );
    // Enrich with on-chain balance
    for (const w of wallets) {
      if (w.account_address && w.account_address !== ZERO_ADDRESS) {
        try {
          w.chain_balance = await blockchain.getBalance(w.account_address);
        } catch { w.chain_balance = null; }
      }
    }
    res.json({ code: 200, data: wallets });
  } catch (error) {
    console.error('Get wallets error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/wallets - 创建钱包 (Owner only)
router.post('/', authenticate, authorize(ROLES.OWNER), [
  body('name').trim().notEmpty().withMessage('钱包名称不能为空'),
  body('wallet_type').isIn(['erc4337', 'eoa']).withMessage('钱包类型无效')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ code: 400, errors: errors.array() });
    }

    const { name, wallet_type, owner_hash, account_address, recovery_threshold, pending_period } = req.body;

    const [result] = await pool.query(
      `INSERT INTO wallets (user_id, name, account_address, owner_hash, wallet_type, recovery_threshold, pending_period)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, name, account_address || ZERO_ADDRESS, owner_hash || '0x', wallet_type, recovery_threshold || 2, pending_period || 300]
    );

    const [wallet] = await pool.query('SELECT * FROM wallets WHERE id = ?', [result.insertId]);

    res.status(201).json({ code: 201, message: '钱包创建成功', data: wallet[0] });
  } catch (error) {
    console.error('Create wallet error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/wallets/:id - 获取钱包详情 (Owner only)
router.get('/:id', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }

    // 获取守护者和受益人
    const [guardians] = await pool.query('SELECT * FROM guardians WHERE wallet_id = ?', [req.params.id]);
    const [beneficiaries] = await pool.query('SELECT * FROM beneficiaries WHERE wallet_id = ?', [req.params.id]);

    res.json({
      code: 200,
      data: { ...wallets[0], guardians, beneficiaries }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// PUT /api/wallets/:id - 更新钱包 (Owner only)
router.put('/:id', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const { name, recovery_threshold, pending_period } = req.body;
    const updates = [];
    const values = [];

    if (name) { updates.push('name = ?'); values.push(name); }
    if (recovery_threshold) { updates.push('recovery_threshold = ?'); values.push(recovery_threshold); }
    if (pending_period) { updates.push('pending_period = ?'); values.push(pending_period); }

    if (updates.length === 0) {
      return res.status(400).json({ code: 400, message: '无更新内容' });
    }

    values.push(req.params.id, req.user.id);
    await pool.query(
      `UPDATE wallets SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
      values
    );

    res.json({ code: 200, message: '钱包更新成功' });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/wallets/:id/deploy/prepare - 构建真实账户部署交易 (Owner only)
router.post('/:id/deploy/prepare', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }
    const wallet = wallets[0];
    if (isDeployedAccount(wallet.account_address)) {
      return res.status(400).json({ code: 400, message: '该钱包已绑定链上账户' });
    }
    if (!BYTES32_RE.test(wallet.owner_hash || '')) {
      return res.status(400).json({ code: 400, message: 'Owner Hash 无效，请先设置 Pedersen 身份承诺' });
    }
    const target = await computeDeployTarget(wallet);
    res.json({
      code: 200,
      message: '部署交易已准备，请使用 MetaMask 发送',
      data: {
        wallet_id: wallet.id,
        factory: target.factoryAddress,
        calldata: target.calldata,
        accountAddress: target.accountAddress,
        salt: target.salt.toString(),
        threshold: target.threshold,
        pendingPeriod: target.pendingPeriod,
        verifiers: target.verifiers
      }
    });
  } catch (error) {
    console.error('Prepare wallet deploy error:', error);
    res.status(500).json({ code: 500, message: error.message || '服务器内部错误' });
  }
});

// POST /api/wallets/:id/deploy/confirm - 确认链上部署并绑定地址 (Owner only)
router.post('/:id/deploy/confirm', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const { txHash, accountAddress } = req.body;
    if (!txHash) {
      return res.status(400).json({ code: 400, message: '缺少部署交易哈希' });
    }
    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }
    const wallet = wallets[0];
    if (isDeployedAccount(wallet.account_address)) {
      return res.status(400).json({ code: 400, message: '该钱包已绑定链上账户' });
    }
    const target = await computeDeployTarget(wallet);
    if (accountAddress && accountAddress.toLowerCase() !== target.accountAddress.toLowerCase()) {
      return res.status(400).json({ code: 400, message: '账户地址与工厂预测不一致' });
    }
    const receipt = await blockchain.getTransactionReceipt(txHash);
    if (!receipt || receipt.status !== 1) {
      return res.status(400).json({ code: 400, message: '部署交易未确认或执行失败' });
    }
    if (receipt.to && receipt.to.toLowerCase() !== target.factoryAddress.toLowerCase()) {
      return res.status(400).json({ code: 400, message: '交易目标不是 AccountFactory' });
    }
    const code = await blockchain.provider.getCode(target.accountAddress);
    if (!code || code === '0x') {
      return res.status(400).json({ code: 400, message: '链上尚未生成账户代码' });
    }
    const owner = await blockchain.getAccountOwner(target.accountAddress);
    if (!owner || owner.toLowerCase() !== wallet.owner_hash.toLowerCase()) {
      return res.status(400).json({ code: 400, message: '账户 Owner 与钱包配置不一致' });
    }
    await pool.query(
      'UPDATE wallets SET account_address = ? WHERE id = ? AND user_id = ?',
      [target.accountAddress, wallet.id, req.user.id]
    );
    res.json({
      code: 200,
      message: '智能账户已部署并绑定',
      data: { account_address: target.accountAddress, txHash }
    });
  } catch (error) {
    console.error('Confirm wallet deploy error:', error);
    res.status(500).json({ code: 500, message: error.message || '服务器内部错误' });
  }
});

// POST /api/wallets/:id/guardians - 添加守护者 (Owner only，链上 setGuardian)
router.post('/:id/guardians', authenticate, authorize(ROLES.OWNER), [
  body('guardian_hash').matches(BYTES32_RE).withMessage('守护者 Hash 必须是 bytes32')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ code: 400, errors: errors.array() });
    }

    const { guardian_hash, alias, guardian_user_id } = req.body;

    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }
    const wallet = wallets[0];

    const retriedUserOp = readRetryUserOp(req);
    if (retriedUserOp) {
      try {
        const submission = await submitRetriedUserOp(retriedUserOp);
        await pool.query(
          "UPDATE guardians SET status = 'active' WHERE wallet_id = ? AND guardian_hash = ? AND status = 'pending'",
          [req.params.id, guardian_hash]
        );
        return res.status(201).json({ code: 201, message: '守护者已添加并上链', data: { chain: { submission } } });
      } catch (error) {
        if (error.submission) {
          return res.status(502).json({ code: 502, message: error.message || '链上设置守护者失败', data: { chain: { submission: error.submission } } });
        }
        throw error;
      }
    }

    const deployed = isDeployedAccount(wallet.account_address);

    if (deployed && !BYTES32_RE.test(wallet.owner_hash || '')) {
      return res.status(400).json({ code: 400, message: '钱包 Owner Hash 无效，无法上链设置守护者' });
    }

    const [existingGuardian] = await pool.query(
      "SELECT id FROM guardians WHERE wallet_id = ? AND guardian_hash = ? AND status IN ('active', 'pending')",
      [req.params.id, guardian_hash]
    );
    if (existingGuardian.length > 0) {
      return res.status(409).json({ code: 409, message: '该守护者已存在' });
    }

    // changeOwner 后旧记录会变为 removed，但保留 guardian_user_id；
    // 用相同 hash 重新添加时复用该用户关联，保证 bob/guardian2 仍能看到待办。
    let linkedGuardianUserId = guardian_user_id || null;
    if (!linkedGuardianUserId) {
      const [previous] = await pool.query(
        'SELECT guardian_user_id FROM guardians WHERE wallet_id = ? AND guardian_hash = ? AND guardian_user_id IS NOT NULL ORDER BY id DESC LIMIT 1',
        [req.params.id, guardian_hash]
      );
      if (previous.length > 0) linkedGuardianUserId = previous[0].guardian_user_id;
    }

    const [result] = await pool.query(
      'INSERT INTO guardians (wallet_id, guardian_user_id, guardian_hash, alias, status) VALUES (?, ?, ?, ?, ?)',
      [req.params.id, linkedGuardianUserId, guardian_hash, alias || null, deployed ? 'pending' : 'active']
    );

    let chain = null;
    if (deployed) {
      const callData = blockchain.encodeSetGuardian(wallet.account_address, [guardian_hash]);
      chain = await submitOwnerAction(wallet, callData);

      if (chain.requiresSignature) {
        return res.status(202).json({
          code: 202,
          message: '守护者已写入待上链记录，等待 Owner ZK 签名后提交',
          data: { id: result.insertId, requiresSignature: true, ...chain }
        });
      }
      if (!chain.submission?.submitted || chain.submission.event?.success === false) {
        return res.status(502).json({
          code: 502,
          message: chain.submission?.reason || '链上设置守护者失败',
          data: { id: result.insertId, chain }
        });
      }
      await pool.query('UPDATE guardians SET status = ? WHERE id = ?', ['active', result.insertId]);
    }

    res.status(201).json({
      code: 201,
      message: deployed ? '守护者已添加并上链' : '守护者添加成功（账户未部署，暂未上链）',
      data: { id: result.insertId, chain }
    });
  } catch (error) {
    console.error('Add guardian error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// DELETE /api/wallets/:id/guardians/:guardianId - 移除守护者 (Owner only，链上 removeGuardian)
router.delete('/:id/guardians/:guardianId', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT g.*, w.account_address, w.owner_hash
       FROM guardians g JOIN wallets w ON g.wallet_id = w.id
       WHERE g.id = ? AND g.wallet_id = ? AND w.user_id = ?`,
      [req.params.guardianId, req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ code: 404, message: '守护者不存在' });
    }
    const guardian = rows[0];
    const wallet = { account_address: guardian.account_address, owner_hash: guardian.owner_hash };

    const retriedUserOp = readRetryUserOp(req);
    if (retriedUserOp) {
      try {
        const submission = await submitRetriedUserOp(retriedUserOp);
        await pool.query("UPDATE guardians SET status = 'removed' WHERE id = ? AND wallet_id = ?", [guardian.id, guardian.wallet_id]);
        return res.json({ code: 200, message: '守护者已移除', data: { id: guardian.id, chain: { submission } } });
      } catch (error) {
        if (error.submission) {
          return res.status(502).json({ code: 502, message: error.message || '链上移除守护者失败', data: { chain: { submission: error.submission } } });
        }
        throw error;
      }
    }

    let chain = null;
    if (isDeployedAccount(wallet.account_address)) {
      const callData = blockchain.encodeRemoveGuardian(wallet.account_address, [guardian.guardian_hash]);
      chain = await submitOwnerAction(wallet, callData);
      if (chain.requiresSignature) {
        return res.status(202).json({
          code: 202,
          message: '移除守护者需要 Owner ZK 签名，等待签名后提交',
          data: { id: guardian.id, requiresSignature: true, ...chain }
        });
      }
      if (!chain.submission?.submitted || chain.submission.event?.success === false) {
        return res.status(502).json({
          code: 502,
          message: chain.submission?.reason || '链上移除守护者失败',
          data: { id: guardian.id, chain }
        });
      }
    }

    await pool.query('UPDATE guardians SET status = ? WHERE id = ?', ['removed', guardian.id]);
    res.json({ code: 200, message: '守护者已移除', data: { id: guardian.id } });
  } catch (error) {
    console.error('Remove guardian error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/wallets/:id/beneficiaries - 添加受益人 (Owner only，链上 setBeneficiary)
router.post('/:id/beneficiaries', authenticate, authorize(ROLES.OWNER), [
  body('beneficiary_hash').matches(BYTES32_RE).withMessage('受益人 Hash 必须是 bytes32')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ code: 400, errors: errors.array() });
    }

    const { beneficiary_hash, alias, beneficiary_user_id } = req.body;

    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }
    const wallet = wallets[0];

    const retriedUserOp = readRetryUserOp(req);
    if (retriedUserOp) {
      try {
        const submission = await submitRetriedUserOp(retriedUserOp);
        await pool.query(
          "UPDATE beneficiaries SET status = 'active' WHERE wallet_id = ? AND beneficiary_hash = ? AND status = 'pending'",
          [req.params.id, beneficiary_hash]
        );
        return res.status(201).json({ code: 201, message: '受益人已添加并上链', data: { chain: { submission } } });
      } catch (error) {
        if (error.submission) {
          return res.status(502).json({ code: 502, message: error.message || '链上设置受益人失败', data: { chain: { submission: error.submission } } });
        }
        throw error;
      }
    }

    const deployed = isDeployedAccount(wallet.account_address);

    if (deployed && !BYTES32_RE.test(wallet.owner_hash || '')) {
      return res.status(400).json({ code: 400, message: '钱包 Owner Hash 无效，无法上链设置受益人' });
    }

    const [existingBeneficiary] = await pool.query(
      "SELECT id FROM beneficiaries WHERE wallet_id = ? AND beneficiary_hash = ? AND status IN ('active', 'pending')",
      [req.params.id, beneficiary_hash]
    );
    if (existingBeneficiary.length > 0) {
      return res.status(409).json({ code: 409, message: '该受益人已存在' });
    }

    let linkedBeneficiaryUserId = beneficiary_user_id || null;
    if (!linkedBeneficiaryUserId) {
      const [previous] = await pool.query(
        'SELECT beneficiary_user_id FROM beneficiaries WHERE wallet_id = ? AND beneficiary_hash = ? AND beneficiary_user_id IS NOT NULL ORDER BY id DESC LIMIT 1',
        [req.params.id, beneficiary_hash]
      );
      if (previous.length > 0) linkedBeneficiaryUserId = previous[0].beneficiary_user_id;
    }

    const [result] = await pool.query(
      'INSERT INTO beneficiaries (wallet_id, beneficiary_user_id, beneficiary_hash, alias, status) VALUES (?, ?, ?, ?, ?)',
      [req.params.id, linkedBeneficiaryUserId, beneficiary_hash, alias || null, deployed ? 'pending' : 'active']
    );

    let chain = null;
    if (deployed) {
      const callData = blockchain.encodeSetBeneficiary(wallet.account_address, beneficiary_hash);
      chain = await submitOwnerAction(wallet, callData);

      if (chain.requiresSignature) {
        return res.status(202).json({
          code: 202,
          message: '受益人已写入待上链记录，等待 Owner ZK 签名后提交',
          data: { id: result.insertId, requiresSignature: true, ...chain }
        });
      }
      if (!chain.submission?.submitted || chain.submission.event?.success === false) {
        return res.status(502).json({
          code: 502,
          message: chain.submission?.reason || '链上设置受益人失败',
          data: { id: result.insertId, chain }
        });
      }
      await pool.query('UPDATE beneficiaries SET status = ? WHERE id = ?', ['active', result.insertId]);
    }

    res.status(201).json({
      code: 201,
      message: deployed ? '受益人已添加并上链' : '受益人添加成功（账户未部署，暂未上链）',
      data: { id: result.insertId, chain }
    });
  } catch (error) {
    console.error('Add beneficiary error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// DELETE /api/wallets/:id/beneficiaries/:beneficiaryId - 移除受益人 (Owner only，链上 removeBeneficiary)
router.delete('/:id/beneficiaries/:beneficiaryId', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT b.*, w.account_address, w.owner_hash
       FROM beneficiaries b JOIN wallets w ON b.wallet_id = w.id
       WHERE b.id = ? AND b.wallet_id = ? AND w.user_id = ?`,
      [req.params.beneficiaryId, req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ code: 404, message: '受益人不存在' });
    }
    const beneficiary = rows[0];
    const wallet = { account_address: beneficiary.account_address, owner_hash: beneficiary.owner_hash };

    const retriedUserOp = readRetryUserOp(req);
    if (retriedUserOp) {
      try {
        const submission = await submitRetriedUserOp(retriedUserOp);
        await pool.query("UPDATE beneficiaries SET status = 'removed' WHERE id = ? AND wallet_id = ?", [beneficiary.id, beneficiary.wallet_id]);
        return res.json({ code: 200, message: '受益人已移除', data: { id: beneficiary.id, chain: { submission } } });
      } catch (error) {
        if (error.submission) {
          return res.status(502).json({ code: 502, message: error.message || '链上移除受益人失败', data: { chain: { submission: error.submission } } });
        }
        throw error;
      }
    }

    let chain = null;
    if (isDeployedAccount(wallet.account_address)) {
      const callData = blockchain.encodeRemoveBeneficiary(wallet.account_address, beneficiary.beneficiary_hash);
      chain = await submitOwnerAction(wallet, callData);
      if (chain.requiresSignature) {
        return res.status(202).json({
          code: 202,
          message: '移除受益人需要 Owner ZK 签名，等待签名后提交',
          data: { id: beneficiary.id, requiresSignature: true, ...chain }
        });
      }
      if (!chain.submission?.submitted || chain.submission.event?.success === false) {
        return res.status(502).json({
          code: 502,
          message: chain.submission?.reason || '链上移除受益人失败',
          data: { id: beneficiary.id, chain }
        });
      }
    }

    await pool.query('UPDATE beneficiaries SET status = ? WHERE id = ?', ['removed', beneficiary.id]);
    res.json({ code: 200, message: '受益人已移除', data: { id: beneficiary.id } });
  } catch (error) {
    console.error('Remove beneficiary error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
