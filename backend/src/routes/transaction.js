const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');
const blockchain = require('../services/blockchain');
const bundlerService = require('../bundler/bundlerService');
const userOpBuilder = require('../aa/userOpBuilder');
const { ethers } = require('ethers');

function parseStoredUserOp(value) {
  if (!value) return null;
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

// GET /api/transactions - 获取交易列表
router.get('/', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 20, status, type } = req.query;
    const offset = (page - 1) * limit;
    let query, countQuery, params;

    if (req.user.role === ROLES.OWNER) {
      // Owner 看自己所有钱包的交易
      query = `SELECT t.*, w.name as wallet_name FROM transactions t
               LEFT JOIN wallets w ON t.wallet_id = w.id
               WHERE t.user_id = ?`;
      countQuery = 'SELECT COUNT(*) as total FROM transactions WHERE user_id = ?';
      params = [req.user.id];
    } else {
      // Guardian/Beneficiary 只看与自己相关的交易
      query = `SELECT t.*, w.name as wallet_name FROM transactions t
               LEFT JOIN wallets w ON t.wallet_id = w.id
               WHERE t.user_id = ? AND t.tx_type IN ('recovery', 'inheritance')`;
      countQuery = `SELECT COUNT(*) as total FROM transactions WHERE user_id = ? AND tx_type IN ('recovery', 'inheritance')`;
      params = [req.user.id];
    }

    if (status) { query += ' AND t.status = ?'; countQuery += ' AND status = ?'; params.push(status); }
    if (type) { query += ' AND t.tx_type = ?'; countQuery += ' AND tx_type = ?'; params.push(type); }

    query += ' ORDER BY t.created_at DESC LIMIT ? OFFSET ?';

    const [rows] = await pool.query(query, [...params, parseInt(limit), offset]);
    const [countResult] = await pool.query(countQuery, params.slice(0, status || type ? params.length - (status && type ? 0 : 0) : 1));

    res.json({
      code: 200,
      data: {
        list: rows,
        pagination: { page: parseInt(page), limit: parseInt(limit), total: countResult[0].total }
      }
    });
  } catch (error) {
    console.error('Get transactions error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/transactions/send - 发送交易 (Owner only)
router.post('/send', authenticate, authorize(ROLES.OWNER), [
  body('wallet_id').isInt().withMessage('钱包ID无效'),
  body('to_address').matches(/^0x[a-fA-F0-9]{40}$/).withMessage('目标地址格式无效'),
  body('value').notEmpty().withMessage('金额不能为空')
], async (req, res) => {
  try {
    const { wallet_id, to_address, value, sign_method, gas_level, signature, paymasterAndData, transaction_id } = req.body;

    // 验证钱包所有权
    const [wallets] = await pool.query(
      'SELECT * FROM wallets WHERE id = ? AND user_id = ?',
      [wallet_id, req.user.id]
    );
    if (wallets.length === 0) {
      return res.status(404).json({ code: 404, message: '钱包不存在' });
    }

    const wallet = wallets[0];

    let transactionId = Number(transaction_id) || null;
    let storedUserOp = null;
    if (transactionId) {
      const [existing] = await pool.query(
        'SELECT id, userop_json, to_address, value_wei FROM transactions WHERE id = ? AND wallet_id = ? AND user_id = ? AND status = ?',
        [transactionId, wallet_id, req.user.id, 'pending']
      );
      if (existing.length === 0) {
        return res.status(404).json({ code: 404, message: '待签名交易记录不存在或状态已变化' });
      }
      const storedTransaction = existing[0];
      storedUserOp = parseStoredUserOp(storedTransaction.userop_json);

      // 重试必须针对同一笔交易内容，避免用户改了收款地址/金额却发出旧 UserOp
      let requestValueWei;
      try {
        requestValueWei = ethers.parseEther(String(value));
      } catch {
        return res.status(400).json({ code: 400, message: '金额格式无效' });
      }
      let storedValueWei = null;
      try {
        storedValueWei = BigInt(storedTransaction.value_wei);
      } catch {
        storedValueWei = null;
      }
      if (
        storedTransaction.to_address.toLowerCase() !== String(to_address).toLowerCase() ||
        storedValueWei === null ||
        storedValueWei !== requestValueWei
      ) {
        return res.status(400).json({
          code: 400,
          message: '交易内容（收款地址/金额）已变化，请重新发起新的交易',
        });
      }
      if (paymasterAndData && storedUserOp.paymasterAndData && paymasterAndData !== storedUserOp.paymasterAndData) {
        return res.status(400).json({
          code: 400,
          message: 'Paymaster 数据已变化，请重新发起新的交易',
        });
      }
    } else {
      const valueWei = ethers.parseEther(String(value));
      const [result] = await pool.query(
        `INSERT INTO transactions (wallet_id, user_id, tx_type, from_address, to_address, value_wei, status)
         VALUES (?, ?, 'transfer', ?, ?, ?, 'pending')`,
        [wallet_id, req.user.id, wallet.account_address, to_address, valueWei.toString()]
      );
      transactionId = result.insertId;
    }

    // 记录安全日志
    await pool.query(
      `INSERT INTO security_logs (user_id, action, details) VALUES (?, ?, ?)`,
      [req.user.id, 'send_transaction', JSON.stringify({ wallet_id, to_address, value, sign_method, transaction_id: transactionId })]
    );

    let callData;
    let userOp;
    if (storedUserOp) {
      callData = storedUserOp.callData;
      userOp = userOpBuilder.normalizeUserOp({
        ...storedUserOp,
        paymasterAndData: paymasterAndData || storedUserOp.paymasterAndData,
        signature: signature || storedUserOp.signature || '0x',
      });
    } else {
      const valueWei = ethers.parseEther(String(value));
      callData = blockchain.encodeTransfer(to_address, valueWei);
      const nonce = await blockchain.getNonce(wallet.account_address);
      userOp = await userOpBuilder.buildUserOperation({
        sender: wallet.account_address,
        nonce,
        callData,
        paymasterAndData,
        signature: signature || '0x',
      });
    }
    let finalSignature = signature;
    if ((!finalSignature || finalSignature === '0x') && await blockchain.isDemoVerifierAccount(wallet.account_address)) {
      finalSignature = userOpBuilder.encodeSignature({
        authType: 1,
        identityCommitment: wallet.owner_hash,
        proof: '0x',
      });
      userOp.signature = finalSignature;
    }
    const userOpHash = await userOpBuilder.getUserOpHash(userOp);

    await pool.query(
      'UPDATE transactions SET userop_json = ? WHERE id = ?',
      [JSON.stringify(userOpBuilder.serializeUserOp(userOp)), transactionId]
    );

    let submission = null;
    if (finalSignature && finalSignature !== '0x') {
      submission = await bundlerService.submitUserOperation(userOp);
      if (!submission.submitted || submission.event?.success === false) {
        await pool.query(
          'UPDATE transactions SET status = ? WHERE id = ?',
          ['failed', transactionId]
        );
        return res.status(502).json({
          code: 502,
          message: submission.reason || 'Bundler 提交失败',
          data: {
            transaction_id: transactionId,
            status: 'failed',
            userOpHash,
            submission,
          },
        });
      }
      await pool.query(
        'UPDATE transactions SET status = ?, tx_hash = ?, block_number = ?, confirmed_at = NOW() WHERE id = ?',
        ['submitted', submission.txHash, submission.blockNumber || null, transactionId]
      );
      const io = req.app.get('io');
      if (io) io.to(`user_${req.user.id}`).emit('tx_submitted', { id: transactionId, txHash: submission.txHash, userOpHash });
    }

    const statusCode = submission ? 201 : 202;
    res.status(statusCode).json({
      code: statusCode,
      message: submission ? '交易已提交到 ERC-4337 EntryPoint，等待链上确认' : 'UserOperation 已构建，等待客户端提供 ZK 签名后提交',
      data: {
        transaction_id: transactionId,
        status: submission ? 'submitted' : 'pending',
        tx_hash: submission?.txHash || null,
        userOpHash,
        requiresSignature: !submission,
        circuitKey: 'ownership',
        identityCommitment: wallet.owner_hash,
        submission,
        callData,
        userOp: userOpBuilder.serializeUserOp(userOp),
        gasLevel: gas_level || 'standard',
      }
    });
  } catch (error) {
    console.error('Send transaction error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/transactions/:id - 获取交易详情
router.get('/:id', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT t.*, w.name as wallet_name FROM transactions t
       LEFT JOIN wallets w ON t.wallet_id = w.id
       WHERE t.id = ? AND t.user_id = ?`,
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ code: 404, message: '交易不存在' });
    }
    res.json({ code: 200, data: rows[0] });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
