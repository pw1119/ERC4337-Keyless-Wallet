USE anonaa;

ALTER TABLE wallets
  MODIFY COLUMN pending_period INT DEFAULT 300 COMMENT 'Inheritance pending period in seconds';

ALTER TABLE recovery_proposals
  MODIFY COLUMN status ENUM('active', 'threshold_met', 'approved', 'executed', 'expired', 'cancelled') DEFAULT 'active',
  ADD COLUMN execution_time DATETIME DEFAULT NULL,
  ADD COLUMN executed_at DATETIME DEFAULT NULL,
  ADD COLUMN tx_hash VARCHAR(66) DEFAULT NULL;

ALTER TABLE inheritance_proposals
  MODIFY COLUMN status ENUM('pending', 'approved', 'executed', 'rejected') DEFAULT 'pending',
  ADD COLUMN inheritance_count INT DEFAULT NULL,
  ADD COLUMN propose_tx_hash VARCHAR(66) DEFAULT NULL,
  ADD COLUMN execute_tx_hash VARCHAR(66) DEFAULT NULL,
  ADD COLUMN approved_at DATETIME DEFAULT NULL;

-- 旧库的 transactions.status 只有 pending/confirmed/failed，缺少 submitted，
-- 会导致 bundler 提交成功后写库报 "Data truncated for column 'status'"。
ALTER TABLE transactions
  MODIFY COLUMN status ENUM('pending', 'submitted', 'confirmed', 'failed') DEFAULT 'pending';

