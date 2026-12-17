-- ═══════════════════════════════════════════════════════════
-- AnonAA Database Schema
-- MySQL 8.0+
-- ═══════════════════════════════════════════════════════════

CREATE DATABASE IF NOT EXISTS anonaa DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE anonaa;

-- ─── 用户表（支持三种角色） ────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id INT PRIMARY KEY AUTO_INCREMENT,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('owner', 'guardian', 'beneficiary') NOT NULL DEFAULT 'owner',
    avatar_url VARCHAR(255) DEFAULT NULL,
    eth_address VARCHAR(42) DEFAULT NULL,
    hashed_identity VARCHAR(66) DEFAULT NULL COMMENT 'Pedersen hash of address (bytes32)',
    is_active TINYINT(1) DEFAULT 1,
    last_login DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ─── 钱包账户表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wallets (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    name VARCHAR(100) NOT NULL DEFAULT '主账户',
    account_address VARCHAR(42) NOT NULL COMMENT 'Smart Account address (ERC-4337)',
    owner_hash VARCHAR(66) NOT NULL COMMENT 'Pedersen hash of owner',
    wallet_type ENUM('erc4337', 'eoa') NOT NULL DEFAULT 'erc4337',
    is_deployed TINYINT(1) DEFAULT 0,
    balance VARCHAR(78) DEFAULT '0',
    recovery_threshold TINYINT DEFAULT 2,
    pending_period INT DEFAULT 300 COMMENT 'Inheritance pending period in seconds',
    network VARCHAR(20) DEFAULT 'sepolia',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_user_id (user_id),
    INDEX idx_address (account_address)
) ENGINE=InnoDB;

-- ─── 守护者关系表 ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS guardians (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wallet_id INT NOT NULL,
    guardian_user_id INT DEFAULT NULL COMMENT 'FK to users if guardian is registered',
    guardian_hash VARCHAR(66) NOT NULL COMMENT 'bytes32 hash stored on-chain',
    alias VARCHAR(50) DEFAULT NULL COMMENT 'Display name set by owner',
    status ENUM('active', 'pending', 'removed') DEFAULT 'active',
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
    FOREIGN KEY (guardian_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_wallet (wallet_id),
    INDEX idx_guardian_hash (guardian_hash)
) ENGINE=InnoDB;

-- ─── 受益人关系表 ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS beneficiaries (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wallet_id INT NOT NULL,
    beneficiary_user_id INT DEFAULT NULL,
    beneficiary_hash VARCHAR(66) NOT NULL,
    alias VARCHAR(50) DEFAULT NULL,
    status ENUM('active', 'pending', 'removed') DEFAULT 'active',
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
    FOREIGN KEY (beneficiary_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_wallet (wallet_id)
) ENGINE=InnoDB;

-- ─── 交易记录表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS transactions (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wallet_id INT NOT NULL,
    user_id INT NOT NULL,
    tx_hash VARCHAR(66) DEFAULT NULL,
    tx_type ENUM('transfer', 'contract_call', 'recovery', 'inheritance', 'deploy') NOT NULL,
    from_address VARCHAR(42) NOT NULL,
    to_address VARCHAR(42) NOT NULL,
    value_wei VARCHAR(78) DEFAULT '0',
    gas_used VARCHAR(20) DEFAULT NULL,
    status ENUM('pending', 'submitted', 'confirmed', 'failed') DEFAULT 'pending',
    proof_id INT DEFAULT NULL,
    userop_json JSON DEFAULT NULL,
    block_number BIGINT DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    confirmed_at DATETIME DEFAULT NULL,
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_wallet (wallet_id),
    INDEX idx_status (status),
    INDEX idx_tx_hash (tx_hash)
) ENGINE=InnoDB;

-- ─── 恢复提案表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS recovery_proposals (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wallet_id INT NOT NULL,
    proposer_id INT NOT NULL COMMENT 'User who lost access, proposing new owner',
    new_owner_hash VARCHAR(66) NOT NULL,
    approval_count INT DEFAULT 0,
    threshold_required INT NOT NULL,
    deadline DATETIME NOT NULL,
    status ENUM('active', 'threshold_met', 'approved', 'executed', 'expired', 'cancelled') DEFAULT 'active',
    execution_time DATETIME DEFAULT NULL,
    executed_at DATETIME DEFAULT NULL,
    tx_hash VARCHAR(66) DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
    FOREIGN KEY (proposer_id) REFERENCES users(id),
    INDEX idx_wallet_status (wallet_id, status)
) ENGINE=InnoDB;

-- ─── 恢复投票表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS recovery_votes (
    id INT PRIMARY KEY AUTO_INCREMENT,
    proposal_id INT NOT NULL,
    guardian_id INT NOT NULL,
    guardian_hash VARCHAR(66) NOT NULL,
    voted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (proposal_id) REFERENCES recovery_proposals(id) ON DELETE CASCADE,
    FOREIGN KEY (guardian_id) REFERENCES users(id),
    UNIQUE KEY uniq_vote (proposal_id, guardian_id)
) ENGINE=InnoDB;

-- ─── 继承提案表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS inheritance_proposals (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wallet_id INT NOT NULL,
    beneficiary_id INT NOT NULL,
    beneficiary_hash VARCHAR(66) NOT NULL,
    pending_period INT NOT NULL COMMENT 'seconds',
    deadline DATETIME NOT NULL COMMENT 'After this time, beneficiary can execute',
    status ENUM('pending', 'approved', 'executed', 'rejected') DEFAULT 'pending',
    inheritance_count INT DEFAULT NULL,
    propose_tx_hash VARCHAR(66) DEFAULT NULL,
    execute_tx_hash VARCHAR(66) DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    approved_at DATETIME DEFAULT NULL,
    executed_at DATETIME DEFAULT NULL,
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
    FOREIGN KEY (beneficiary_id) REFERENCES users(id),
    INDEX idx_wallet_status (wallet_id, status)
) ENGINE=InnoDB;

-- ─── ZK 证明记录表 ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS proof_records (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    wallet_id INT DEFAULT NULL,
    proof_type ENUM('ownership', 'recovery', 'inheritance', 'transfer') NOT NULL,
    public_inputs TEXT COMMENT 'JSON array of public inputs',
    proof_data LONGTEXT COMMENT 'Hex-encoded proof bytes',
    verification_status ENUM('pending', 'verified', 'failed') DEFAULT 'pending',
    gas_cost VARCHAR(20) DEFAULT NULL,
    generation_time_ms INT DEFAULT NULL COMMENT 'Proof generation time in milliseconds',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    verified_at DATETIME DEFAULT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE SET NULL,
    INDEX idx_user (user_id),
    INDEX idx_type (proof_type)
) ENGINE=InnoDB;

-- ─── 安全日志表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS security_logs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    action VARCHAR(100) NOT NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    user_agent VARCHAR(255) DEFAULT NULL,
    details JSON DEFAULT NULL,
    risk_level ENUM('low', 'medium', 'high') DEFAULT 'low',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_user_time (user_id, created_at)
) ENGINE=InnoDB;

-- ─── 系统设置表 ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_settings (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL UNIQUE,
    theme VARCHAR(20) DEFAULT 'dark',
    accent_color VARCHAR(7) DEFAULT '#6C63FF',
    language VARCHAR(5) DEFAULT 'zh-CN',
    notification_enabled TINYINT(1) DEFAULT 1,
    auto_lock_minutes INT DEFAULT 5,
    show_background_animation TINYINT(1) DEFAULT 1,
    default_network VARCHAR(20) DEFAULT 'sepolia',
    default_gas_level ENUM('slow', 'standard', 'fast') DEFAULT 'standard',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ─── 初始测试数据 ───────────────────────────────────────────
INSERT IGNORE INTO users (username, email, password_hash, role, eth_address, hashed_identity) VALUES
('alice_owner', 'alice@example.com', '$2a$10$Aa6VfJcTblh7GqNf.waote3Sx0i32M1F7DhpnKWHI/PeYvQYK5gey', 'owner', '0x3A52E56B4E5e3B2D000000000067A3', '0x8f2e3a1b'),
('bob_guardian', 'bob@example.com', '$2a$10$Aa6VfJcTblh7GqNf.waote3Sx0i32M1F7DhpnKWHI/PeYvQYK5gey', 'guardian', '0xBob00000000000000000000000Bob1', '0xab12cd34'),
('carol_beneficiary', 'carol@example.com', '$2a$10$Aa6VfJcTblh7GqNf.waote3Sx0i32M1F7DhpnKWHI/PeYvQYK5gey', 'beneficiary', '0xCar00000000000000000000000Car1', '0xef56ab78');
