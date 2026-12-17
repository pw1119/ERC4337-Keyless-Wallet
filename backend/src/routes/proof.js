const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');
const prover = require('../zk/proverService');

// GET /api/proofs - 获取证明记录
router.get('/', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 20, type } = req.query;
    const offset = (page - 1) * limit;

    let query = `SELECT pr.*, w.name as wallet_name FROM proof_records pr
                 LEFT JOIN wallets w ON pr.wallet_id = w.id
                 WHERE pr.user_id = ?`;
    const params = [req.user.id];

    if (type) { query += ' AND pr.proof_type = ?'; params.push(type); }
    query += ' ORDER BY pr.created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    const [rows] = await pool.query(query, params);
    const [countResult] = await pool.query(
      'SELECT COUNT(*) as total FROM proof_records WHERE user_id = ?',
      [req.user.id]
    );

    res.json({
      code: 200,
      data: {
        list: rows,
        pagination: { page: parseInt(page), limit: parseInt(limit), total: countResult[0].total }
      }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/proofs/generate - 生成 ZK 证明 (Owner, Guardian, Beneficiary)
router.post('/generate', authenticate, async (req, res) => {
  try {
    const { wallet_id, proof_type, public_inputs } = req.body;

    // 验证 proof_type 对应角色
    const allowedTypes = {
      [ROLES.OWNER]: ['ownership', 'recovery', 'inheritance', 'transfer'],
      [ROLES.GUARDIAN]: ['recovery'],
      [ROLES.BENEFICIARY]: ['inheritance']
    };

    if (!allowedTypes[req.user.role]?.includes(proof_type)) {
      return res.status(403).json({
        code: 403,
        message: `角色 [${req.user.role}] 不允许生成 [${proof_type}] 类型证明`
      });
    }

    if (process.env.ZK_PROVER_ENABLED !== 'true') {
      return res.status(503).json({
        code: 503,
        message: 'ZK Prover 未启用，未生成任何证明；请配置 nargo/bb 并设置 ZK_PROVER_ENABLED=true',
        data: { proverEnabled: false, circuit: proof_type }
      });
    }

    const circuitKey = proof_type === 'transfer' ? 'ownership' : proof_type;
    const startTime = Date.now();
    let generated;
    try {
      generated = await prover.generateProof({ circuitKey, inputs: public_inputs, encodeSignature: false });
    } catch (error) {
      return res.status(501).json({ code: 501, message: `证明生成失败: ${error.message}` });
    }

    if (!generated.proof || generated.proof === '0x') {
      return res.status(502).json({
        code: 502,
        message: '证明生成未返回 proof 字节，记录未写入 verified',
        data: { circuit: circuitKey, note: generated.note }
      });
    }

    const generationTime = Date.now() - startTime;
    const [result] = await pool.query(
      `INSERT INTO proof_records (user_id, wallet_id, proof_type, public_inputs, proof_data, verification_status, generation_time_ms)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [req.user.id, wallet_id || null, proof_type, JSON.stringify(public_inputs || []), generated.proof, generationTime]
    );

    res.status(201).json({
      code: 201,
      message: '证明已生成，等待链上验证',
      data: {
        proof_id: result.insertId,
        proof_type,
        verification_status: 'pending',
        proof: generated.proof,
        generation_time_ms: generationTime
      }
    });
  } catch (error) {
    console.error('Generate proof error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/proofs/stats - 证明统计
router.get('/stats', authenticate, async (req, res) => {
  try {
    const [total] = await pool.query(
      'SELECT COUNT(*) as count FROM proof_records WHERE user_id = ?',
      [req.user.id]
    );
    const [verified] = await pool.query(
      'SELECT COUNT(*) as count FROM proof_records WHERE user_id = ? AND verification_status = ?',
      [req.user.id, 'verified']
    );
    const [avgTime] = await pool.query(
      'SELECT AVG(generation_time_ms) as avg_ms FROM proof_records WHERE user_id = ?',
      [req.user.id]
    );
    const [byType] = await pool.query(
      'SELECT proof_type, COUNT(*) as count FROM proof_records WHERE user_id = ? GROUP BY proof_type',
      [req.user.id]
    );

    res.json({
      code: 200,
      data: {
        total_proofs: total[0].count,
        verified_count: verified[0].count,
        avg_generation_ms: Math.round(avgTime[0].avg_ms || 0),
        by_type: byType
      }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
