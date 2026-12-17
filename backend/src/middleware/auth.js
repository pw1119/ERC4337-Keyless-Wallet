const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// JWT 认证中间件
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ code: 401, message: '未提供认证令牌' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const [rows] = await pool.query(
      'SELECT id, username, email, role, eth_address, hashed_identity, is_active FROM users WHERE id = ?',
      [decoded.userId]
    );

    if (rows.length === 0 || !rows[0].is_active) {
      return res.status(401).json({ code: 401, message: '用户不存在或已禁用' });
    }

    req.user = rows[0];
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ code: 401, message: '令牌已过期' });
    }
    return res.status(401).json({ code: 401, message: '无效的认证令牌' });
  }
};

// 角色权限中间件工厂
const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ code: 401, message: '请先登录' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        code: 403,
        message: `权限不足：当前角色 [${req.user.role}] 无法执行此操作`,
        allowedRoles
      });
    }
    next();
  };
};

// 角色常量
const ROLES = {
  OWNER: 'owner',
  GUARDIAN: 'guardian',
  BENEFICIARY: 'beneficiary'
};

module.exports = { authenticate, authorize, ROLES };
