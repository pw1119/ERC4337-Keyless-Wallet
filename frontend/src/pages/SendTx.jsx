import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ethers } from 'ethers';
import { useAuth } from '../contexts/AuthContext';
import { useBlockchain } from '../contexts/BlockchainContext';
import { transactionAPI, walletAPI } from '../services/api';
import RealZkModal from '../components/RealZkModal';
import { consumeZkSignatureResult } from '../utils/zkFlow';

const TYPE_META = {
  transfer: { label: '转账', icon: 'send' },
  recovery: { label: '恢复', icon: 'health_and_safety' },
  inheritance: { label: '继承', icon: 'volunteer_activism' },
  contract_call: { label: '合约调用', icon: 'terminal' },
  deploy: { label: '部署', icon: 'rocket_launch' },
};

const STATUS_META = {
  pending: { label: '待签名', className: 'border-amber-500/20 bg-amber-500/10 text-amber-300' },
  submitted: { label: '已提交', className: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-300' },
  confirmed: { label: '已确认', className: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300' },
  failed: { label: '失败', className: 'border-rose-500/20 bg-rose-500/10 text-rose-300' },
};

const STEPS = [
  { label: '构建 UserOperation', icon: 'construction' },
  { label: 'MetaMask 签名', icon: 'draw' },
  { label: '生成 UltraPlonk 证明', icon: 'memory' },
  { label: '提交到 EntryPoint', icon: 'hub' },
];

export default function SendTx() {
  const { user } = useAuth();
  const {
    network,
    walletInstalled,
    walletAccount,
    walletBalance,
    walletChainMismatch,
    walletConnecting,
    connectMetaMask,
    switchToAppChain,
    sendNativeTransaction,
  } = useBlockchain();
  const [wallets, setWallets] = useState([]);
  const [mode, setMode] = useState('aa');
  const [form, setForm] = useState({
    wallet_id: '',
    to: '',
    amount: '',
    gas: 'standard',
    signature: '',
    transaction_id: '',
  });
  const [sending, setSending] = useState(false);
  const [step, setStep] = useState(0);
  const [txHash, setTxHash] = useState('');
  const [error, setError] = useState('');
  const [zkRequest, setZkRequest] = useState(null);
  const [recent, setRecent] = useState([]);

  const loadWallets = async () => {
    try {
      const res = await walletAPI.list();
      const list = res.data || [];
      setWallets(list);
      setForm(prev => ({ ...prev, wallet_id: prev.wallet_id || (list[0] ? String(list[0].id) : '') }));
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '钱包列表加载失败');
    }
  };

  const loadRecent = async () => {
    try {
      const res = await transactionAPI.list({ limit: 6 });
      setRecent(res.data?.list || []);
    } catch {
      setRecent([]);
    }
  };

  useEffect(() => {
    loadWallets();
    loadRecent();
  }, []);

  useEffect(() => {
    const result = consumeZkSignatureResult('send');
    if (!result?.signature) return;
    setForm(prev => ({
      ...prev,
      ...(result.businessPayload || {}),
      signature: result.signature,
      transaction_id: result.transactionId || result.transaction_id || prev.transaction_id,
    }));
    toast.success('ZK Signature 已回填，请再次提交完成链上操作');
  }, []);

  const currentWallet = wallets.find(wallet => String(wallet.id) === String(form.wallet_id));

  const resetAfterSuccess = (hash, message) => {
    setTxHash(hash || '');
    setStep(4);
    setForm(prev => ({ ...prev, transaction_id: '', signature: '' }));
    loadRecent();
    toast.success(message);
    setTimeout(() => {
      setSending(false);
      setStep(0);
    }, 2400);
  };

  const submitReal = async (signature) => {
    const res = await transactionAPI.send({
      wallet_id: Number(form.wallet_id),
      to_address: form.to,
      value: form.amount,
      gas_level: form.gas,
      paymasterAndData: form.paymasterAndData || undefined,
      transaction_id: zkRequest?.transactionId,
      signature,
    });
    return res.data;
  };

  const handleRealSuccess = (res) => {
    setZkRequest(null);
    const hash = res?.tx_hash || res?.submission?.txHash || '';
    resetAfterSuccess(hash, '真实 ZK 交易已提交到 EntryPoint');
  };

  const handleSend = async () => {
    setError('');
    setTxHash('');
    if (!form.to || !form.amount) {
      setError('请填写接收地址和金额');
      return;
    }
    if (mode === 'aa' && !form.wallet_id) {
      setError('请先创建或选择智能钱包');
      return;
    }

    if (mode === 'metamask') {
      if (!walletInstalled) {
        setError('请先安装 MetaMask 浏览器钱包');
        return;
      }
      try {
        setSending(true);
        setStep(1);
        if (!walletAccount) await connectMetaMask();
        if (walletChainMismatch) await switchToAppChain();
        setStep(2);
        const result = await sendNativeTransaction({ to: form.to, amount: form.amount, gasLevel: form.gas });
        resetAfterSuccess(result.hash, 'MetaMask 交易已发送');
      } catch (err) {
        const message = err?.message || 'MetaMask 交易失败';
        setError(message);
        toast.error(message);
        setSending(false);
        setStep(0);
      }
      return;
    }

    try {
      setSending(true);
      setStep(1);
      const res = await transactionAPI.send({
        wallet_id: Number(form.wallet_id),
        to_address: form.to,
        value: form.amount,
        sign_method: 'erc4337_zk',
        gas_level: form.gas,
        signature: form.signature || undefined,
        transaction_id: form.transaction_id || undefined,
      });
      const data = res.data || {};
      if (data.requiresSignature) {
        setStep(2);
        setSending(false);
        setZkRequest({
          title: '完成真实 ZK 转账',
          subtitle: 'MetaMask 对 UserOperation 签名，后端生成 UltraPlonk 证明后提交 EntryPoint。',
          circuitKey: data.circuitKey || 'ownership',
          userOpHash: data.userOpHash,
          identityCommitment: data.identityCommitment,
          transactionId: data.transaction_id,
          account: user?.eth_address,
          successMessage: '真实 ZK 转账已上链',
        });
        return;
      }
      resetAfterSuccess(data.tx_hash || '', res.message || '交易已提交，等待链上确认');
    } catch (err) {
      const message = err?.friendlyMessage || err?.message || 'ERC-4337 交易提交失败';
      setError(message);
      toast.error(message);
      setSending(false);
      setStep(0);
    }
  };

  return (
    <div className="animate-slide-up">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Transaction</p>
          <h2 className="page-title mt-1.5">发送交易</h2>
          <p className="page-subtitle max-w-2xl">
            在 ERC-4337 智能账户与 MetaMask 之间选择发送方式。真实账户会走 MetaMask 签名 → Pedersen 承诺校验 → UltraPlonk 证明 → 链上提交的完整 ZK 流程。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="chip">
            <span className="material-icons-outlined text-[15px] text-accent-light">memory</span>
            nargo 0.6
          </span>
          <span className="chip">
            <span className="material-icons-outlined text-[15px] text-cyan-300">verified_user</span>
            UltraPlonk
          </span>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { key: 'aa', title: 'ERC-4337 智能账户', desc: 'UserOperation + ZK ownership proof', icon: 'account_balance_wallet' },
              { key: 'metamask', title: 'MetaMask 直接发送', desc: '普通 ETH 转账，由浏览器钱包签名', icon: 'wallet' },
            ].map(item => (
              <button
                key={item.key}
                onClick={() => setMode(item.key)}
                className={`group flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
                  mode === item.key
                    ? 'border-accent/40 bg-accent/[0.07] shadow-glow'
                    : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12]'
                }`}
              >
                <div className={`icon-box ${mode === item.key ? 'border-accent/30 bg-accent/10 text-accent-light' : 'text-slate-500'}`}>
                  <span className="material-icons-outlined text-[20px]">{item.icon}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`text-[13.5px] font-semibold ${mode === item.key ? 'text-white' : 'text-slate-300'}`}>{item.title}</p>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">{item.desc}</p>
                </div>
                <span className={`material-icons-outlined text-[18px] ${mode === item.key ? 'text-accent-light' : 'text-slate-700'}`}>
                  {mode === item.key ? 'radio_button_checked' : 'radio_button_unchecked'}
                </span>
              </button>
            ))}
          </div>

          <div className="glass-card">
            <div className="flex items-center gap-3 border-b border-white/[0.06] pb-5">
              <div className="icon-box text-accent-light">
                <span className="material-icons-outlined text-[20px]">north_east</span>
              </div>
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-white">
                  从 {mode === 'aa' ? (currentWallet?.name || '智能账户') : 'MetaMask'}
                </p>
                <p className="truncate font-mono text-[11px] text-slate-500">
                  {mode === 'aa'
                    ? (currentWallet?.account_address || '请选择钱包')
                    : (walletAccount ? `${walletAccount.slice(0, 10)}…${walletAccount.slice(-6)}` : '未连接')}
                </p>
              </div>
              <div className="ml-auto text-right">
                <p className="text-[10px] uppercase tracking-wider text-slate-600">余额</p>
                <p className="font-display text-[15px] font-semibold text-white">
                  {mode === 'aa' ? 'EntryPoint 托管' : `${Number(walletBalance || 0).toFixed(4)} ETH`}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              {mode === 'aa' && (
                <div>
                  <label className="form-label">发送钱包</label>
                  <select className="form-input" value={form.wallet_id} onChange={e => setForm({ ...form, wallet_id: e.target.value })}>
                    {wallets.length === 0 && <option value="">暂无钱包</option>}
                    {wallets.map(wallet => (
                      <option key={wallet.id} value={wallet.id}>
                        {wallet.name} · {wallet.account_address ? `${wallet.account_address.slice(0, 8)}…${wallet.account_address.slice(-6)}` : '未部署'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="form-label">接收地址</label>
                <input
                  type="text"
                  className="form-input font-mono text-xs"
                  placeholder="0x…"
                  value={form.to}
                  onChange={e => setForm(prev => ({ ...prev, to: e.target.value, transaction_id: '' }))}
                />
              </div>

              <div>
                <label className="form-label">发送金额</label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.0001"
                    className="form-input pr-16 font-mono"
                    placeholder="0.00"
                    value={form.amount}
                    onChange={e => setForm(prev => ({ ...prev, amount: e.target.value, transaction_id: '' }))}
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500">ETH</span>
                </div>
              </div>

              <div>
                <label className="form-label">Gas 策略</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: 'slow', label: '经济', icon: 'eco' },
                    { key: 'standard', label: '标准', icon: 'bolt' },
                    { key: 'fast', label: '快速', icon: 'rocket_launch' },
                  ].map(level => (
                    <button
                      key={level.key}
                      onClick={() => setForm({ ...form, gas: level.key })}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-[12px] transition-all ${
                        form.gas === level.key
                          ? 'border-accent/40 bg-accent/10 text-accent-light'
                          : 'border-white/[0.06] bg-white/[0.02] text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <span className="material-icons-outlined text-[15px]">{level.icon}</span>
                      {level.label}
                    </button>
                  ))}
                </div>
              </div>

              {mode === 'metamask' && walletChainMismatch && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-[11px] text-amber-200">
                  <span className="material-icons-outlined text-[16px]">warning</span>
                  当前 MetaMask 网络与应用链不一致，请先切换到私链。
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-[11px] text-rose-200">
                  <span className="material-icons-outlined text-[16px]">error_outline</span>
                  {error}
                </div>
              )}

              {!sending ? (
                <button className="btn-primary w-full py-3.5 text-[14px]" onClick={handleSend}>
                  <span className="material-icons-outlined text-[19px]">
                    {mode === 'aa' ? 'bolt' : 'send'}
                  </span>
                  {mode === 'aa' ? '构建并签名交易' : 'MetaMask 发送'}
                </button>
              ) : (
                <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <p className="text-[12px] font-medium text-white">交易进度</p>
                    <span className="text-[10px] text-slate-600">{Math.min(step, 4)}/4</span>
                  </div>
                  <div className="space-y-2.5">
                    {STEPS.map((item, index) => (
                      <div key={item.label} className={`flex items-center gap-3 ${index < step ? 'opacity-100' : 'opacity-40'}`}>
                        <div className={`step-dot !h-8 !w-8 ${
                          index < step
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : index === step
                              ? 'border-accent/40 bg-accent/10 text-accent-light'
                              : 'border-white/[0.08] bg-white/[0.02] text-slate-600'
                        }`}>
                          {index < step ? (
                            <span className="material-icons-outlined text-[16px]">check</span>
                          ) : index === step ? (
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent-light border-t-transparent" />
                          ) : (
                            <span className="material-icons-outlined text-[16px]">{item.icon}</span>
                          )}
                        </div>
                        <span className="text-[12px] text-slate-300">{item.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="surface-card">
            <p className="section-title">交易摘要</p>
            <div className="mt-4 space-y-3">
              {[
                ['From', mode === 'aa' ? (currentWallet?.account_address || '—') : (walletAccount || '—')],
                ['To', form.to || '—'],
                ['Amount', form.amount ? `${form.amount} ETH` : '—'],
                ['Network', `Geth · ${network?.chainId || '887766'}`],
                ['Fee', mode === 'aa' ? 'Paymaster / EntryPoint' : 'MetaMask 估算'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <span className="text-[11px] text-slate-600">{label}</span>
                  <span className="max-w-[220px] break-all text-right font-mono text-[11px] text-slate-300">{value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="surface-card">
            <div className="flex items-center gap-2">
              <span className="material-icons-outlined text-[18px] text-accent-light">verified_user</span>
              <p className="text-[13px] font-medium text-white">真实 ZK 流程</p>
            </div>
            <div className="mt-3 space-y-2.5">
              {[
                ['1', 'MetaMask personal_sign 对 userOpHash 签名'],
                ['2', '后端校验 Pedersen 身份承诺'],
                ['3', 'nargo 0.6 生成 UltraPlonk proof'],
                ['4', 'EntryPoint + 真实 verifier 校验上链'],
              ].map(([index, text]) => (
                <div key={index} className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-[10px] font-semibold text-slate-500">
                    {index}
                  </span>
                  <p className="text-[11px] leading-5 text-slate-500">{text}</p>
                </div>
              ))}
            </div>
          </div>

          {txHash && (
            <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-4">
              <div className="flex items-center gap-2">
                <span className="material-icons-outlined text-[18px] text-emerald-400">check_circle</span>
                <p className="text-[12px] font-medium text-emerald-200">交易已提交</p>
              </div>
              <p className="mt-2 break-all font-mono text-[10px] text-emerald-300/80">{txHash}</p>
            </div>
          )}
        </div>
      </div>

      <div className="glass-card mt-6 !p-0">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div>
            <p className="section-title">最近交易</p>
            <p className="mt-0.5 text-[11px] text-slate-600">最近 6 条 ERC-4337 交易记录</p>
          </div>
          <button className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={loadRecent}>
            <span className="material-icons-outlined text-[15px]">refresh</span>
            刷新
          </button>
        </div>
        {recent.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12">
            <span className="material-icons-outlined text-4xl text-slate-700">receipt_long</span>
            <p className="text-xs text-slate-600">暂无交易记录</p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {recent.map(tx => {
              const type = TYPE_META[tx.tx_type] || TYPE_META.transfer;
              const status = STATUS_META[tx.status] || STATUS_META.pending;
              return (
                <div key={tx.id} className="flex items-center gap-4 px-6 py-3.5 transition-colors hover:bg-white/[0.02]">
                  <div className="icon-box !h-9 !w-9 text-slate-400">
                    <span className="material-icons-outlined text-[17px]">{type.icon}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-medium text-slate-200">
                      {type.label} · {tx.to_address ? `${tx.to_address.slice(0, 8)}…${tx.to_address.slice(-6)}` : '—'}
                    </p>
                    <p className="mt-0.5 text-[10.5px] text-slate-600">
                      {tx.created_at ? new Date(tx.created_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                      {tx.tx_hash ? ` · ${tx.tx_hash.slice(0, 10)}…` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-[12px] text-slate-200">
                      {ethers.formatEther(BigInt(tx.value_wei || '0'))} ETH
                    </p>
                    <span className={`badge mt-1 !px-2 !py-0.5 !text-[10px] ${status.className}`}>{status.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <RealZkModal
        open={Boolean(zkRequest)}
        request={zkRequest}
        onClose={() => {
          setZkRequest(null);
          setSending(false);
          setStep(0);
        }}
        onSubmit={submitReal}
        onSuccess={handleRealSuccess}
      />
    </div>
  );
}
