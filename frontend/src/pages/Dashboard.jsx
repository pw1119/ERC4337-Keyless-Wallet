import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useBlockchain } from '../contexts/BlockchainContext';
import { dashboardAPI, recoveryAPI, securityAPI } from '../services/api';
import ConfirmModal from '../components/ConfirmModal';
import RealZkModal from '../components/RealZkModal';

const PALETTES = {
  purple: { icon: 'border-accent/20 bg-accent/10 text-accent-light', bar: 'from-accent/60' },
  cyan: { icon: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-300', bar: 'from-cyan-500/60' },
  green: { icon: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300', bar: 'from-emerald-500/60' },
  orange: { icon: 'border-amber-500/20 bg-amber-500/10 text-amber-300', bar: 'from-amber-500/60' },
};

function StatCard({ icon, label, value, change, gradient }) {
  const palette = PALETTES[gradient] || PALETTES.purple;
  return (
    <div className="stat-card">
      <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r ${palette.bar} to-transparent`} />
      <div className="flex items-start gap-3">
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${palette.icon}`}>
          <span className="material-icons-outlined text-[20px]">{icon}</span>
        </div>
        <div className="min-w-0">
          <p className="text-[11px] text-slate-500">{label}</p>
          <p className="stat-value mt-1 truncate">{value}</p>
          {change && <p className="mt-1 text-[10px] text-slate-600">{change}</p>}
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { network, blockNumber, gasPrice, connected } = useBlockchain();
  const [data, setData] = useState(null);
  const [security, setSecurity] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState('');
  const [confirmApprove, setConfirmApprove] = useState(null);
  const [zkRequest, setZkRequest] = useState(null);

  const loadDashboard = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const dashboardRes = await dashboardAPI.getData();
      setData(dashboardRes.data);
      if (user?.role === 'owner') {
        const securityRes = await securityAPI.getScore();
        setSecurity(securityRes.data);
      }
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '仪表盘数据加载失败');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleApproveRecovery = async () => {
    if (!confirmApprove) return;
    setActionLoading(`approve-${confirmApprove.id}`);
    try {
      const res = await recoveryAPI.approve(confirmApprove.id);
      if (res.data?.requiresSignature) {
        const proposal = confirmApprove;
        setZkRequest({
          title: '签名并批准恢复',
          subtitle: '守护者使用 MetaMask 对批准 UserOperation 签名并生成恢复证明。',
          circuitKey: res.data.circuitKey || 'recovery',
          userOpHash: res.data.userOpHash,
          identityCommitment: res.data.identityCommitment,
          guardianCommitment: res.data.guardianCommitment,
          newOwnerHash: res.data.newOwnerHash || proposal.new_owner_hash,
          account: user?.eth_address,
          successMessage: '恢复提案已批准',
          context: { kind: 'approve', proposalId: proposal.id },
        });
        setConfirmApprove(null);
        return;
      }
      toast.success(res.message || '恢复提案已批准');
      setConfirmApprove(null);
      await loadDashboard(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '批准恢复失败');
    } finally {
      setActionLoading('');
    }
  };

  const isZeroAddress = (address) => !address || address === `0x${'0'.repeat(40)}`;
  const formatAddress = (address) => isZeroAddress(address) ? '未部署' : `${address.slice(0, 10)}...${address.slice(-6)}`;
  const primaryWallet = data?.wallets?.find(w => !isZeroAddress(w.account_address));
  const hour = new Date().getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const dateLabel = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

  if (loading) {
    return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin"></div></div>;
  }

  // Owner Dashboard
  if (user?.role === 'owner') {
    return (
      <div className="animate-slide-up">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Overview · {dateLabel}</p>
            <h2 className="page-title mt-1.5">{greeting}，{user?.username}</h2>
            <p className="page-subtitle">你的无私钥智能账户、ZK 证明与链上安全状态。</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="badge">
              <span className={`badge-dot ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              Chain {network?.chainId || '887766'}
            </span>
            <button className="btn-outline h-10 text-xs" onClick={() => loadDashboard()} disabled={loading}>
              <span className="material-icons-outlined text-[16px]">refresh</span>
              刷新
            </button>
          </div>
        </div>

        <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon="account_balance" label="总资产" value={`${data?.stats?.total_balance || '0'} ETH`} gradient="purple" />
          <StatCard icon="account_balance_wallet" label="钱包数" value={data?.stats?.wallet_count || 0} gradient="cyan" />
          <StatCard icon="receipt_long" label="交易数" value={data?.stats?.tx_count || 0} gradient="green" />
          <StatCard icon="verified_user" label="ZK 证明" value={data?.stats?.proof_count || 0} gradient="orange" />
        </div>

        {(data?.stats?.wallet_count || 0) === 0 && (
          <div className="glass-card mb-6 border border-accent/20 bg-accent/5">
            <div className="flex items-start justify-between gap-6">
              <div>
                <p className="text-sm font-semibold">开始使用 AnonAA</p>
                <p className="text-xs text-slate-500 mt-2">按下面三步完成无私钥智能钱包的初始化、隐私证明和首次交易。</p>
              </div>
              <Link to="/wallet" className="btn-primary text-xs"><span className="material-icons-outlined text-sm">add</span>创建钱包</Link>
            </div>
            <div className="grid grid-cols-3 gap-3 mt-5">
              {[
                { icon: 'account_balance_wallet', title: '1. 创建智能钱包', desc: '配置 Owner Hash、守护者阈值和受益人' },
                { icon: 'verified_user', title: '2. 生成 ZK 证明', desc: '进入证明中心生成所有权或恢复/继承证明' },
                { icon: 'send', title: '3. 发送交易', desc: '使用 ERC-4337 页面提交 UserOperation' },
              ].map(item => (
                <div key={item.title} className="p-4 bg-white/[0.02] rounded-xl border border-white/[0.04]">
                  <span className="material-icons-outlined text-accent mb-3">{item.icon}</span>
                  <p className="text-sm font-semibold">{item.title}</p>
                  <p className="text-xs text-slate-500 mt-2 leading-5">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2 glass-card">
            <h3 className="section-title mb-4">最近交易</h3>
            {data?.recent_transactions?.length > 0 ? (
              <div className="space-y-2">
                {data.recent_transactions.slice(0, 5).map(tx => (
                  <div key={tx.id} className="flex items-center justify-between py-2 border-b border-white/[0.04]">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${tx.tx_type === 'transfer' ? 'bg-red-500/10 text-red-400' : 'bg-accent/10 text-accent'}`}>
                        <span className="material-icons-outlined text-sm">{tx.tx_type === 'transfer' ? 'arrow_upward' : 'memory'}</span>
                      </div>
                      <div>
                        <p className="text-sm font-medium">{tx.tx_type}</p>
                        <p className="text-xs text-slate-500 font-mono">{tx.to_address?.slice(0, 10)}...</p>
                      </div>
                    </div>
                    <span className={`text-sm font-medium ${tx.status === 'confirmed' ? 'text-emerald-400' : 'text-amber-400'}`}>{tx.status}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500 text-sm text-center py-8">暂无交易记录</p>
            )}
          </div>

          <div className="glass-card">
            <h3 className="section-title mb-4">安全概览</h3>
            <div className="text-center py-4">
              <div className="text-4xl font-bold bg-gradient-to-r from-accent to-cyan bg-clip-text text-transparent">{security?.score ?? '—'}</div>
              <p className="text-xs text-slate-500 mt-1">安全评分</p>
            </div>
            <div className="space-y-2 mt-4">
              {security?.checks?.length > 0 ? security.checks.slice(0, 4).map(check => (
                <div key={check.name} className="flex items-center gap-2 text-xs">
                  <span className={`material-icons-outlined text-sm ${check.status === 'pass' ? 'text-emerald-400' : 'text-amber-400'}`}>{check.status === 'pass' ? 'check_circle' : 'warning'}</span>
                  <span className="text-slate-400">{check.detail}</span>
                </div>
              )) : (
                <p className="text-xs text-slate-500 text-center py-3">暂无安全评分数据</p>
              )}
            </div>
          </div>
        </div>

        {/* Chain Info */}
        <div className="glass-card mt-6">
          <h3 className="section-title mb-4">区块链状态</h3>
          <div className="grid grid-cols-4 gap-4">
            <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500">网络</p>
              <p className="text-sm font-semibold mt-1 flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`}></span>
                {network?.name === 'unknown' ? `Geth 私链 (${network.chainId})` : (network?.name || '—')}
              </p>
            </div>
            <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500">区块高度</p>
              <p className="text-sm font-mono font-semibold mt-1">#{blockNumber?.toLocaleString() || '—'}</p>
            </div>
            <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500">Gas Price</p>
              <p className="text-sm font-mono font-semibold mt-1">{gasPrice?.gasPrice || '—'} Gwei</p>
            </div>
            <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500">智能账户</p>
              <p className="text-xs font-mono text-emerald-400 mt-1 truncate">{formatAddress(primaryWallet?.account_address)}</p>
              <p className="text-[10px] text-slate-500">{primaryWallet ? `${primaryWallet.balance || '0'} ETH | 阈值: ${primaryWallet.recovery_threshold || '—'}` : '请先创建智能钱包'}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Guardian Dashboard
  if (user?.role === 'guardian') {
    return (
      <>
        <div className="animate-slide-up">
          <div className="mb-7">
            <p className="eyebrow">Guardian Console</p>
            <h2 className="page-title mt-1.5">守护者仪表盘</h2>
            <p className="page-subtitle">守护钱包的恢复提案与审批进度。</p>
          </div>
          <div className="grid grid-cols-2 gap-4 mb-6">
            <StatCard icon="shield" label="守护钱包数" value={data?.stats?.guarding_count || 0} gradient="cyan" />
            <StatCard icon="how_to_vote" label="待审批提案" value={data?.stats?.active_proposals || 0} gradient="orange" />
          </div>

          <div className="glass-card">
            <h3 className="section-title mb-4">待审批的恢复提案</h3>
            {data?.pending_proposals?.length > 0 ? (
              <div className="space-y-3">
                {data.pending_proposals.map(p => (
                  <div key={p.id} className="flex items-center justify-between p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                    <div>
                      <p className="font-medium text-sm">{p.wallet_name}</p>
                      <p className="text-xs text-slate-500 mt-1">新 Owner: {p.new_owner_hash?.slice(0, 16)}...</p>
                      <p className="text-xs text-slate-500">进度: {p.approval_count}/{p.threshold_required}</p>
                    </div>
                    <button className="btn-primary text-xs !px-4" onClick={() => setConfirmApprove(p)} disabled={!!actionLoading}>批准</button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 space-y-3">
                <p className="text-slate-500 text-sm">暂无待审批提案</p>
                <div className="p-4 rounded-lg border border-white/[0.06] bg-white/[0.02] text-left max-w-md mx-auto">
                  <p className="text-xs text-slate-400">你尚未被添加为任何钱包的守护者，或当前没有活跃的恢复提案。</p>
                  <p className="text-xs text-slate-500 mt-2">请联系钱包 Owner 将你的 Guardian Hash 添加为守护者。注册时填写的 ETH 地址生成的哈希即为你的链上身份。</p>
                </div>
              </div>
            )}
          </div>
        </div>
        <ConfirmModal
          open={!!confirmApprove}
          title="确认批准恢复提案"
          description="批准后会增加该提案的恢复票数。达到阈值时，钱包 Owner 身份将被更新。"
          warning="这是敏感操作，请确认你信任该恢复请求。"
          details={[
            { label: '钱包', value: confirmApprove?.wallet_name },
            { label: '新 Owner Hash', value: confirmApprove?.new_owner_hash },
            { label: '当前进度', value: confirmApprove ? `${confirmApprove.approval_count}/${confirmApprove.threshold_required}` : '' },
          ]}
          confirmLabel="批准恢复"
          requireText="批准"
          loading={actionLoading === `approve-${confirmApprove?.id}`}
          onCancel={() => setConfirmApprove(null)}
          onConfirm={handleApproveRecovery}
        />

        <RealZkModal
          open={Boolean(zkRequest)}
          request={zkRequest}
          onClose={() => setZkRequest(null)}
          onSubmit={async (signature) => {
            const context = zkRequest?.context || {};
            const res = await recoveryAPI.approve(context.proposalId, { signature });
            return res.data;
          }}
          onSuccess={() => {
            setZkRequest(null);
            loadDashboard(false);
          }}
        />
      </>
    );
  }

  // Beneficiary Dashboard
  return (
    <div className="animate-slide-up">
      <div className="mb-7">
        <p className="eyebrow">Beneficiary Console</p>
        <h2 className="page-title mt-1.5">受益人仪表盘</h2>
        <p className="page-subtitle">关联钱包与继承提案状态。</p>
      </div>
      <div className="grid grid-cols-2 gap-4 mb-6">
        <StatCard icon="volunteer_activism" label="关联钱包" value={data?.stats?.linked_wallets || 0} gradient="green" />
        <StatCard icon="pending_actions" label="活跃提案" value={data?.stats?.active_proposals || 0} gradient="purple" />
      </div>

      <div className="glass-card">
        <h3 className="font-semibold mb-4">关联的钱包</h3>
        {data?.linked_wallets?.length > 0 ? (
          <div className="space-y-3">
            {data.linked_wallets.map(w => (
              <div key={w.id} className="flex items-center justify-between p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                <div>
                  <p className="font-medium text-sm">{w.wallet_name}</p>
                  <p className="text-xs text-slate-500 font-mono mt-1">{w.account_address?.slice(0, 20)}...</p>
                  <p className="text-xs text-slate-500">等待期: {Math.round(w.pending_period / 86400)} 天</p>
                </div>
                <span className="text-xs text-emerald-400">活跃</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 space-y-3">
                <p className="text-slate-500 text-sm">暂无关联钱包</p>
                <div className="p-4 rounded-lg border border-white/[0.06] bg-white/[0.02] text-left max-w-md mx-auto">
                  <p className="text-xs text-slate-400">你尚未被添加为任何钱包的受益人。</p>
                  <p className="text-xs text-slate-500 mt-2">请联系钱包 Owner 将你的 Beneficiary Hash 添加为受益人。注册时填写的 ETH 地址生成的哈希即为你的链上身份。</p>
                </div>
              </div>
        )}
      </div>
    </div>
  );
}
