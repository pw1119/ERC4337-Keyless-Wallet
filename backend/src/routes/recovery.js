const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');
const blockchain = require('../services/blockchain');
const bundlerService = require('../bundler/bundlerService');
const userOpBuilder = require('../aa/userOpBuilder');

function emitToUser(req, userId, event, payload) {
  const io = req.app.get('io');
  if (io && userId) {
    io.to(`user_${userId}`).emit(event, payload);
  }
}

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

async function buildRecoveryApprovalUserOp(proposal, guardianHash, body = {}) {
  const callData = blockchain.encodeApproveRecovery(proposal.account_address, proposal.new_owner_hash, guardianHash);
  const nonce = await blockchain.getNonce(proposal.account_address, body.nonceKey || 0);
  const userOp = await userOpBuilder.buildUserOperation({
    sender: proposal.account_address,
    nonce,
    callData,
    signature: body.signature || '0x',
    paymasterAndData: body.paymasterAndData,
  });
  const userOpHash = await userOpBuilder.getUserOpHash(userOp);
  return { callData, userOp, userOpHash };
}

async function buildRecoveryExecutionUserOp(proposal, body = {}) {
  const callData = blockchain.encodeExecuteRecovery(proposal.account_address, proposal.new_owner_hash);
  const nonce = await blockchain.getNonce(proposal.account_address, body.nonceKey || 0);
  const userOp = await userOpBuilder.buildUserOperation({
    sender: proposal.account_address,
    nonce,
    callData,
    signature: body.signature || '0x',
    paymasterAndData: body.paymasterAndData,
  });
  const userOpHash = await userOpBuilder.getUserOpHash(userOp);
  return { callData, userOp, userOpHash };
}

async function buildRecoveryProposeUserOp(proposal, accountAddress, { signature, paymasterAndData, nonceKey } = {}) {
  const deadlineUnix = Math.floor(new Date(proposal.deadline).getTime() / 1000);
  const callData = blockchain.encodeProposeRecovery(accountAddress, proposal.new_owner_hash, deadlineUnix);
  const nonce = await blockchain.getNonce(accountAddress, nonceKey || 0);
  const userOp = await userOpBuilder.buildUserOperation({
    sender: accountAddress,
    nonce,
    callData,
    signature: signature || '0x',
    paymasterAndData,
  });
  const userOpHash = await userOpBuilder.getUserOpHash(userOp);
  return { callData, userOp, userOpHash, deadlineUnix };
}

// GET /api/recovery/proposals - 获取恢复提案
router.get('/proposals', authenticate, authorize(ROLES.OWNER, ROLES.GUARDIAN), async (req, res) => {
  try {
    let query, params;

    if (req.user.role === ROLES.OWNER) {
      // Owner 看自己钱包的所有提案
      query = `SELECT rp.*, w.name as wallet_name, u.username as proposer_name
               FROM recovery_proposals rp
               LEFT JOIN wallets w ON rp.wallet_id = w.id
               LEFT JOIN users u ON rp.proposer_id = u.id
               WHERE w.user_id = ?
               ORDER BY rp.created_at DESC`;
      params = [req.user.id];
    } else {
      // Guardian 看与自己关联的钱包的提案
      query = `SELECT rp.*, w.name as wallet_name, u.username as proposer_name
               FROM recovery_proposals rp
               LEFT JOIN wallets w ON rp.wallet_id = w.id
               LEFT JOIN guardians g ON g.wallet_id = w.id
               LEFT JOIN users u ON rp.proposer_id = u.id
               WHERE g.guardian_user_id = ? AND rp.status IN ('active', 'threshold_met')
               ORDER BY rp.created_at DESC`;
      params = [req.user.id];
    }

    const [proposals] = await pool.query(query, params);

    // 获取每个提案的投票情况
    for (let proposal of proposals) {
      const [votes] = await pool.query(
        `SELECT rv.*, u.username FROM recovery_votes rv
         LEFT JOIN users u ON rv.guardian_id = u.id
         WHERE rv.proposal_id = ?`,
        [proposal.id]
      );
      proposal.votes = votes;
    }

    res.json({ code: 200, data: proposals });
  } catch (error) {
    console.error('Get recovery proposals error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/recovery/propose - 发起恢复提案 (Owner / Guardian)
router.post('/propose', authenticate, authorize(ROLES.OWNER, ROLES.GUARDIAN), [
  body('wallet_id').isInt().withMessage('钱包ID无效')
], async (req, res) => {
  try {
    const { wallet_id, new_owner_hash, deadline_hours = 72, proposal_id } = req.body;

    // 1. 校验钱包归属 / 守护者关系
    const [wallets] = req.user.role === ROLES.OWNER
      ? await pool.query('SELECT * FROM wallets WHERE id = ? AND user_id = ?', [wallet_id, req.user.id])
      : await pool.query(
        `SELECT w.* FROM wallets w
         LEFT JOIN guardians g ON g.wallet_id = w.id
         WHERE w.id = ? AND g.guardian_user_id = ? AND g.status = 'active'`,
        [wallet_id, req.user.id]
      );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在或你不是该钱包守护者' });
    }
    const wallet = wallets[0];

    // 2. 守护者取自己的 on-chain guardian hash（用于 authType=2 的 ZK 公共输入）
    let guardianHash = null;
    if (req.user.role === ROLES.GUARDIAN) {
      const [guardianCheck] = await pool.query(
        'SELECT guardian_hash FROM guardians WHERE wallet_id = ? AND guardian_user_id = ? AND status = ?',
        [wallet_id, req.user.id, 'active']
      );
      if (guardianCheck.length === 0) {
        return res.status(403).json({ code: 403, message: '你不是该钱包守护者' });
      }
      guardianHash = guardianCheck[0].guardian_hash;
    }

    // 3. 重试（已拿到 ZK 签名）时复用已有提案，避免重复插入
    let proposal;
    if (proposal_id) {
      const [rows] = await pool.query(
        'SELECT * FROM recovery_proposals WHERE id = ? AND wallet_id = ?',
        [proposal_id, wallet_id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ code: 404, message: '恢复提案不存在' });
      }
      proposal = rows[0];
      if (!['active', 'threshold_met'].includes(proposal.status)) {
        return res.status(400).json({ code: 400, message: '该提案已结束，不能重复提交' });
      }
    } else {
      if (!new_owner_hash) {
        return res.status(400).json({ code: 400, message: '新 Owner Hash 不能为空' });
      }
      const deadline = new Date(Date.now() + Number(deadline_hours) * 3600 * 1000);
      const [result] = await pool.query(
        `INSERT INTO recovery_proposals (wallet_id, proposer_id, new_owner_hash, threshold_required, deadline)
         VALUES (?, ?, ?, ?, ?)`,
        [wallet_id, req.user.id, new_owner_hash, wallet.recovery_threshold, deadline]
      );
      proposal = {
        id: result.insertId,
        wallet_id,
        new_owner_hash,
        deadline,
        threshold_required: wallet.recovery_threshold,
      };
    }

    const accountAddress = wallet.account_address;
    const accountDeployed = accountAddress && accountAddress !== '0x' + '0'.repeat(40);

    if (!accountDeployed) {
      return res.status(201).json({
        code: 201,
        message: '恢复提案已创建（智能账户未部署，未提交链上）',
        data: { proposal_id: proposal.id, deadline: proposal.deadline, onChain: false }
      });
    }

    // 4. 构造链上 proposeRecovery 的 UserOperation
    const authType = req.user.role === ROLES.GUARDIAN ? 2 : 1;
    const signerCommitment = authType === 2 ? guardianHash : wallet.owner_hash;

    const { callData, userOp, deadlineUnix } = await buildRecoveryProposeUserOp(
      proposal,
      accountAddress,
      req.body
    );

    // 客户端回传第一次构建的 userOp 时校验 sender/callData，防止被替换成别的目标
    let finalUserOp = userOp;
    if (req.body.userOp) {
      const provided = userOpBuilder.normalizeUserOp({
        ...req.body.userOp,
        signature: req.body.signature || req.body.userOp.signature || '0x',
      });
      if (
        provided.sender.toLowerCase() !== userOp.sender.toLowerCase() ||
        provided.callData.toLowerCase() !== callData.toLowerCase()
      ) {
        return res.status(400).json({ code: 400, message: 'UserOperation 与当前恢复提案不匹配，请重新生成' });
      }
      finalUserOp = provided;
    }
    const userOpHash = await userOpBuilder.getUserOpHash(finalUserOp);

    let signature = req.body.signature;
    const demoAccount = await blockchain.isDemoVerifierAccount(accountAddress);
    if (!hasUsableSignature(signature) && demoAccount) {
      // 仅演示账户：用占位 proof 构造签名，让 DemoVerifier 闭环一键可跑。
      // 真实 verifier 账户绝不走此分支，必须由客户端提供 ZK 签名。
      signature = userOpBuilder.encodeSignature({
        authType,
        identityCommitment: signerCommitment,
        proof: '0x',
      });
    }

    if (!hasUsableSignature(signature)) {
      return res.status(202).json({
        code: 202,
        message: '恢复提案 UserOperation 已构建，等待 ZK 签名后提交',
        data: {
          proposal_id: proposal.id,
          requiresSignature: true,
          circuitKey: authType === 2 ? 'recovery' : 'ownership',
          guardianCommitment: authType === 2 ? signerCommitment : undefined,
          identityCommitment: authType === 1 ? signerCommitment : undefined,
          newOwnerHash: proposal.new_owner_hash,
          deadline: proposal.deadline,
          deadlineUnix,
          callData,
          userOp: userOpBuilder.serializeUserOp(finalUserOp),
          userOpHash,
        }
      });
    }

    // 5. 提交链上
    finalUserOp.signature = signature;
    const submission = await bundlerService.submitUserOperation(finalUserOp, { beneficiary: req.body.beneficiary });
    if (!submission.submitted || submission.event?.success === false) {
      await pool.query('UPDATE recovery_proposals SET status = ? WHERE id = ?', ['cancelled', proposal.id]);
      return res.status(502).json({
        code: 502,
        message: submission.reason || '链上恢复提案提交失败',
        data: { proposal_id: proposal.id, userOpHash, submission }
      });
    }

    await pool.query(
      'UPDATE recovery_proposals SET deadline = ?, tx_hash = ? WHERE id = ?',
      [new Date(deadlineUnix * 1000), submission.txHash, proposal.id]
    );

    if (!proposal_id) {
      const [guardians] = await pool.query(
        'SELECT guardian_user_id FROM guardians WHERE wallet_id = ? AND guardian_user_id IS NOT NULL AND status = ?',
        [wallet_id, 'active']
      );
      guardians.forEach(item => emitToUser(req, item.guardian_user_id, 'recovery_proposed', {
        proposalId: proposal.id,
        walletId: wallet_id,
        walletName: wallet.name,
        newOwnerHash: proposal.new_owner_hash,
        deadline: proposal.deadline,
      }));
    }

    res.status(201).json({
      code: 201,
      message: '恢复提案已上链，等待守护者批准',
      data: {
        proposal_id: proposal.id,
        deadline: proposal.deadline,
        deadlineUnix,
        onChain: true,
        txHash: submission.txHash,
        userOpHash,
        submission,
      }
    });
  } catch (error) {
    console.error('Propose recovery error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/recovery/approve/:proposalId - 守护者批准恢复 (Guardian only)
router.post('/approve/:proposalId', authenticate, authorize(ROLES.GUARDIAN), async (req, res) => {
  try {
    const proposalId = req.params.proposalId;

    // 验证提案存在且活跃
    const [proposals] = await pool.query(
      `SELECT rp.*, w.user_id as owner_user_id, w.name as wallet_name, w.account_address
       FROM recovery_proposals rp
       LEFT JOIN wallets w ON rp.wallet_id = w.id
       WHERE rp.id = ? AND rp.status = ?`,
      [proposalId, 'active']
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在或已结束' });
    }

    const proposal = proposals[0];

    // 验证未过期
    if (new Date() > new Date(proposal.deadline)) {
      await pool.query('UPDATE recovery_proposals SET status = ? WHERE id = ?', ['expired', proposalId]);
      return res.status(400).json({ code: 400, message: '提案已过期' });
    }

    // 验证是否为该钱包的守护者
    const [guardianCheck] = await pool.query(
      'SELECT * FROM guardians WHERE wallet_id = ? AND guardian_user_id = ? AND status = ?',
      [proposal.wallet_id, req.user.id, 'active']
    );
    if (guardianCheck.length === 0) {
      return res.status(403).json({ code: 403, message: '你不是该钱包的守护者' });
    }

    // 检查是否已投票
    const [existingVote] = await pool.query(
      'SELECT id FROM recovery_votes WHERE proposal_id = ? AND guardian_id = ?',
      [proposalId, req.user.id]
    );
    if (existingVote.length > 0) {
      return res.status(400).json({ code: 400, message: '已经投过票了' });
    }

    if (!proposal.account_address || proposal.account_address === '0x' + '0'.repeat(40)) {
      return res.status(400).json({ code: 400, message: '智能账户未部署，无法提交链上恢复批准' });
    }

    const bodyPayload = req.body || {};
    const guardianHash = guardianCheck[0].guardian_hash;
    const { callData, userOp, userOpHash } = await buildRecoveryApprovalUserOp(proposal, guardianHash, bodyPayload);
    if (!hasUsableSignature(bodyPayload.signature) && await blockchain.isDemoVerifierAccount(proposal.account_address)) {
      bodyPayload.signature = userOpBuilder.encodeSignature({
        authType: 2,
        identityCommitment: guardianHash,
        proof: '0x',
      });
      userOp.signature = bodyPayload.signature;
    }
    if (!hasUsableSignature(bodyPayload.signature)) {
      return res.status(202).json({
        code: 202,
        message: '恢复批准 UserOperation 已构建，等待 ZK 签名后提交',
        data: {
          proposal_id: proposal.id,
          requiresSignature: true,
          circuitKey: 'recovery',
          guardianCommitment: guardianHash,
          newOwnerHash: proposal.new_owner_hash,
          callData,
          userOp: userOpBuilder.serializeUserOp(userOp),
          userOpHash,
        }
      });
    }

    const submission = await bundlerService.submitUserOperation(userOp, { beneficiary: bodyPayload.beneficiary });
    if (!submission.submitted || submission.event?.success === false) {
      return res.status(502).json({
        code: 502,
        message: submission.reason || '链上恢复批准失败',
        data: { proposal_id: proposal.id, userOpHash, submission }
      });
    }

    await pool.query(
      'INSERT INTO recovery_votes (proposal_id, guardian_id, guardian_hash) VALUES (?, ?, ?)',
      [proposalId, req.user.id, guardianHash]
    );

    // 更新批准数
    const newCount = proposal.approval_count + 1;
    if (newCount >= proposal.threshold_required) {
      let timelockPeriod = 86400;
      if (proposal.account_address && proposal.account_address !== '0x' + '0'.repeat(40)) {
        try {
          timelockPeriod = await blockchain.getRecoveryTimelockPeriod(proposal.account_address);
        } catch {
          timelockPeriod = 86400;
        }
      }
      const executionTime = new Date(Date.now() + timelockPeriod * 1000);
      await pool.query(
        'UPDATE recovery_proposals SET approval_count = ?, status = ?, execution_time = ? WHERE id = ?',
        [newCount, 'threshold_met', executionTime, proposalId]
      );
      emitToUser(req, proposal.owner_user_id, 'recovery_threshold_met', {
        proposalId,
        walletId: proposal.wallet_id,
        walletName: proposal.wallet_name,
        newOwnerHash: proposal.new_owner_hash,
        executionTime,
      });
    } else {
      await pool.query(
        'UPDATE recovery_proposals SET approval_count = ? WHERE id = ?',
        [newCount, proposalId]
      );
    }

    emitToUser(req, proposal.owner_user_id, 'recovery_approved', {
      proposalId,
      walletId: proposal.wallet_id,
      walletName: proposal.wallet_name,
      approvalCount: newCount,
      threshold: proposal.threshold_required,
      approvedBy: req.user.username,
    });

    res.json({
      code: 200,
      message: newCount >= proposal.threshold_required ? '已达到恢复阈值，等待 Timelock 到期后执行恢复' : `投票成功 (${newCount}/${proposal.threshold_required})`,
      data: { approval_count: newCount, threshold: proposal.threshold_required, txHash: submission.txHash, userOpHash, submission }
    });
  } catch (error) {
    console.error('Approve recovery error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

router.post('/execute/:proposalId', authenticate, authorize(ROLES.OWNER, ROLES.GUARDIAN), async (req, res) => {
  try {
    const [proposals] = await pool.query(
      `SELECT rp.*, w.user_id as owner_user_id, w.name as wallet_name, w.account_address, w.owner_hash
       FROM recovery_proposals rp
       LEFT JOIN wallets w ON rp.wallet_id = w.id
       WHERE rp.id = ? AND rp.status = ?`,
      [req.params.proposalId, 'threshold_met']
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在或尚未达到阈值' });
    }

    const proposal = proposals[0];
    if (req.user.role === ROLES.OWNER && proposal.owner_user_id !== req.user.id) {
      return res.status(403).json({ code: 403, message: '你不是该钱包所有者' });
    }
    let signerCommitment = proposal.owner_hash;
    if (req.user.role === ROLES.GUARDIAN) {
      const [guardianCheck] = await pool.query(
        'SELECT id, guardian_hash FROM guardians WHERE wallet_id = ? AND guardian_user_id = ? AND status = ?',
        [proposal.wallet_id, req.user.id, 'active']
      );
      if (guardianCheck.length === 0) {
        return res.status(403).json({ code: 403, message: '你不是该钱包守护者' });
      }
      signerCommitment = guardianCheck[0].guardian_hash;
    }

    if (!proposal.execution_time || new Date() < new Date(proposal.execution_time)) {
      return res.status(400).json({
        code: 400,
        message: 'Timelock 尚未到期',
        data: { execution_time: proposal.execution_time }
      });
    }
    if (!proposal.account_address || proposal.account_address === '0x' + '0'.repeat(40)) {
      return res.status(400).json({ code: 400, message: '智能账户未部署，无法执行链上恢复' });
    }

    const { callData, userOp, userOpHash } = await buildRecoveryExecutionUserOp(proposal, req.body);
    if (!hasUsableSignature(req.body.signature) && await blockchain.isDemoVerifierAccount(proposal.account_address)) {
      req.body.signature = userOpBuilder.encodeSignature({
        authType: req.user.role === ROLES.GUARDIAN ? 2 : 1,
        identityCommitment: signerCommitment,
        proof: '0x',
      });
      userOp.signature = req.body.signature;
    }
    if (!hasUsableSignature(req.body.signature)) {
      return res.status(202).json({
        code: 202,
        message: '恢复执行 UserOperation 已构建，等待 ZK 签名后提交',
        data: {
          proposal_id: proposal.id,
          requiresSignature: true,
          circuitKey: req.user.role === ROLES.GUARDIAN ? 'recovery' : 'ownership',
          identityCommitment: req.user.role === ROLES.GUARDIAN ? undefined : signerCommitment,
          guardianCommitment: req.user.role === ROLES.GUARDIAN ? signerCommitment : undefined,
          newOwnerHash: proposal.new_owner_hash,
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
        message: submission.reason || '链上恢复执行失败',
        data: { proposal_id: proposal.id, userOpHash, submission }
      });
    }

    // 如果 new_owner_hash 对应已注册用户，则钱包归属和角色转给该用户；
    // 否则只更新 owner_hash（演示环境的新 owner 通常是匿名 commitment）。
    const [newOwnerUsers] = await pool.query(
      'SELECT id FROM users WHERE hashed_identity = ? LIMIT 1',
      [proposal.new_owner_hash]
    );
    if (newOwnerUsers.length > 0) {
      await pool.query(
        'UPDATE wallets SET user_id = ?, owner_hash = ? WHERE id = ?',
        [newOwnerUsers[0].id, proposal.new_owner_hash, proposal.wallet_id]
      );
      await pool.query("UPDATE users SET role = 'owner' WHERE id = ?", [newOwnerUsers[0].id]);
    } else {
      await pool.query(
        'UPDATE wallets SET owner_hash = ? WHERE id = ?',
        [proposal.new_owner_hash, proposal.wallet_id]
      );
    }
    await pool.query(
      'UPDATE recovery_proposals SET status = ?, executed_at = NOW(), tx_hash = ? WHERE id = ?',
      ['executed', submission.txHash, proposal.id]
    );
    await clearWalletAuthorities(proposal.wallet_id);
    emitToUser(req, proposal.owner_user_id, 'recovery_executed', {
      proposalId: proposal.id,
      walletId: proposal.wallet_id,
      walletName: proposal.wallet_name,
      newOwnerHash: proposal.new_owner_hash,
      txHash: submission.txHash,
    });

    res.json({
      code: 200,
      message: '恢复执行成功，所有者已更新',
      data: { proposal_id: proposal.id, txHash: submission.txHash, userOpHash, submission }
    });
  } catch (error) {
    console.error('Execute recovery error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/recovery/guardians - 获取守护者列表 (Guardian 查看自己负责的钱包)
router.get('/guardians', authenticate, authorize(ROLES.GUARDIAN), async (req, res) => {
  try {
    const [guardianships] = await pool.query(
      `SELECT g.*, w.name as wallet_name, w.account_address, u.username as owner_name
       FROM guardians g
       LEFT JOIN wallets w ON g.wallet_id = w.id
       LEFT JOIN users u ON w.user_id = u.id
       WHERE g.guardian_user_id = ? AND g.status = 'active'`,
      [req.user.id]
    );
    res.json({ code: 200, data: guardianships });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/recovery/chain-status/:proposalId - 查询链上恢复状态
router.get('/chain-status/:proposalId', authenticate, async (req, res) => {
  try {
    const [proposals] = await pool.query(
      `SELECT rp.*, w.account_address FROM recovery_proposals rp
       LEFT JOIN wallets w ON rp.wallet_id = w.id WHERE rp.id = ?`,
      [req.params.proposalId]
    );
    if (proposals.length === 0) {
      return res.status(404).json({ code: 404, message: '提案不存在' });
    }
    const p = proposals[0];
    if (!p.account_address || p.account_address === '0x' + '0'.repeat(40)) {
      return res.json({ code: 200, data: { onChain: false, message: '智能账户未部署' } });
    }
    const [approvalCount, threshold] = await Promise.all([
      blockchain.getApprovalCount(p.account_address, p.new_owner_hash),
      blockchain.getRecoveryThreshold(p.account_address),
    ]);
    res.json({
      code: 200,
      data: {
        onChain: true,
        approvalCount,
        threshold,
        completed: approvalCount >= threshold,
        accountAddress: p.account_address,
      }
    });
  } catch (error) {
    res.json({ code: 200, data: { onChain: false, error: error.message } });
  }
});

module.exports = router;
