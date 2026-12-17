# AnonAA · 基于 ERC-4337 的无私钥钱包与社交恢复系统

AnonAA 是一个基于 ERC-4337 账户抽象与零知识证明的智能钱包原型，围绕“无私钥”体验实现隐私所有权、隐私社交恢复、隐私继承与 Gas 代付。

本项目为本科毕业设计。仓库只包含系统源代码与运行脚本，不包含毕业论文、开题报告等文档，也不包含第三方参考项目 `zk-ecdsAA` 的源码和编译产物。

## 核心特性

- **ERC-4337 账户抽象**：演示 Frontend → UserOperation → Bundler → EntryPoint → Smart Account 的完整交易链路。
- **隐私所有权**：链上保存身份承诺（Pedersen hash），而不是把 EOA 地址与账户直接关联。
- **隐私社交恢复**：Guardian 以承诺形式保存；达到阈值的 Guardian 通过 ZK 证明批准恢复，经过 Timelock 后变更 Owner。
- **隐私继承**：Beneficiary 可匿名发起继承，等待期后执行；Owner 可在等待期内否决。
- **多认证类型路由**：`authType` 0/1 为所有权，2 为恢复（Guardian），3 为继承（Beneficiary），分别路由到三套独立验证器。
- **Gas 代付**：`AnonAAPaymaster` 支持日限额与操作类型白名单，为 UserOperation 赞助 Gas。
- **账户工厂**：`AccountFactory` 通过 Create2 + ERC1967Proxy（UUPS）部署智能账户。
- **管理端**：Owner / Guardian / Beneficiary 三种角色，JWT 登录；页面覆盖钱包、转账、恢复、继承、ZK 证明、ERC-4337 演示、安全设置与链上信息。
- **本地 Bundler 演示**：内存 mempool、模拟验证、handleOps 闭环。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 智能合约 | Solidity 0.8.12、Hardhat 2.19、ethers v6、OpenZeppelin 4.9.6、account-abstraction 0.6.0 |
| 后端 | Node.js、Express、MySQL、JWT、Socket.IO、ethers |
| 前端 | React 18、Vite 5、Tailwind CSS、ethers v6、Chart.js、Socket.IO client |
| 零知识证明 | Noir / Barretenberg（UltraVerifier）；DemoVerifier 用于本地闭环演示 |

## 架构概览

```text
React 前端
   │  REST / Socket.IO
   ▼
Express 后端（JWT、MySQL、UserOperation 构造、ZK 服务）
   │  UserOperation
   ▼
本地 Bundler ──> EntryPoint ──> ZkECDSAA 智能账户（ERC1967Proxy）
                                    │
                          ┌─────────┼─────────┐
                          ▼         ▼         ▼
                 OwnershipVerifier RecoveryVerifier InheritanceVerifier
```

核心认证流程：

1. `ZkECDSAA._decodeAuth()` 从 UserOperation 的 `signature` 中解析 `authType`、身份承诺和 `proof`。
2. `checkCalldataValidity()` 限制非 Owner 角色只能调用其被授权的模块函数。
3. `_validateAuthType()` 将身份承诺与 Owner / Guardian / Beneficiary 哈希进行匹配。
4. `_buildPublicInputs()` 与 `_selectVerifier()` 按 `authType` 构造公开输入并路由到对应验证器。

## 目录结构

```text
.
├─ contracts/           Solidity 合约、Hardhat 配置、部署与验证脚本
│  ├─ src/erc4337/      Account.sol、AccountFactory.sol
│  ├─ src/modules/      Recovery.sol、Inheritance.sol
│  ├─ src/paymaster/    AnonAAPaymaster.sol
│  ├─ src/verifier/     UltraVerifier、Ownership/Recovery/InheritanceVerifier、DemoVerifier
│  └─ deployment.json   最近一次本地部署的合约地址
├─ backend/             Express API、Bundler、Paymaster 与 ZK 服务
│  ├─ src/routes/       auth / wallet / recovery / inheritance / bundler / zk 等接口
│  ├─ src/aa/           UserOperation 构造
│  └─ sql/              MySQL 初始化脚本
├─ frontend/            React + Vite 管理端
└─ start-project.ps1    Windows 本地启动脚本
```

## 快速开始

### 环境要求

- Node.js 18+ 与 npm
- MySQL 8.x
- 本地 EVM 链：监听 `http://127.0.0.1:8545`，`chainId=887766`，并提供解锁账户（项目开发时使用 Geth dev chain）
- 可选：MetaMask（链接前端钱包/部署账户）
- 可选：Nargo 0.6.0、Barretenberg 与上游 zk-ecdsAA 电路工程（真实 ZK 证明）

### 1. 安装依赖

```powershell
npm install --prefix contracts
npm install --prefix backend
npm install --prefix frontend
```

### 2. 初始化数据库

```sql
CREATE DATABASE anonaa CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

然后配置后端环境变量：

```powershell
Copy-Item backend/.env.example backend/.env
# 编辑 backend/.env，至少填写 DB_PASSWORD、JWT_SECRET 以及部署后的合约地址
npm --prefix backend run db:init
```

### 3. 启动本地链并部署合约

本地链就绪后执行：

```powershell
Set-Location contracts
npm run compile
npm run deploy
npm run deploy:paymaster
npm run deploy:mock-account
npm run deploy:demo-smart-account
Set-Location ..
```

部署脚本会输出合约地址，并写入 `contracts/deployment.json`。请将对应地址同步到 `backend/.env`。

### 4. 启动后端与前端

```powershell
# 终端 1
npm --prefix backend run dev

# 终端 2
npm --prefix frontend run dev
```

访问 `http://localhost:5174`；ERC-4337 演示页面为 `http://localhost:5174/erc4337`。

Windows 下也可以使用 `start-project.ps1` 检测并启动后端、前端（需本地链已按上述要求运行）：

```powershell
.\start-project.ps1 -OpenBrowser
```

## 零知识证明说明

- **DemoVerifier 模式**：`authType → commitment → calldata → verifier` 的验证链路完整，但 `DemoVerifier` 恒返回 `true`，仅用于本地闭环演示，不提供密码学安全性。
- **真实证明模式**：将 `backend/.env` 中的 `ZK_PROVER_ENABLED=true` 并设置 `NARGO_BIN`，配合 Nargo/Barretenberg 生成真实证明；合约侧已包含三套 UltraVerifier。
- 真实证明所需的电路工程/编译产物来自上游 AnonAA（zk-ecdsAA），未包含在本仓库中：<https://github.com/porco-rosso-j/zk-ecdsAA>。

## 验证方式

仓库未包含完备的自动化测试套件，当前以 Hardhat 脚本和手工端到端流程验证为主：

```powershell
npm --prefix contracts run compile
npm --prefix contracts run debug:demo-smart-account
npm --prefix frontend run build
```

## 状态与限制

- 项目定位为毕业设计原型，尚未经过生产级安全审计。
- Bundler 为内存实现的演示版本，不支持生产环境所需的持久化、激励与 MEV 防护。
- DemoVerifier 模式下不验证真实证明；用于真实资产的场景必须切换到真实 UltraVerifier 并补充安全审计。
- `contracts/deployment.json` 记录的是本地开发链上的部署信息，不代表主网/测试网地址。

## 第三方与致谢

- ZK 电路与隐私钱包方案的参考项目：[AnonAA / zk-ecdsAA](https://github.com/porco-rosso-j/zk-ecdsAA)。本仓库的合约集成、后端、前端和业务流程为毕业设计中的实现。
- 智能合约依赖：[OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts)、[eth-infinitism/account-abstraction](https://github.com/eth-infinitism/account-abstraction)。
- 工具链：[Hardhat](https://hardhat.org/)、[ethers](https://docs.ethers.org/)、[Noir](https://noir-lang.org/)。
