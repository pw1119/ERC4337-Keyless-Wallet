const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');
const blockchain = require('../services/blockchain');
const bundlerService = require('../bundler/bundlerService');
const userOpBuilder = require('../aa/userOpBuilder');

function hasUsableSignature(signature) {
  return typeof signature === 'string' && signature !== '' && signature !== '0x';
}

async function clearWalletAuthorities(walletId) {
  await pool.query(
    "UPDATE guardians SET status = 'removed' WHERE wallet_id = ? AND status IN ('active', 'pending')",
    [walletId]
  );
  await pool.query(
    "UPDATE beneficiaries SET status = 'removed' WHERE wallet_id = ? AND status IN ('active', 'pending')",
    [walletId]
  );
  await pool.query(
    "UPDATE recovery_proposals SET status = 'cancelled' WHERE wallet_id = ? AND status IN ('active', 'threshold_met')",
    [walletId]
  );
  await pool.query(
    "UPDATE inheritance_proposals SET status = 'rejected' WHERE wallet_id = ? AND status IN ('pending', 'approved')",
    [walletId]
  );
}

async function buildInheritanceUserOp(accountAddress, callData, body = {}) {
  const nonce = await blockchain.getNonce(accountAddress, body.nonceKey || 0);
  const userOp = await userOpBuilder.buildUserOperation({
    sender: accountAddress,
    nonce,
    callData,
    signature: body.signature || '0x',
    paymasterAndData: body.paymasterAndData,
  });
  const userOpHash = await userOpBuilder.getUserOpHash(userOp);
  return { userOp, userOpHash };
}

// GET /api/inheritance/proposals - 获取继承提案列表
router.get('/proposals', authenticate, authorize(ROLES.OWNER, ROLES.BENEFICIARY), async (req, res) => {
  try {
    let query, params;

    if (req.user.role === ROLES.OWNER) {
      query = `SELECT ip.*, w.name as wallet_name, u.username as beneficiary_name
               FROM inheritance_proposals ip
               LEFT JOIN wallets w ON ip.wallet_id = w.id
               LEFT JOIN users u ON ip.beneficiary_id = u.id
               WHERE w.user_id = ?
               ORDER BY ip.created_at DESC`;
      params = [req.user.id];
    } else {
      // Beneficiary 看自己发起的提案
      query = `SELECT ip.*, w.name as wallet_name, w.account_address
               FROM inheritance_proposals ip
               LEFT JOIN wallets w ON ip.wallet_id = w.id
               WHERE ip.beneficiary_id = ?
               ORDER BY ip.created_at DESC`;
      params = [req.user.id];
    }

    const [proposals] = await pool.query(query, params);
    res.json({ code: 200, data: proposals });
  } catch (error) {
    console.error('Get inheritance proposals error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/inheritance/propose - 发起继承提案 (Beneficiary only)
router.post('/propose', authenticate, authorize(ROLES.BENEFICIARY), [
  body('wallet_id').isInt().withMessage('钱包ID无效')
], async (req, res) => {
  try {
    const { wallet_id, proposal_id } = req.body;

    // 验证是否为该钱包的受益人
    const [beneficiaryCheck] = await pool.query(
      `SELECT b.*, w.pending_period, w.account_address FROM beneficiaries b
       LEFT JOIN wallets w ON b.wallet_id = w.id
       WHERE b.wallet_id = ? AND b.beneficiary_user_id = ? AND b.status = 'active'`,
      [wallet_id, req.user.id]
    );
    if (beneficiaryCheck.length === 0) {
      return res.status(403).json({ code: 403, message: '你不是该钱包的受益人' });
    }

    const [existingProposal] = await pool.query(
      'SELECT * FROM inheritance_proposals WHERE wallet_id = ? AND beneficiary_id = ? AND status IN (?, ?) ORDER BY created_at DESC',
      [wallet_id, req.user.id, 'pending', 'approved']
    );
    const matchedExisting = existingProposal.find(item => !proposal_id || Number(item.id) === Number(proposal_id));
    if (existingProposal.length > 0 && (!proposal_id || !matchedExisting) && !hasUsableSignature(req.body.signature)) {
      return res.status(400).json({ code: 400, message: '已有活跃的继承提案' });
    }

    let proposalId = matchedExisting?.id || null;
    const accountAddress = beneficiaryCheck[0].account_address;
    let pendingPeriod = matchedExisting?.pending_period || beneficiaryCheck[0].pending_period;
    if (!matchedExisting && accountAddress && accountAddress !== '0x' + '0'.repeat(40)) {
      try {
        pendingPeriod = await blockchain.getPendingPeriod(accountAddress);
      } catch { /* 链不可用时退回 DB 配置 */ }
    }
    const deadline = matchedExisting?.deadline || new Date(Date.now() + pendingPeriod * 1000);

    if (!proposalId) {
      const [result] = await pool.query(
        `INSERT INTO inheritance_proposals (wallet_id, beneficiary_id, beneficiary_hash, pending_period, deadline)
         VALUES (?, ?, ?, ?, ?)`,
        [wallet_id, req.user.id, beneficiaryCheck[0].beneficiary_hash, pendingPeriod, deadline]
      );
      proposalId = result.insertId;
    }

    if (matchedExisting?.inheritance_count) {
      return res.status(200).json({
        code: 200,
        message: '链上继承提案已提交，等待期结束后可执行',
        data: {
          proposal_id: proposalId,
          deadline,
          pending_period: pendingPeriod,
          chain: {
            requiresSignature: false,
            onChain: true,
            inheritanceId: matchedExisting.inheritance_count,
            inheritanceCount: matchedExisting.inheritance_count,
          }
        }
      });
    }
    let chain = null;
    if (accountAddress && accountAddress !== '0x' + '0'.repeat(40)) {
      const callData = blockchain.encodeProposeInheritance(accountAddress, beneficiaryCheck[0].beneficiary_hash);
      const { userOp, userOpHash } = await buildInheritanceUserOp(accountAddress, callData, req.body);
      if (!hasUsableSignature(req.body.signature) && await blockchain.isDemoVerifierAccount(accountAddress)) {
        req.body.signature = userOpBuilder.encodeSignature({
          authType: 3,
          identityCommitment: beneficiaryCheck[0].beneficiary_hash,
          proof: '0x',
        });
        userOp.signature = req.body.signature;
      }
      chain = {
        requiresSignature: !hasUsableSignature(req.body.signature),
        circuitKey: 'inheritance',
        beneficiaryCommitment: beneficiaryCheck[0].beneficiary_hash,
        inheritanceId: 0,
        deadline: 0,
        operationMode: 0,
        isRejected: 0,
        callData,
        userOp: userOpBuilder.serializeUserOp(userOp),
        userOpHash,
      };
      if (hasUsableSignature(req.body.signature)) {
        const submission = await bundlerService.submitUserOperation(userOp, { beneficiary: req.body.beneficiary });
        chain.submission = submission;
        if (!submission.submitted || submission.event?.success === false) {
          await pool.query('UPDATE inheritance_proposals SET status = ? WHERE id = ?', ['rejected', proposalId]);
          return res.status(502).json({
            code: 502,
            message: submission.reason || '链上继承提案提交失败',
            data: { proposal_id: proposalId, chain }
          });
        }
        const inheritanceCount = await blockchain.getInheritanceCount(accountAddress);
        await pool.query(
          'UPDATE inheritance_proposals SET propose_tx_hash = ?, inheritance_count = ? WHERE id = ?',
          [submission.txHash, inheritanceCount, proposalId]
        );
        chain.inheritanceCount = inheritanceCount;
      }
    }

    res.status(201).json({
      code: 201,
      message: chain?.requiresSignature ? '继承提案已创建，等待 ZK 签名后提交链上提案' : '继承提案已创建，等待期过后可执行',
      data: { proposal_id: proposalId, deadline, pending_period: pendingPeriod, chain }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/inheritance/execute/:proposalId - 执行继承 (Beneficiary only)
router.post('/execute/:proposalId', authenticate, authorize(ROLES.BENEFICIARY), async (req, res) => {
  try {
    const [proposals] = await pool.query(
      `SELECT ip.*, w.account_address FROM inheritance_proposals ip
       LEFT JOIN wallets w ON ip.wallet_id = w.id
       WHERE ip.id = ? AND ip.beneficiary_id = ? AND ip.status IN ('pending', 'approved')`,
      [req.params.proposalId, req.user.id]
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在或状态无效' });
    }

    const proposal = proposals[0];

    if (new Date() < new Date(proposal.deadline)) {
      const remaining = Math.ceil((new Date(proposal.deadline) - new Date()) / 1000 / 3600);
      return res.status(400).json({
        code: 400,
        message: `等待期未结束，剩余约 ${remaining} 小时`
      });
    }

    if (!proposal.account_address || proposal.account_address === '0x' + '0'.repeat(40)) {
      return res.status(400).json({ code: 400, message: '智能账户未部署，无法执行链上继承' });
    }

    const inheritanceCount = proposal.inheritance_count || req.body.inheritance_count;
    if (!inheritanceCount) {
      return res.status(400).json({ code: 400, message: '缺少链上 inheritance_count，请先提交链上继承提案' });
    }

    const callData = blockchain.encodeExecuteInheritance(proposal.account_address, proposal.beneficiary_hash, inheritanceCount);
    const { userOp, userOpHash } = await buildInheritanceUserOp(proposal.account_address, callData, req.body);
    if (!hasUsableSignature(req.body.signature) && await blockchain.isDemoVerifierAccount(proposal.account_address)) {
      req.body.signature = userOpBuilder.encodeSignature({
        authType: 3,
        identityCommitment: proposal.beneficiary_hash,
        proof: '0x',
      });
      userOp.signature = req.body.signature;
    }
    if (!hasUsableSignature(req.body.signature)) {
      const onChainInheritance = await blockchain.getInheritance(proposal.account_address, inheritanceCount);
      const chainDeadline = Number(onChainInheritance.deadline ?? onChainInheritance[2]);
      return res.status(202).json({
        code: 202,
        message: '继承执行 UserOperation 已构建，等待 ZK 签名后提交',
        data: {
          proposal_id: proposal.id,
          requiresSignature: true,
          circuitKey: 'inheritance',
          beneficiaryCommitment: proposal.beneficiary_hash,
          inheritanceId: inheritanceCount,
          deadline: chainDeadline,
          operationMode: 1,
          isRejected: 0,
          callData,
          userOp: userOpBuilder.serializeUserOp(userOp),
          userOpHash,
        }
      });
    }

    const submission = await bundlerService.submitUserOperation(userOp, { beneficiary: req.body.beneficiary });
    if (!submission.submitted || submission.event?.success === false) {
      return res.status(502).json({
        code: 502,
        message: submission.reason || '链上继承执行失败',
        data: { proposal_id: proposal.id, userOpHash, submission }
      });
    }

    // 继承完成后，钱包归属和用户角色真正转给受益人（链上 changeOwner 已转移所有权）
    await pool.query(
      'UPDATE wallets SET user_id = ?, owner_hash = ? WHERE id = ?',
      [proposal.beneficiary_id, proposal.beneficiary_hash, proposal.wallet_id]
    );
    await pool.query(
      "UPDATE users SET role = 'owner' WHERE id = ?",
      [proposal.beneficiary_id]
    );
    await pool.query(
      'UPDATE inheritance_proposals SET status = ?, executed_at = NOW(), execute_tx_hash = ? WHERE id = ?',
      ['executed', submission.txHash, proposal.id]
    );
    await clearWalletAuthorities(proposal.wallet_id);

    res.json({
      code: 200,
      message: '继承执行成功，所有权已转移',
      data: { txHash: submission.txHash, userOpHash, submission, newOwnerUserId: proposal.beneficiary_id }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/inheritance/approve/:proposalId - 确认继承 (Owner only)
router.post('/approve/:proposalId', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [proposals] = await pool.query(
      `SELECT ip.* FROM inheritance_proposals ip
       LEFT JOIN wallets w ON ip.wallet_id = w.id
       WHERE ip.id = ? AND w.user_id = ? AND ip.status = 'pending'`,
      [req.params.proposalId, req.user.id]
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在' });
    }

    await pool.query(
      'UPDATE inheritance_proposals SET status = ?, approved_at = NOW() WHERE id = ?',
      ['approved', req.params.proposalId]
    );

    res.json({ code: 200, message: '继承提案已标记为确认（链上仍需等待期结束后执行）' });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/inheritance/reject/:proposalId - 拒绝继承 (Owner only)
router.post('/reject/:proposalId', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const [proposals] = await pool.query(
      `SELECT ip.*, w.account_address, w.owner_hash
       FROM inheritance_proposals ip
       LEFT JOIN wallets w ON ip.wallet_id = w.id
       WHERE ip.id = ? AND w.user_id = ? AND ip.status = 'pending'`,
      [req.params.proposalId, req.user.id]
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在或状态已变化' });
    }

    const proposal = proposals[0];
    if (!proposal.account_address || proposal.account_address === '0x' + '0'.repeat(40)) {
      return res.status(400).json({ code: 400, message: '智能账户未部署，无法链上拒绝' });
    }
    if (!proposal.inheritance_count) {
      return res.status(400).json({ code: 400, message: '链上继承提案尚未提交，无法链上拒绝' });
    }

    let ownerHash = proposal.owner_hash;
    try {
      ownerHash = await blockchain.getAccountOwner(proposal.account_address);
    } catch { /* 链不可用时退回 DB */ }

    const callData = blockchain.encodeRejectInheritance(proposal.account_address, proposal.inheritance_count);
    const nonce = await blockchain.getNonce(proposal.account_address, req.body.nonceKey || 0);
    const builtUserOp = await userOpBuilder.buildUserOperation({
      sender: proposal.account_address,
      nonce,
      callData,
      signature: req.body.signature || '0x',
      paymasterAndData: req.body.paymasterAndData,
    });

    let finalUserOp = builtUserOp;
    if (req.body.userOp) {
      const provided = userOpBuilder.normalizeUserOp({
        ...req.body.userOp,
        signature: req.body.signature || req.body.userOp.signature || '0x',
      });
      if (
        provided.sender.toLowerCase() !== builtUserOp.sender.toLowerCase() ||
        provided.callData.toLowerCase() !== callData.toLowerCase()
      ) {
        return res.status(400).json({ code: 400, message: 'UserOperation 与当前继承提案不匹配，请重新生成' });
      }
      finalUserOp = provided;
    }
    const userOpHash = await userOpBuilder.getUserOpHash(finalUserOp);

    let signature = req.body.signature;
    const demoAccount = await blockchain.isDemoVerifierAccount(proposal.account_address);
    if (!hasUsableSignature(signature) && demoAccount) {
      signature = userOpBuilder.encodeSignature({
        authType: 1,
        identityCommitment: ownerHash,
        proof: '0x',
      });
    }

    if (!hasUsableSignature(signature)) {
      return res.status(202).json({
        code: 202,
        message: '拒绝继承的 UserOperation 已构建，等待 Owner ZK 签名后提交',
        data: {
          proposal_id: proposal.id,
          requiresSignature: true,
          circuitKey: 'ownership',
          identityCommitment: ownerHash,
          inheritanceId: proposal.inheritance_count,
          callData,
          userOp: userOpBuilder.serializeUserOp(finalUserOp),
          userOpHash,
        }
      });
    }

    finalUserOp.signature = signature;
    const submission = await bundlerService.submitUserOperation(finalUserOp, { beneficiary: req.body.beneficiary });
    if (!submission.submitted || submission.event?.success === false) {
      return res.status(502).json({
        code: 502,
        message: submission.reason || '链上拒绝继承失败',
        data: { proposal_id: proposal.id, userOpHash, submission }
      });
    }

    await pool.query(
      'UPDATE inheritance_proposals SET status = ? WHERE id = ?',
      ['rejected', proposal.id]
    );

    res.json({
      code: 200,
      message: '继承提案已在链上拒绝',
      data: { txHash: submission.txHash, userOpHash, submission }
    });
  } catch (error) {
    console.error('Reject inheritance error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/inheritance/beneficiary-wallets - 受益人查看自己关联的钱包
router.get('/beneficiary-wallets', authenticate, authorize(ROLES.BENEFICIARY), async (req, res) => {
  try {
    const [wallets] = await pool.query(
      `SELECT b.*, w.name as wallet_name, w.account_address, w.pending_period, u.username as owner_name
       FROM beneficiaries b
       LEFT JOIN wallets w ON b.wallet_id = w.id
       LEFT JOIN users u ON w.user_id = u.id
       WHERE b.beneficiary_user_id = ? AND b.status = 'active'`,
      [req.user.id]
    );
    res.json({ code: 200, data: wallets });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
