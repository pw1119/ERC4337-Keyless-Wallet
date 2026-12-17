const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const { authenticate, ROLES } = require('../middleware/auth');

// GET /api/dashboard - 获取仪表盘数据（根据角色返回不同内容）
router.get('/', authenticate, async (req, res) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;
    let data = {};

    if (role === ROLES.OWNER) {
      // Owner: 完整仪表盘
      const [wallets] = await pool.query(
        'SELECT * FROM wallets WHERE user_id = ?', [userId]
      );
      const [txCount] = await pool.query(
        'SELECT COUNT(*) as count FROM transactions WHERE user_id = ?', [userId]
      );
      const [recentTx] = await pool.query(
        `SELECT t.*, w.name as wallet_name FROM transactions t
         LEFT JOIN wallets w ON t.wallet_id = w.id
         WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 10`,
        [userId]
      );
      const [proofCount] = await pool.query(
        'SELECT COUNT(*) as count FROM proof_records WHERE user_id = ? AND verification_status = ?',
        [userId, 'verified']
      );
      const [guardianCount] = await pool.query(
        `SELECT COUNT(*) as count FROM guardians g
         LEFT JOIN wallets w ON g.wallet_id = w.id
         WHERE w.user_id = ? AND g.status = 'active'`,
        [userId]
      );

      // 计算总余额
      const totalBalance = wallets.reduce((sum, w) => sum + parseFloat(w.balance || 0), 0);

      data = {
        role: 'owner',
        stats: {
          total_balance: totalBalance.toFixed(4),
          wallet_count: wallets.length,
          tx_count: txCount[0].count,
          proof_count: proofCount[0].count,
          guardian_count: guardianCount[0].count
        },
        wallets,
        recent_transactions: recentTx
      };

    } else if (role === ROLES.GUARDIAN) {
      // Guardian: 看到需要处理的恢复提案
      const [activeProposals] = await pool.query(
        `SELECT rp.*, w.name as wallet_name, u.username as owner_name
         FROM recovery_proposals rp
         LEFT JOIN wallets w ON rp.wallet_id = w.id
         LEFT JOIN users u ON w.user_id = u.id
         LEFT JOIN guardians g ON g.wallet_id = w.id
         WHERE g.guardian_user_id = ? AND rp.status = 'active'`,
        [userId]
      );
      const [guardianships] = await pool.query(
        `SELECT g.*, w.name as wallet_name, w.account_address
         FROM guardians g
         LEFT JOIN wallets w ON g.wallet_id = w.id
         WHERE g.guardian_user_id = ? AND g.status = 'active'`,
        [userId]
      );

      data = {
        role: 'guardian',
        stats: {
          guarding_count: guardianships.length,
          active_proposals: activeProposals.length
        },
        guardianships,
        pending_proposals: activeProposals
      };

    } else if (role === ROLES.BENEFICIARY) {
      // Beneficiary: 看到继承相关信息
      const [myWallets] = await pool.query(
        `SELECT b.*, w.name as wallet_name, w.account_address, w.pending_period, u.username as owner_name
         FROM beneficiaries b
         LEFT JOIN wallets w ON b.wallet_id = w.id
         LEFT JOIN users u ON w.user_id = u.id
         WHERE b.beneficiary_user_id = ? AND b.status = 'active'`,
        [userId]
      );
      const [myProposals] = await pool.query(
        `SELECT ip.*, w.name as wallet_name
         FROM inheritance_proposals ip
         LEFT JOIN wallets w ON ip.wallet_id = w.id
         WHERE ip.beneficiary_id = ?
         ORDER BY ip.created_at DESC LIMIT 5`,
        [userId]
      );

      data = {
        role: 'beneficiary',
        stats: {
          linked_wallets: myWallets.length,
          active_proposals: myProposals.filter(p => p.status === 'pending').length
        },
        linked_wallets: myWallets,
        proposals: myProposals
      };
    }

    res.json({ code: 200, data });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
});

module.exports = router;
