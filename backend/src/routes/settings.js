const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

// GET /api/settings - 获取用户设置 (所有角色)
router.get('/', authenticate, async (req, res) => {
  try {
    const [settings] = await pool.query(
      'SELECT * FROM user_settings WHERE user_id = ?',
      [req.user.id]
    );
    if (settings.length === 0) {
      // 创建默认设置
      await pool.query('INSERT INTO user_settings (user_id) VALUES (?)', [req.user.id]);
      const [newSettings] = await pool.query('SELECT * FROM user_settings WHERE user_id = ?', [req.user.id]);
      return res.json({ code: 200, data: newSettings[0] });
    }
    res.json({ code: 200, data: settings[0] });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// PUT /api/settings - 更新设置 (所有角色)
router.put('/', authenticate, async (req, res) => {
  try {
    const allowedFields = [
      'theme', 'accent_color', 'language', 'notification_enabled',
      'auto_lock_minutes', 'show_background_animation',
      'default_network', 'default_gas_level'
    ];

    const updates = [];
    const values = [];

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(req.body[field]);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ code: 400, message: '无更新内容' });
    }

    values.push(req.user.id);
    await pool.query(
      `UPDATE user_settings SET ${updates.join(', ')} WHERE user_id = ?`,
      values
    );

    res.json({ code: 200, message: '设置已更新' });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
