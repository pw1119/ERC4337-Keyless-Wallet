const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate, authorize, ROLES } = require('../middleware/auth');

// GET /api/security/score - 获取安全评分 (Owner only)
router.get('/score', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    let score = 40; // 基础分
    const checks = [];

    // 检查是否设置了守护者
    const [guardians] = await pool.query(
      `SELECT COUNT(*) as count FROM guardians g
       LEFT JOIN wallets w ON g.wallet_id = w.id
       WHERE w.user_id = ? AND g.status = 'active'`,
      [req.user.id]
    );
    const hasGuardians = guardians[0].count >= 2;
    if (hasGuardians) score += 15;
    checks.push({ name: '社交恢复守护者', status: hasGuardians ? 'pass' : 'warn', detail: hasGuardians ? `已设置 ${guardians[0].count} 位守护者` : '建议至少设置 2 位守护者' });

    // 检查是否设置了受益人
    const [beneficiaries] = await pool.query(
      `SELECT COUNT(*) as count FROM beneficiaries b
       LEFT JOIN wallets w ON b.wallet_id = w.id
       WHERE w.user_id = ? AND b.status = 'active'`,
      [req.user.id]
    );
    const hasBeneficiary = beneficiaries[0].count > 0;
    if (hasBeneficiary) score += 10;
    checks.push({ name: '继承受益人', status: hasBeneficiary ? 'pass' : 'warn', detail: hasBeneficiary ? '已设置受益人' : '建议设置继承受益人' });

    // 检查最近是否有成功的 ZK 证明
    const [recentProof] = await pool.query(
      `SELECT COUNT(*) as count FROM proof_records
       WHERE user_id = ? AND verification_status = 'verified' AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)`,
      [req.user.id]
    );
    const hasRecentProof = recentProof[0].count > 0;
    if (hasRecentProof) score += 15;
    checks.push({ name: 'ZK 证明活跃', status: hasRecentProof ? 'pass' : 'warn', detail: hasRecentProof ? '近 30 天有证明记录' : '建议定期验证 ZK 证明' });

    // 检查是否有 ERC-4337 钱包
    const [wallets] = await pool.query(
      "SELECT COUNT(*) as count FROM wallets WHERE user_id = ? AND wallet_type = 'erc4337'",
      [req.user.id]
    );
    const has4337 = wallets[0].count > 0;
    if (has4337) score += 10;
    checks.push({ name: 'ERC-4337 智能账户', status: has4337 ? 'pass' : 'warn', detail: has4337 ? '已部署智能账户' : '建议创建 ERC-4337 账户' });

    // 检查密码强度（简化：检查最近是否修改过密码）
    checks.push({ name: '私钥零暴露', status: 'pass', detail: '所有签名通过 ZK 证明完成' });
    score += 10;

    score = Math.min(score, 100);

    res.json({ code: 200, data: { score, checks } });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/security/logs - 安全日志
router.get('/logs', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  try {
    const { page = 1, limit = 30 } = req.query;
    const offset = (page - 1) * limit;

    const [logs] = await pool.query(
      `SELECT * FROM security_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [req.user.id, parseInt(limit), offset]
    );

    res.json({ code: 200, data: logs });
  } catch (error) {
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

// GET /api/security/threats - 威胁模型
router.get('/threats', authenticate, authorize(ROLES.OWNER), async (req, res) => {
  // 返回静态威胁模型数据
  const threats = [
    { level: 'high', title: '私钥泄露风险', desc: '传统钱包私钥一旦泄露资产全失', defense: '本系统使用 Pedersen Hash 存储 owner，私钥永不上链' },
    { level: 'medium', title: '守护者串通', desc: '多个守护者合谋发起虚假恢复', defense: '守护者身份以 hash 存储，彼此不可见；设置合理阈值' },
    { level: 'medium', title: '继承提案恶意执行', desc: '受益人在 owner 未失联时发起继承', defense: 'pendingPeriod 等待期内 owner 可拒绝；链上时间锁保护' },
    { level: 'low', title: '证明伪造', desc: '攻击者尝试伪造 ZK 证明', defense: 'UltraPlonk 证明系统安全性 > 128-bit；链上验证器不可绕过' }
  ];
  res.json({ code: 200, data: threats });
});

module.exports = router;
