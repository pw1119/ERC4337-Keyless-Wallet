import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { walletAPI } from '../services/api';
import { sendContractTx } from '../services/metamask';
import { useBlockchain } from '../contexts/BlockchainContext';
import CreateWalletModal from '../components/CreateWalletModal';

const ZERO_ADDRESS = '0x' + '0'.repeat(40);

export default function Wallet() {
  const {
    getBalance,
    getAccountState,
    walletInstalled,
    walletAccount,
    walletBalance,
    walletChainMismatch,
    walletConnecting,
    network,
    connectMetaMask,
    switchToAppChain,
  } = useBlockchain();
  const [wallets, setWallets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [chainData, setChainData] = useState({});
  const [deploying, setDeploying] = useState(null);

  const loadWallets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await walletAPI.list();
      const list = res.data || [];
      setWallets(list);
      const entries = await Promise.all(
        list
          .filter(w => w.account_address)
          .map(async (w) => {
            const [balance, state] = await Promise.all([
              getBalance(w.account_address),
              getAccountState(w.account_address),
            ]);
            return [w.id, { balance, state }];
          })
      );
      setChainData(Object.fromEntries(entries));
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '钱包列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [getBalance, getAccountState]);

  useEffect(() => {
    loadWallets();
  }, [loadWallets]);

  const handleCreateWallet = async (payload) => {
    setCreating(true);
    try {
      const { guardians, beneficiaries, ...walletPayload } = payload;
      const walletRes = await walletAPI.create(walletPayload);
      const wallet = walletRes.data;
      // 串行提交：每个角色变更都是一笔 UserOperation，并发会复用同一个 nonce。
      for (const item of guardians) {
        await walletAPI.addGuardian(wallet.id, item);
      }
      for (const item of beneficiaries) {
        await walletAPI.addBeneficiary(wallet.id, item);
      }
      toast.success('钱包配置已创建');
      setCreateOpen(false);
      await loadWallets();
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '创建钱包失败');
    } finally {
      setCreating(false);
    }
  };

  const handleDeploy = async (wallet) => {
    if (!walletInstalled) {
      toast.error('请先安装 MetaMask 浏览器钱包');
      return;
    }
    setDeploying(wallet.id);
    try {
      if (!walletAccount) await connectMetaMask();
      if (walletChainMismatch) await switchToAppChain();
      const prepared = await walletAPI.prepareDeploy(wallet.id);
      const { factory, calldata, accountAddress } = prepared.data;
      const { hash } = await sendContractTx({ to: factory, data: calldata });
      const confirmed = await walletAPI.confirmDeploy(wallet.id, { txHash: hash, accountAddress });
      toast.success(confirmed.message || '智能账户已部署并绑定');
      await loadWallets();
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '部署智能账户失败');
    } finally {
      setDeploying(null);
    }
  };

  const cardStyles = [
    'from-[#2D1B69] via-[#1A0B3E] to-[#0F1A3E] border-accent/30',
    'from-[#0B2E4E] via-[#0A1929] to-secondary border-cyan/20',
    'from-[#1A2E1A] via-[#0D1A0D] to-secondary border-emerald-500/20',
  ];

  return (
    <div className="animate-slide-up">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Smart Accounts</p>
          <h2 className="page-title mt-1.5">钱包管理</h2>
          <p className="page-subtitle max-w-xl">创建、查看并按角色管理 ERC-4337 智能账户与链上身份。</p>
        </div>
        <div className="flex items-center gap-2">
          {walletInstalled && walletChainMismatch && (
            <button className="btn-outline" onClick={switchToAppChain}>
              <span className="material-icons-outlined text-sm">sync</span>切换私链
            </button>
          )}
          <button className="btn-primary" onClick={connectMetaMask} disabled={!walletInstalled || walletConnecting} title={!walletInstalled ? '请先安装 MetaMask 浏览器扩展' : ''}>
            <span className="material-icons-outlined text-sm">account_balance_wallet</span>
            {!walletInstalled ? '未检测到 MetaMask' : walletAccount ? '已连接 MetaMask' : (walletConnecting ? '连接中...' : '连接 MetaMask')}
          </button>
          <button className="btn-primary" onClick={() => setCreateOpen(true)}>
            <span className="material-icons-outlined text-sm">add</span>创建智能钱包
          </button>
        </div>
      </div>

      <div className="glass-card mb-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">浏览器钱包</p>
            <p className="text-xs text-slate-500 mt-1">
              {walletInstalled ? '上链相关操作将通过 MetaMask 发起签名与确认' : '未检测到 MetaMask 扩展'}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">当前账户</p>
            <p className="text-xs font-mono text-slate-300 mt-1">
              {walletAccount ? `${walletAccount.slice(0, 10)}...${walletAccount.slice(-6)}` : '未连接'}
            </p>
            <p className="text-sm font-semibold text-emerald-400 mt-1">{Number(walletBalance || 0).toFixed(4)} ETH</p>
          </div>
        </div>
        {walletInstalled && walletChainMismatch && (
          <div className="mt-4 p-3 rounded-lg border border-amber-500/20 bg-amber-500/10 text-xs text-amber-300">
            MetaMask 当前网络与应用私链不一致，请切换到 Chain ID {network?.chainId || import.meta.env.VITE_APP_CHAIN_ID || 887766}。
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin"></div></div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {walletInstalled && (
            <div className="rounded-2xl p-6 bg-gradient-to-br from-[#6C2BD9] via-[#3B1D6B] to-[#1A103E] border border-accent/30 relative overflow-hidden">
              <div className="flex items-center justify-between mb-5">
                <span className="material-icons-outlined text-3xl text-white/30">account_balance_wallet</span>
                <span className="text-[10px] uppercase tracking-wider text-slate-400">MetaMask</span>
              </div>
              <p className="text-xs text-slate-500">浏览器钱包余额</p>
              <p className="stat-value">{Number(walletBalance || 0).toFixed(4)} ETH</p>
              <p className="text-xs text-slate-400 font-mono mt-3">{walletAccount ? `${walletAccount.slice(0, 10)}...${walletAccount.slice(-6)}` : '未连接账户'}</p>
              <div className="flex items-center justify-between mt-4">
                <span className="text-sm font-semibold">MetaMask 主账户</span>
                <div className="flex gap-1">
                  <span className="text-[9px] px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 font-semibold">BROWSER</span>
                  {walletAccount && <span className="text-[9px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-semibold">CONNECTED</span>}
                </div>
              </div>
            </div>
          )}
          {wallets.length > 0 ? wallets.map((w, i) => (
            <div key={w.id} className={`rounded-2xl p-6 bg-gradient-to-br ${cardStyles[i % 3]} border relative overflow-hidden cursor-pointer hover:-translate-y-2 transition-all group`}>
              <div className="flex items-center justify-between mb-5">
                <span className="material-icons-outlined text-3xl text-white/30">credit_card</span>
                <span className="text-[10px] uppercase tracking-wider text-slate-500">{w.wallet_type}</span>
              </div>
              <p className="text-xs text-slate-500">余额 {chainData[w.id]?.balance ? '(链上)' : ''}</p>
              <p className="stat-value">{chainData[w.id]?.balance ? Number(chainData[w.id].balance).toFixed(4) : (w.balance || '0')} ETH</p>
              <p className="text-xs text-slate-400 font-mono mt-3">{w.account_address?.slice(0, 10)}...{w.account_address?.slice(-6)}</p>
              <div className="flex items-center justify-between mt-4">
                <span className="text-sm font-semibold">{w.name}</span>
                <div className="flex gap-1">
                  {chainData[w.id]?.state?.ownerHash && <span className="text-[9px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-semibold">ON-CHAIN</span>}
                  {w.wallet_type === 'erc4337' && <span className="text-[9px] px-2 py-0.5 rounded bg-accent/20 text-accent font-semibold">ZK</span>}
                </div>
              </div>
              {w.wallet_type === 'erc4337' && (!w.account_address || w.account_address.toLowerCase() === ZERO_ADDRESS) && (
                <button
                  type="button"
                  className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 py-2 text-[11px] font-medium text-white transition hover:bg-white/20 disabled:opacity-50"
                  onClick={(event) => { event.stopPropagation(); handleDeploy(w); }}
                  disabled={deploying === w.id}
                >
                  <span className={`material-icons-outlined text-[15px] ${deploying === w.id ? 'animate-spin' : ''}`}>
                    {deploying === w.id ? 'sync' : 'rocket_launch'}
                  </span>
                  {deploying === w.id ? '部署中…' : '部署到链上'}
                </button>
              )}
              {w.wallet_type === 'erc4337' && w.account_address && w.account_address.toLowerCase() !== ZERO_ADDRESS && (
                <div className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/20 bg-emerald-500/10 py-2 text-[11px] font-medium text-emerald-300">
                  <span className="material-icons-outlined text-[15px]">verified</span>
                  链上部署完成
                </div>
              )}
            </div>
          )) : (
            <div className="md:col-span-2 xl:col-span-3 rounded-2xl p-10 border-2 border-dashed border-white/[0.08] flex flex-col items-center justify-center gap-4 text-center">
              <span className="material-icons-outlined text-5xl text-slate-600">add_circle_outline</span>
              <div>
                <p className="text-lg font-semibold">创建你的第一个智能钱包</p>
                <p className="text-sm text-slate-500 mt-2">配置 Owner Hash、守护者阈值与继承受益人后，即可进入 ERC-4337/ZK 账户使用流程。</p>
              </div>
              <button className="btn-primary" onClick={() => setCreateOpen(true)}>
                <span className="material-icons-outlined text-sm">add</span>开始创建
              </button>
            </div>
          )}
        </div>
      )}
      <CreateWalletModal
        open={createOpen}
        loading={creating}
        onCancel={() => setCreateOpen(false)}
        onCreate={handleCreateWallet}
      />
    </div>
  );
}
