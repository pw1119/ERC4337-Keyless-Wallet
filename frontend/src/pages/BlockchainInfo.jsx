import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { useBlockchain } from '../contexts/BlockchainContext';
import { blockchainAPI, bundlerAPI, paymasterAPI, zkAPI } from '../services/api';

export default function BlockchainInfo() {
  const { network, blockNumber, gasPrice, connected, refreshNetwork } = useBlockchain();
  const [contractData, setContractData] = useState({});
  const [smartAccountState, setSmartAccountState] = useState(null);
  const [aaStatus, setAaStatus] = useState(null);
  const [paymasterPolicy, setPaymasterPolicy] = useState(null);
  const [zkCircuits, setZkCircuits] = useState([]);
  const [aaDemoLoading, setAaDemoLoading] = useState(false);
  const [aaDemoResult, setAaDemoResult] = useState(null);
  const [loadingState, setLoadingState] = useState(false);

  // 从 network API 获取合约地址
  const entryPointAddr = contractData.entryPoint || '';
  const factoryAddr = contractData.accountFactory || '';
  const verifierAddr = contractData.ultraVerifier || '';
  const paymasterAddr = contractData.paymaster || '';
  const smartAccountAddr = contractData.smartAccount || '';
  const rpcUrl = contractData.rpcUrl || '';

  useEffect(() => {
    blockchainAPI.getNetwork().then(res => {
      const d = res.data;
      setContractData({
        entryPoint: d.entryPoint,
        accountFactory: d.accountFactory,
        ultraVerifier: d.ultraVerifier || '',
        paymaster: d.paymaster || '',
        smartAccount: d.smartAccount || '',
        rpcUrl: d.rpcUrl,
      });
      // 查询各合约余额
      if (d.entryPoint) {
        blockchainAPI.getBalance(d.entryPoint).then(r => {
          setContractData(prev => ({ ...prev, entryPointBalance: r.data?.balance }));
        }).catch(err => toast.error(err?.friendlyMessage || err?.message || 'EntryPoint 余额加载失败'));
      }
      if (d.smartAccount) {
        blockchainAPI.getBalance(d.smartAccount).then(r => {
          setContractData(prev => ({ ...prev, smartAccountBalance: r.data?.balance }));
        }).catch(err => toast.error(err?.friendlyMessage || err?.message || '智能账户余额加载失败'));
      }
    }).catch(err => toast.error(err?.friendlyMessage || err?.message || '链上网络信息加载失败'));
  }, [blockNumber]);

  useEffect(() => {
    Promise.allSettled([
      bundlerAPI.getStatus(),
      paymasterAPI.getPolicy(),
      zkAPI.getCircuits(),
    ]).then(([bundlerRes, paymasterRes, zkRes]) => {
      if (bundlerRes.status === 'fulfilled') {
        setAaStatus(bundlerRes.value.data);
      }
      if (paymasterRes.status === 'fulfilled') {
        setPaymasterPolicy(paymasterRes.value.data);
      }
      if (zkRes.status === 'fulfilled') {
        setZkCircuits(zkRes.value.data || []);
      }
      if ([bundlerRes, paymasterRes, zkRes].some(item => item.status === 'rejected')) {
        toast.error('部分 ERC-4337 模块状态加载失败');
      }
    }).catch(err => toast.error(err?.friendlyMessage || err?.message || 'ERC-4337 模块状态加载失败'));
  }, []);

  // 读取智能账户链上状态（需登录）
  const loadSmartAccountState = () => {
    const addr = smartAccountAddr || '0x61443401FF94B696188325F02aF420211c67402b';
    setLoadingState(true);
    blockchainAPI.getAccount(addr).then(res => {
      setSmartAccountState(res.data);
    }).catch(err => {
      const message = err?.friendlyMessage || err?.message || '需要登录或账户未部署';
      toast.error(message);
      setSmartAccountState({ error: message });
    }).finally(() => setLoadingState(false));
  };

  const runAaDemo = async () => {
    const sender = smartAccountAddr || '0x61443401FF94B696188325F02aF420211c67402b';
    setAaDemoLoading(true);
    setAaDemoResult(null);
    try {
      const encoded = await bundlerAPI.encodeCallData({
        type: 'transfer',
        params: {
          to: sender,
          value: '0',
        },
      });
      const built = await bundlerAPI.buildUserOp({
        sender,
        callData: encoded.data.callData,
      });
      const simulated = await bundlerAPI.simulateValidation(built.data.userOp);
      setAaDemoResult({
        userOpHash: built.data.userOpHash,
        validation: simulated.data,
      });
    } catch (err) {
      const message = err?.friendlyMessage || err?.message || 'UserOperation 演示失败';
      toast.error(message);
      setAaDemoResult({
        error: message,
      });
    } finally {
      setAaDemoLoading(false);
    }
  };

  const contracts = [
    { name: 'EntryPoint (v0.6)', address: entryPointAddr, desc: 'ERC-4337 核心入口合约，管理 UserOperation 执行', color: 'accent', balance: contractData.entryPointBalance },
    { name: 'AccountFactory', address: factoryAddr, desc: '智能账户工厂，通过 CREATE2 部署新账户', color: 'cyan' },
    { name: 'UltraVerifier', address: verifierAddr, desc: 'Noir UltraPlonk ZK 证明验证合约', color: 'amber-400' },
    { name: 'AnonAAPaymaster', address: paymasterAddr, desc: 'Gas 抽象赞助合约，为符合策略的 UserOperation 支付 gas', color: 'purple-400' },
    { name: 'ZkECDSAA (Smart Account)', address: smartAccountAddr || '0x61443401FF94B696188325F02aF420211c67402b', desc: '用户智能账户，集成 Recovery + Inheritance 模块', color: 'emerald-400', balance: contractData.smartAccountBalance },
  ];

  const erc4337Flow = [
    { step: '1', label: 'Keystore 解密', desc: '客户端解密本地 Keystore 获取私钥', icon: 'lock_open' },
    { step: '2', label: 'UserOp 构建', desc: '构建 callData + 填充 gas 参数', icon: 'build' },
    { step: '3', label: 'ZK Proof 生成', desc: 'Noir 电路生成 ECDSA 零知识证明', icon: 'memory' },
    { step: '4', label: '签名编码', desc: 'abi.encode(authType, identityCommitment, zkProof) 作为 signature', icon: 'code' },
    { step: '5', label: 'Bundler 提交', desc: 'UserOp 发送到 Bundler → EntryPoint.handleOps()', icon: 'hub' },
    { step: '6', label: '链上验证', desc: 'UltraVerifier.verify() 验证 ZK 证明', icon: 'verified_user' },
    { step: '7', label: '执行交易', desc: 'Account.execute() 完成目标操作', icon: 'check_circle' },
  ];

  return (
    <div className="animate-slide-up">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">区块链信息</h2>
        <button className="btn-outline text-xs" onClick={refreshNetwork}>
          <span className="material-icons-outlined text-sm">refresh</span>刷新
        </button>
      </div>

      <div className="glass-card mb-6 !p-4 border border-cyan/20 bg-cyan/5">
        <p className="text-sm font-semibold text-cyan">当前运行模式：ERC-4337 智能账户</p>
        <p className="text-xs text-slate-400 mt-2">
          系统支持 ERC-4337 UserOperation + ZK 签名上链，以及 MetaMask 直接转账两种模式。本页展示 EntryPoint、ZK 验证器与智能账户链上状态。
        </p>
      </div>

      {/* Network Status */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        <div className="glass-card !p-4">
          <p className="text-xs text-slate-500">网络状态</p>
          <div className="flex items-center gap-2 mt-2">
            <div className={`w-3 h-3 rounded-full ${connected ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'}`}></div>
            <span className="font-semibold">{connected ? '已连接' : '离线'}</span>
          </div>
        </div>
        <div className="glass-card !p-4">
          <p className="text-xs text-slate-500">网络 / Chain ID</p>
          <p className="font-semibold mt-2">{network?.name || '—'} / {network?.chainId || '—'}</p>
        </div>
        <div className="glass-card !p-4">
          <p className="text-xs text-slate-500">区块高度</p>
          <p className="font-mono font-semibold mt-2">#{blockNumber?.toLocaleString() || '—'}</p>
        </div>
        <div className="glass-card !p-4">
          <p className="text-xs text-slate-500">Gas Price</p>
          <p className="font-mono font-semibold mt-2">{gasPrice?.gasPrice ? Number(gasPrice.gasPrice).toFixed(3) : '—'} Gwei</p>
        </div>
      </div>

      {/* Deployed Contracts */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">合约架构</h3>
        <div className="space-y-3">
          {contracts.map((c, i) => (
            <div key={i} className="flex items-center justify-between p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <div className="flex items-center gap-4">
                <div className={`w-10 h-10 rounded-xl bg-${c.color}/10 flex items-center justify-center`}>
                  <span className={`material-icons-outlined text-${c.color}`}>description</span>
                </div>
                <div>
                  <p className="text-sm font-semibold">{c.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{c.desc}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs font-mono text-slate-400">
                  {c.address && c.address.startsWith('0x') && c.address !== '0x0000000000000000000000000000000000000000'
                    ? `${c.address.slice(0, 10)}...${c.address.slice(-6)}`
                    : (c.address || '未加载')}
                </p>
                {c.balance && (
                  <p className="text-[10px] text-emerald-400 mt-1">{Number(c.balance).toFixed(4)} ETH</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div> 

      {/* Smart Account On-Chain State */}
      <div className="glass-card mb-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold">智能账户链上状态</h3>
          <button className="btn-outline text-xs" onClick={loadSmartAccountState} disabled={loadingState}>
            {loadingState ? <div className="w-3 h-3 border-2 border-accent border-t-transparent rounded-full animate-spin"></div> : <span className="material-icons-outlined text-sm">cloud_download</span>}
            读取链上数据
          </button>
        </div>
        {smartAccountState ? (
          smartAccountState.error ? (
            <p className="text-xs text-red-400">{smartAccountState.error}</p>
          ) : (
            <div className="grid grid-cols-3 gap-4">
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">Owner Hash</p>
                <p className="text-xs font-mono text-slate-300 mt-1 break-all">{smartAccountState.ownerHash || '—'}</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">账户余额</p>
                <p className="text-sm font-semibold text-emerald-400 mt-1">{smartAccountState.balance ? Number(smartAccountState.balance).toFixed(4) : '—'} ETH</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">EntryPoint Deposit</p>
                <p className="text-sm font-semibold text-cyan mt-1">{smartAccountState.entryPointDeposit ? Number(smartAccountState.entryPointDeposit).toFixed(4) : '—'} ETH</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">Recovery Threshold</p>
                <p className="text-sm font-semibold mt-1">{smartAccountState.recoveryThreshold ?? '—'} / 3</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">继承待定期</p>
                <p className="text-sm font-semibold mt-1">{smartAccountState.pendingPeriod ? `${Math.floor(smartAccountState.pendingPeriod / 86400)} 天` : '—'}</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">继承提案数</p>
                <p className="text-sm font-semibold mt-1">{smartAccountState.inheritanceCount ?? '—'}</p>
              </div>
            </div>
          )
        ) : (
          <p className="text-xs text-slate-500">点击上方按钮读取链上智能账户数据</p>
        )}
      </div>

      {/* AA Modules Runtime Status */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">ERC-4337 模块状态</h3>
        <div className="grid grid-cols-3 gap-4">
          <div className="p-4 bg-white/[0.02] rounded-lg border border-accent/20">
            <span className="material-icons-outlined text-accent text-2xl mb-2">hub</span>
            <h4 className="text-sm font-semibold">Lightweight Bundler</h4>
            <p className="text-xs text-slate-500 mt-1">UserOperation 接收、simulateValidation、mempool 与 handleOps</p>
            <p className="text-[10px] text-emerald-400 mt-3">Mempool: {aaStatus?.mempoolSize ?? '—'}</p>
          </div>
          <div className="p-4 bg-white/[0.02] rounded-lg border border-cyan/20">
            <span className="material-icons-outlined text-cyan text-2xl mb-2">local_gas_station</span>
            <h4 className="text-sm font-semibold">Paymaster Policy</h4>
            <p className="text-xs text-slate-500 mt-1">Gas 抽象策略层，支持白名单、限额与操作类型约束</p>
            <p className={`text-[10px] mt-3 ${paymasterPolicy?.enabled ? 'text-emerald-400' : 'text-amber-300'}`}>
              {paymasterPolicy?.enabled ? 'Enabled' : 'Disabled'} · Daily Limit: {paymasterPolicy?.dailyLimit ?? '—'}
            </p>
          </div>
          <div className="p-4 bg-white/[0.02] rounded-lg border border-emerald-500/20">
            <span className="material-icons-outlined text-emerald-400 text-2xl mb-2">memory</span>
            <h4 className="text-sm font-semibold">ZK Circuit Layer</h4>
            <p className="text-xs text-slate-500 mt-1">Ownership / Hash 已接入电路目录，Recovery / Inheritance 为规划电路</p>
            <p className="text-[10px] text-emerald-400 mt-3">Circuits: {zkCircuits.length || '—'}</p>
          </div>
        </div>
      </div>

      <div className="glass-card mb-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-semibold">UserOperation Builder 演示</h3>
            <p className="text-xs text-slate-500 mt-1">构造一个测试 UserOperation，并通过轻量级 Bundler 调用 simulateValidation。</p>
          </div>
          <button className="btn-outline text-xs" onClick={runAaDemo} disabled={aaDemoLoading}>
            {aaDemoLoading ? <div className="w-3 h-3 border-2 border-accent border-t-transparent rounded-full animate-spin"></div> : <span className="material-icons-outlined text-sm">play_arrow</span>}
            构造并模拟
          </button>
        </div>
        {aaDemoResult ? (
          aaDemoResult.error ? (
            <p className="text-xs text-red-400">{aaDemoResult.error}</p>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">UserOp Hash</p>
                <p className="text-xs font-mono text-slate-300 mt-1 break-all">{aaDemoResult.userOpHash}</p>
              </div>
              <div className="p-3 bg-white/[0.02] rounded-lg">
                <p className="text-[10px] text-slate-500">simulateValidation</p>
                <p className={`text-sm font-semibold mt-1 ${aaDemoResult.validation?.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {aaDemoResult.validation?.ok ? '通过' : '未通过'}
                </p>
                {!aaDemoResult.validation?.ok && (
                  <p className="text-[10px] text-slate-500 mt-1 break-all">{aaDemoResult.validation?.reason || '签名/证明尚未提供'}</p>
                )}
              </div>
            </div>
          )
        ) : (
          <p className="text-xs text-slate-500">点击按钮后，系统会调用 `/api/bundler/userop/build` 与 `/api/bundler/simulate`。</p>
        )}
      </div>

      {/* ERC-4337 Transaction Flow */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-2">ERC-4337 交易流程</h3>
        <p className="text-xs text-slate-500 mb-4">完整的 UserOperation 构建、ZK 证明生成与 Bundler 上链流程。</p>
        <div className="relative">
          {erc4337Flow.map((item, i) => (
            <div key={i} className="flex items-start gap-4 mb-4 last:mb-0">
              <div className="flex flex-col items-center">
                <div className="w-10 h-10 rounded-full bg-accent/10 border border-accent/30 flex items-center justify-center z-10">
                  <span className="material-icons-outlined text-accent text-lg">{item.icon}</span>
                </div>
                {i < erc4337Flow.length - 1 && <div className="w-px h-6 bg-white/[0.08]"></div>}
              </div>
              <div className="pt-2">
                <p className="text-sm font-medium">{item.step}. {item.label}</p>
                <p className="text-xs text-slate-500 mt-0.5">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ZK Proof Architecture */}
      <div className="glass-card">
        <h3 className="font-semibold mb-4">ZK-ECDSA 隐私架构</h3>
        <div className="grid grid-cols-3 gap-4">
          <div className="p-4 bg-white/[0.02] rounded-lg border border-accent/20">
            <span className="material-icons-outlined text-accent text-2xl mb-2">visibility_off</span>
            <h4 className="text-sm font-semibold">隐私所有权</h4>
            <p className="text-xs text-slate-500 mt-1">Owner 地址以 Pedersen Hash 形式存储在链上，真实身份不可见</p>
          </div>
          <div className="p-4 bg-white/[0.02] rounded-lg border border-cyan/20">
            <span className="material-icons-outlined text-cyan text-2xl mb-2">shield</span>
            <h4 className="text-sm font-semibold">隐匿社交恢复</h4>
            <p className="text-xs text-slate-500 mt-1">Guardian 地址 Hash 化存储，守护者之间互不知晓身份，防止串谋</p>
          </div>
          <div className="p-4 bg-white/[0.02] rounded-lg border border-emerald-500/20">
            <span className="material-icons-outlined text-emerald-400 text-2xl mb-2">volunteer_activism</span>
            <h4 className="text-sm font-semibold">隐私继承</h4>
            <p className="text-xs text-slate-500 mt-1">Beneficiary 通过 ZK 证明继承账户，无需暴露链上身份</p>
          </div>
        </div>
      </div>
    </div>
  );
}
