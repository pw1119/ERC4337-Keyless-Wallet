const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');
const prover = require('../zk/proverService');

// POST /api/auth/register - 注册
router.post('/register', [
  body('username').trim().isLength({ min: 3, max: 50 }).withMessage('用户名需 3-50 字符'),
  body('email').isEmail().withMessage('邮箱格式不正确'),
  body('password').isLength({ min: 6 }).withMessage('密码至少 6 位'),
  body('role').isIn(['owner', 'guardian', 'beneficiary']).withMessage('角色无效')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ code: 400, errors: errors.array() });
    }

    const { username, email, password, role, eth_address } = req.body;

    // 检查重复
    const [existing] = await pool.query(
      'SELECT id FROM users WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing.length > 0) {
      return res.status(409).json({ code: 409, message: '用户名或邮箱已存在' });
    }

    // 加密密码
    const password_hash = await bcrypt.hash(password, 10);

    let hashed_identity = null;
    if (/^0x[a-fA-F0-9]{40}$/.test(eth_address || '')) {
      try {
        const committed = await prover.commitAddresses([eth_address]);
        hashed_identity = committed.commitments[0] || null;
      } catch (error) {
        console.error('Pedersen commitment failed:', error.message);
      }
    }

    // 创建用户
    const [result] = await pool.query(
      'INSERT INTO users (username, email, password_hash, role, eth_address, hashed_identity) VALUES (?, ?, ?, ?, ?, ?)',
      [username, email, password_hash, role, eth_address || null, hashed_identity]
    );

    // 创建默认设置
    await pool.query('INSERT INTO user_settings (user_id) VALUES (?)', [result.insertId]);

    // 生成 token
    const token = jwt.sign(
      { userId: result.insertId, role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    res.status(201).json({
      code: 201,
      message: '注册成功',
      data: { token, user: { id: result.insertId, username, email, role, eth_address, hashed_identity } }
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// POST /api/auth/login - 登录
router.post('/login', [
  body('email').isEmail().withMessage('邮箱格式不正确'),
  body('password').notEmpty().withMessage('密码不能为空')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ code: 400, errors: errors.array() });
    }

    const { email, password } = req.body;

    const [rows] = await pool.query(
      'SELECT * FROM users WHERE email = ? AND is_active = 1',
      [email]
    );
    if (rows.length === 0) {
      return res.status(401).json({ code: 401, message: '邮箱或密码错误' });
    }

    const user = rows[0];
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ code: 401, message: '邮箱或密码错误' });
    }

    // 更新登录时间
    await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);

    // 记录安全日志
    await pool.query(
      'INSERT INTO security_logs (user_id, action, ip_address, user_agent) VALUES (?, ?, ?, ?)',
      [user.id, 'login', req.ip, req.get('user-agent')]
    );

    const token = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    res.json({
      code: 200,
      message: '登录成功',
      data: {
        token,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role,
          eth_address: user.eth_address,
          avatar_url: user.avatar_url
        }
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/auth/me - 获取当前用户信息
router.get('/me', authenticate, async (req, res) => {
  try {
    const [settings] = await pool.query(
      'SELECT * FROM user_settings WHERE user_id = ?',
      [req.user.id]
    );

    res.json({
      code: 200,
      data: {
        user: req.user,
        settings: settings[0] || {}
      }
    });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// PUT /api/auth/password - 修改密码
router.put('/password', authenticate, [
  body('oldPassword').notEmpty(),
  body('newPassword').isLength({ min: 6 })
], async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;

    const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    const isMatch = await bcrypt.compare(oldPassword, rows[0].password_hash);
    if (!isMatch) {
      return res.status(400).json({ code: 400, message: '原密码错误' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);

    await pool.query(
      'INSERT INTO security_logs (user_id, action, ip_address) VALUES (?, ?, ?)',
      [req.user.id, 'password_change', req.ip]
    );

    res.json({ code: 200, message: '密码修改成功' });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
