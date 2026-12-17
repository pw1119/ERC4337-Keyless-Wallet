import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { recoveryAPI, walletAPI } from '../services/api';
import ConfirmModal from '../components/ConfirmModal';
import RealZkModal from '../components/RealZkModal';
import { consumeZkSignatureResult } from '../utils/zkFlow';

export default function Recovery() {
  const { user } = useAuth();
  const [proposals, setProposals] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState('');
  const [proposalOpen, setProposalOpen] = useState(false);
  const [guardianOpen, setGuardianOpen] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(null);
  const [confirmExecute, setConfirmExecute] = useState(null);
  const [actionSignatures, setActionSignatures] = useState({});
  const [zkRequest, setZkRequest] = useState(null);
  const [proposeProposalId, setProposeProposalId] = useState(null);
  const [proposeUserOp, setProposeUserOp] = useState(null);
  const [proposalForm, setProposalForm] = useState({ wallet_id: '', new_owner_hash: '', deadline_hours: 72 });
  const [guardianForm, setGuardianForm] = useState({ wallet_id: '', alias: '', guardian_hash: '' });

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const proposalRes = await recoveryAPI.getProposals();
      setProposals(proposalRes.data || []);
      if (user?.role === 'owner') {
        const walletRes = await walletAPI.list();
        const detailRes = await Promise.all((walletRes.data || []).map(w => walletAPI.get(w.id)));
        const nextWallets = detailRes.map(res => res.data);
        setWallets(nextWallets);
        if (nextWallets.length > 0) {
          setProposalForm(prev => ({ ...prev, wallet_id: prev.wallet_id || String(nextWallets[0].id) }));
          setGuardianForm(prev => ({ ...prev, wallet_id: prev.wallet_id || String(nextWallets[0].id) }));
        }
      } else if (user?.role === 'guardian') {
        const guardianshipRes = await recoveryAPI.getGuardianships();
        const nextWallets = (guardianshipRes.data || []).map(item => ({
          id: item.wallet_id,
          name: item.wallet_name,
          account_address: item.account_address,
        }));
        setWallets(nextWallets);
        if (nextWallets.length > 0) {
          setProposalForm(prev => ({ ...prev, wallet_id: prev.wallet_id || String(nextWallets[0].id) }));
        }
      }
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '恢复数据加载失败');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const result = consumeZkSignatureResult('recovery-approve')
      || consumeZkSignatureResult('recovery-execute')
      || consumeZkSignatureResult('recovery-propose');
    if (!result?.signature) return;
    if (result.source === 'recovery-propose') {
      setActionSignatures(prev => ({ ...prev, propose: result.signature }));
      setProposeProposalId(result.proposalId || null);
      setProposeUserOp(result.userOp || null);
      setProposalForm(prev => ({
        ...prev,
        wallet_id: result.walletId ? String(result.walletId) : prev.wallet_id,
        new_owner_hash: result.newOwnerHash || prev.new_owner_hash,
      }));
      toast.success('恢复提案的 ZK 签名已回填，请再次点击“提交提案”完成链上提交');
      return;
    }
    const key = `${result.source === 'recovery-approve' ? 'approve' : 'execute'}-${result.proposalId}`;
    setActionSignatures(prev => ({ ...prev, [key]: result.signature }));
    toast.success('ZK Signature 已自动填充，请再次确认提交链上操作');
  }, []);

  const guardians = wallets.flatMap(wallet => (wallet.guardians || [])
    .filter(guardian => guardian.status === 'active')
    .map(guardian => ({ ...guardian, wallet_name: wallet.name, threshold: wallet.recovery_threshold })));
  const selectedWallet = wallets.find(wallet => String(wallet.id) === String(guardianForm.wallet_id)) || wallets[0];

  const isTimelockReady = (proposal) => proposal?.execution_time && new Date() >= new Date(proposal.execution_time);

  const timelockText = (proposal) => {
    if (!proposal?.execution_time) return '等待链上 Timelock';
    const diff = new Date(proposal.execution_time).getTime() - Date.now();
    if (diff <= 0) return 'Timelock 已到期，可执行';
    const minutes = Math.ceil(diff / 60000);
    return `可执行时间: ${new Date(proposal.execution_time).toLocaleString()}（约 ${minutes} 分钟后）`;
  };

  const handlePropose = async () => {
    setActionLoading('propose');
    try {
      const signature = actionSignatures.propose || undefined;
      const res = await recoveryAPI.propose({
        wallet_id: Number(proposalForm.wallet_id),
        new_owner_hash: proposalForm.new_owner_hash,
        deadline_hours: Number(proposalForm.deadline_hours),
        proposal_id: proposeProposalId || undefined,
        signature,
        userOp: proposeUserOp || undefined,
      });
      if (res.data?.requiresSignature) {
        const data = res.data;
        setZkRequest({
          title: '签名并上链恢复提案',
          subtitle: 'MetaMask 对恢复提案 UserOperation 签名，后端生成 UltraPlonk 证明后提交链上。',
          circuitKey: data.circuitKey || 'recovery',
          userOpHash: data.userOpHash,
          identityCommitment: data.identityCommitment,
          guardianCommitment: data.guardianCommitment,
          newOwnerHash: data.newOwnerHash || proposalForm.new_owner_hash,
          account: user?.eth_address,
          successMessage: '恢复提案已提交链上',
          context: {
            kind: 'propose',
            proposalId: data.proposal_id,
            walletId: proposalForm.wallet_id,
            newOwnerHash: proposalForm.new_owner_hash,
            deadlineHours: proposalForm.deadline_hours,
            userOp: data.userOp,
          },
        });
        setProposalOpen(false);
        return;
      }
      toast.success(res.message || '恢复提案已发起');
      setProposalOpen(false);
      setProposalForm(prev => ({ ...prev, new_owner_hash: '' }));
      setActionSignatures(prev => ({ ...prev, propose: '' }));
      setProposeProposalId(null);
      setProposeUserOp(null);
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '发起恢复失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleAddGuardian = async () => {
    setActionLoading('guardian');
    try {
      const res = await walletAPI.addGuardian(guardianForm.wallet_id, {
        alias: guardianForm.alias,
        guardian_hash: guardianForm.guardian_hash,
      });
      if (res.data?.requiresSignature) {
        const wallet = wallets.find(item => String(item.id) === String(guardianForm.wallet_id));
        setZkRequest({
          title: '签名并添加守护者',
          subtitle: 'Owner 使用 MetaMask 签名，链上 setGuardian 完成守护者授权。',
          circuitKey: 'ownership',
          userOpHash: res.data.userOpHash,
          identityCommitment: wallet?.owner_hash,
          account: user?.eth_address,
          successMessage: '守护者已添加并上链',
          context: {
            kind: 'add-guardian',
            walletId: guardianForm.wallet_id,
            guardianHash: guardianForm.guardian_hash,
            alias: guardianForm.alias,
            userOp: res.data.userOp,
          },
        });
        setGuardianOpen(false);
        return;
      }
      toast.success(res.message || '守护者已添加');
      setGuardianOpen(false);
      setGuardianForm(prev => ({ ...prev, alias: '', guardian_hash: '' }));
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '添加守护者失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleRemoveGuardian = async (guardian) => {
    if (!window.confirm(`确定移除守护者 ${guardian.alias || guardian.guardian_hash?.slice(0, 12)} 吗？`)) return;
    setActionLoading(`remove-guardian-${guardian.id}`);
    try {
      const res = await walletAPI.removeGuardian(guardian.wallet_id, guardian.id);
      if (res.data?.requiresSignature) {
        const wallet = wallets.find(item => String(item.id) === String(guardian.wallet_id));
        setZkRequest({
          title: '签名并移除守护者',
          subtitle: 'Owner 使用 MetaMask 签名，链上 removeGuardian 撤销守护者权限。',
          circuitKey: 'ownership',
          userOpHash: res.data.userOpHash,
          identityCommitment: wallet?.owner_hash,
          account: user?.eth_address,
          successMessage: '守护者已移除',
          context: {
            kind: 'remove-guardian',
            walletId: guardian.wallet_id,
            guardianId: guardian.id,
            userOp: res.data.userOp,
          },
        });
        return;
      }
      toast.success(res.message || '守护者已移除');
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '移除守护者失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleApprove = async () => {
    if (!confirmApprove) return;
    setActionLoading(`approve-${confirmApprove.id}`);
    try {
      const signature = actionSignatures[`approve-${confirmApprove.id}`] || undefined;
      const res = await recoveryAPI.approve(confirmApprove.id, { signature });
      if (res.data?.requiresSignature) {
        const proposal = confirmApprove;
        const data = res.data;
        setZkRequest({
          title: '签名并批准恢复',
          subtitle: '守护者使用 MetaMask 对批准 UserOperation 签名并生成恢复证明。',
          circuitKey: data.circuitKey || 'recovery',
          userOpHash: data.userOpHash,
          identityCommitment: data.identityCommitment,
          guardianCommitment: data.guardianCommitment,
          newOwnerHash: data.newOwnerHash || proposal.new_owner_hash,
          account: user?.eth_address,
          successMessage: '恢复批准已提交链上',
          context: { kind: 'approve', proposalId: proposal.id },
        });
        setConfirmApprove(null);
        return;
      }
      toast.success(res.message || '恢复提案已批准');
      setConfirmApprove(null);
      setActionSignatures(prev => ({ ...prev, [`approve-${confirmApprove.id}`]: '' }));
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '批准恢复失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleExecute = async () => {
    if (!confirmExecute) return;
    setActionLoading(`execute-${confirmExecute.id}`);
    try {
      const signature = actionSignatures[`execute-${confirmExecute.id}`] || undefined;
      const res = await recoveryAPI.execute(confirmExecute.id, { signature });
      if (res.data?.requiresSignature) {
        const proposal = confirmExecute;
        const data = res.data;
        setZkRequest({
          title: '签名并执行恢复',
          subtitle: 'MetaMask 对执行 UserOperation 签名并生成证明，链上完成 Owner 替换。',
          circuitKey: data.circuitKey || 'ownership',
          userOpHash: data.userOpHash,
          identityCommitment: data.identityCommitment,
          guardianCommitment: data.guardianCommitment,
          newOwnerHash: data.newOwnerHash || proposal.new_owner_hash,
          account: user?.eth_address,
          successMessage: '恢复已执行，所有权已转移',
          context: { kind: 'execute', proposalId: proposal.id },
        });
        setConfirmExecute(null);
        return;
      }
      toast.success(res.message || '恢复执行请求已处理');
      setConfirmExecute(null);
      setActionSignatures(prev => ({ ...prev, [`execute-${confirmExecute.id}`]: '' }));
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '执行恢复失败');
    } finally {
      setActionLoading('');
    }
  };

  if (loading) {
    return <div className="flex justify-center py-16"><div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin"></div></div>;
  }

  return (
    <div className="animate-slide-up">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Social Recovery</p>
          <h2 className="page-title mt-1.5">{user?.role === 'guardian' ? '恢复审批' : '社交恢复'}</h2>
          <p className="page-subtitle max-w-2xl">
            {user?.role === 'guardian'
              ? '守护者使用 MetaMask 签名并生成恢复证明，达到阈值后触发链上 Timelock。'
              : '当 Owner 丢失访问权限时由守护者发起恢复；所有者可在此查看提案与执行进度。'}
          </p>
        </div>
        {user?.role === 'guardian' ? (
          <button className="btn-primary" onClick={() => setProposalOpen(true)} disabled={wallets.length === 0}>
            <span className="material-icons-outlined text-[18px]">add</span>
            发起恢复
          </button>
        ) : (
          <span className="chip">如需恢复，请联系守护者发起提案</span>
        )}
      </div>

      {/* How it works */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">工作原理</h3>
        <div className="grid grid-cols-4 gap-4">
          {[
            { icon: 'person_off', label: '丢失访问', desc: 'Owner 无法访问账户' },
            { icon: 'campaign', label: '发起提案', desc: '使用新地址提交恢复请求' },
            { icon: 'how_to_vote', label: '守护者投票', desc: '守护者用 ZK 证明批准' },
            { icon: 'swap_horiz', label: 'Owner 更换', desc: '达到阈值后等待 Timelock 执行' },
          ].map((s, i) => (
            <div key={i} className="text-center">
              <div className="w-12 h-12 rounded-xl bg-accent/10 flex items-center justify-center mx-auto mb-2">
                <span className="material-icons-outlined text-accent">{s.icon}</span>
              </div>
              <p className="text-sm font-medium">{s.label}</p>
              <p className="text-xs text-slate-500 mt-1">{s.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Guardian info for owner */}
      {user?.role === 'owner' && (
        <div className="glass-card mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold">守护者列表</h3>
            <button className="btn-outline text-xs" onClick={() => setGuardianOpen(true)} disabled={wallets.length === 0}><span className="material-icons-outlined text-sm">person_add</span>添加</button>
          </div>
          <div className="space-y-2">
            {guardians.length > 0 ? guardians.map(g => (
              <div key={g.id} className="flex items-center justify-between p-3 bg-white/[0.02] rounded-lg">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-cyan/10 flex items-center justify-center">
                    <span className="material-icons-outlined text-cyan text-sm">person</span>
                  </div>
                  <div>
                    <p className="text-sm font-medium">{g.alias || g.wallet_name || '守护者'}</p>
                    <p className="text-xs text-slate-500 font-mono">Hash: {g.guardian_hash?.slice(0, 18)}...</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-emerald-400">{g.status === 'active' ? '活跃' : g.status}</span>
                  <button className="btn-outline !px-2 !py-1 text-xs text-red-400" onClick={() => handleRemoveGuardian(g)} disabled={!!actionLoading}>移除</button>
                </div>
              </div>
            )) : (
              <p className="text-slate-500 text-sm text-center py-6">暂无守护者，请添加可信联系人</p>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-3">恢复阈值：{selectedWallet ? `${selectedWallet.recovery_threshold || 0}/${(selectedWallet.guardians || []).filter(g => g.status === 'active').length}` : '未配置'}</p>
        </div>
      )}

      {/* Proposals */}
      <div className="glass-card">
        <h3 className="font-semibold mb-4">恢复提案</h3>
        {proposals.length > 0 ? (
          <div className="space-y-3">
            {proposals.map(p => (
              <div key={p.id} className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-medium text-sm">{p.wallet_name || '主账户'}</span>
                  <span className={`text-xs px-2 py-1 rounded ${p.status === 'active' ? 'bg-amber-500/10 text-amber-400' : p.status === 'threshold_met' ? 'bg-cyan/10 text-cyan' : p.status === 'executed' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-slate-500/10 text-slate-400'}`}>
                    {p.status === 'active' ? '进行中' : p.status === 'threshold_met' ? '等待执行' : p.status === 'executed' ? '已执行' : '已过期'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-mono mb-2">新 Owner: {p.new_owner_hash?.slice(0, 20)}...</p>
                {p.status === 'threshold_met' && <p className={`text-xs mb-2 ${isTimelockReady(p) ? 'text-emerald-400' : 'text-cyan'}`}>{timelockText(p)}</p>}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-full bg-white/[0.06] rounded-full h-2 w-24">
                      <div className="bg-accent h-2 rounded-full" style={{ width: `${(p.approval_count / p.threshold_required) * 100}%` }}></div>
                    </div>
                    <span className="text-xs text-slate-400">{p.approval_count}/{p.threshold_required}</span>
                  </div>
                  {user?.role === 'guardian' && p.status === 'active' && (
                    <button className="btn-primary text-xs !px-4" onClick={() => setConfirmApprove(p)} disabled={!!actionLoading}>批准恢复</button>
                  )}
                  {(user?.role === 'guardian' || user?.role === 'owner') && p.status === 'threshold_met' && (
                    <button className="btn-primary text-xs !px-4" onClick={() => setConfirmExecute(p)} disabled={!!actionLoading || !isTimelockReady(p)}>{isTimelockReady(p) ? '执行恢复' : 'Timelock 未到期'}</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-slate-500 text-sm text-center py-8">暂无恢复提案</p>
        )}
      </div>

      {proposalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg glass-card">
            <h3 className="font-semibold mb-4">发起恢复提案</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-2">钱包</label>
                <select className="form-input" value={proposalForm.wallet_id} onChange={e => setProposalForm({ ...proposalForm, wallet_id: e.target.value })}>
                  {wallets.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">新 Owner Hash</label>
                <input className="form-input font-mono text-xs" value={proposalForm.new_owner_hash} onChange={e => setProposalForm({ ...proposalForm, new_owner_hash: e.target.value })} placeholder="0x..." />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">截止时间（小时）</label>
                <input type="number" min="1" max="168" className="form-input" value={proposalForm.deadline_hours} onChange={e => setProposalForm({ ...proposalForm, deadline_hours: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button className="btn-outline" onClick={() => setProposalOpen(false)} disabled={!!actionLoading}>取消</button>
              <button className="btn-primary" onClick={handlePropose} disabled={actionLoading === 'propose' || !proposalForm.wallet_id || !proposalForm.new_owner_hash}>{actionLoading === 'propose' ? '提交中...' : '提交提案'}</button>
            </div>
          </div>
        </div>
      )}

      {guardianOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg glass-card">
            <h3 className="font-semibold mb-4">添加守护者</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-2">钱包</label>
                <select className="form-input" value={guardianForm.wallet_id} onChange={e => setGuardianForm({ ...guardianForm, wallet_id: e.target.value })}>
                  {wallets.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">标签</label>
                <input className="form-input" value={guardianForm.alias} onChange={e => setGuardianForm({ ...guardianForm, alias: e.target.value })} placeholder="例如：Alice" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Guardian Hash</label>
                <input className="form-input font-mono text-xs" value={guardianForm.guardian_hash} onChange={e => setGuardianForm({ ...guardianForm, guardian_hash: e.target.value })} placeholder="0x..." />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button className="btn-outline" onClick={() => setGuardianOpen(false)} disabled={!!actionLoading}>取消</button>
              <button className="btn-primary" onClick={handleAddGuardian} disabled={actionLoading === 'guardian' || !guardianForm.wallet_id || !guardianForm.guardian_hash}>{actionLoading === 'guardian' ? '添加中...' : '添加守护者'}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!confirmApprove}
        title="确认批准恢复"
        description="批准后会增加恢复提案票数；达到阈值后进入链上 Timelock 等待执行。"
        warning="请确认这是钱包 Owner 的真实恢复请求。"
        details={[
          { label: '钱包', value: confirmApprove?.wallet_name },
          { label: '新 Owner Hash', value: confirmApprove?.new_owner_hash },
          { label: '当前进度', value: confirmApprove ? `${confirmApprove.approval_count}/${confirmApprove.threshold_required}` : '' },
        ]}
        confirmLabel="批准恢复"
        requireText="批准"
        loading={actionLoading === `approve-${confirmApprove?.id}`}
        onCancel={() => setConfirmApprove(null)}
        onConfirm={handleApprove}
      >
        <div>
          <label className="block text-xs text-slate-400 mb-2">ZK Signature（回填后再次确认提交）</label>
          <textarea className="form-input font-mono text-xs min-h-20" value={actionSignatures[`approve-${confirmApprove?.id}`] || ''} onChange={e => setActionSignatures(prev => ({ ...prev, [`approve-${confirmApprove?.id}`]: e.target.value }))} placeholder="首次确认会构建 UserOperation 并跳转 ZK 证明中心" />
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={!!confirmExecute}
        title="确认执行恢复"
        description="执行恢复会构建 executeRecovery UserOperation；未提供 ZK 签名时后端只返回待签名数据。"
        warning="请确认 Timelock 已到期且新 Owner Hash 正确。"
        details={[
          { label: '钱包', value: confirmExecute?.wallet_name },
          { label: '新 Owner Hash', value: confirmExecute?.new_owner_hash },
          { label: '可执行时间', value: confirmExecute?.execution_time ? new Date(confirmExecute.execution_time).toLocaleString() : '' },
        ]}
        confirmLabel="执行恢复"
        requireText="执行"
        loading={actionLoading === `execute-${confirmExecute?.id}`}
        onCancel={() => setConfirmExecute(null)}
        onConfirm={handleExecute}
      >
        <div>
          <label className="block text-xs text-slate-400 mb-2">ZK Signature（回填后再次确认提交）</label>
          <textarea className="form-input font-mono text-xs min-h-20" value={actionSignatures[`execute-${confirmExecute?.id}`] || ''} onChange={e => setActionSignatures(prev => ({ ...prev, [`execute-${confirmExecute?.id}`]: e.target.value }))} placeholder="首次确认会构建 UserOperation 并跳转 ZK 证明中心" />
        </div>
      </ConfirmModal>

      <RealZkModal
        open={Boolean(zkRequest)}
        request={zkRequest}
        onClose={() => setZkRequest(null)}
        onSubmit={async (signature) => {
          const context = zkRequest?.context || {};
          if (context.kind === 'propose') {
            const res = await recoveryAPI.propose({
              wallet_id: Number(context.walletId),
              new_owner_hash: context.newOwnerHash,
              deadline_hours: Number(context.deadlineHours),
              proposal_id: context.proposalId,
              signature,
              userOp: context.userOp,
            });
            return res.data;
          }
          if (context.kind === 'approve') {
            const res = await recoveryAPI.approve(context.proposalId, { signature });
            return res.data;
          }
          if (context.kind === 'add-guardian') {
            const res = await walletAPI.addGuardian(context.walletId, {
              alias: context.alias,
              guardian_hash: context.guardianHash,
              signature,
              userOp: context.userOp,
            });
            return res.data;
          }
          if (context.kind === 'remove-guardian') {
            const res = await walletAPI.removeGuardian(context.walletId, context.guardianId, {
              signature,
              userOp: context.userOp,
            });
            return res.data;
          }
          const res = await recoveryAPI.execute(context.proposalId, { signature });
          return res.data;
        }}
        onSuccess={() => {
          setZkRequest(null);
          loadData(false);
        }}
      />
    </div>
  );
}
