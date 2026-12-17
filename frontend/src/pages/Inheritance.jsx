import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { inheritanceAPI, walletAPI } from '../services/api';
import ConfirmModal from '../components/ConfirmModal';
import { consumeZkSignatureResult, savePendingZkRequest } from '../utils/zkFlow';
import RealZkModal from '../components/RealZkModal';

export default function Inheritance() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [proposals, setProposals] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [beneficiaryWallets, setBeneficiaryWallets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState('');
  const [beneficiaryOpen, setBeneficiaryOpen] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [actionSignatures, setActionSignatures] = useState({});
  const [zkRequest, setZkRequest] = useState(null);
  const [beneficiaryForm, setBeneficiaryForm] = useState({ wallet_id: '', alias: '', beneficiary_hash: '' });
  const [proposeForm, setProposeForm] = useState({ wallet_id: '' });

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const proposalRes = await inheritanceAPI.getProposals();
      setProposals(proposalRes.data || []);
      if (user?.role === 'owner') {
        const walletRes = await walletAPI.list();
        const detailRes = await Promise.all((walletRes.data || []).map(wallet => walletAPI.get(wallet.id)));
        const nextWallets = detailRes.map(res => res.data);
        setWallets(nextWallets);
        if (nextWallets.length > 0) {
          setBeneficiaryForm(prev => ({ ...prev, wallet_id: prev.wallet_id || String(nextWallets[0].id) }));
        }
      }
      if (user?.role === 'beneficiary') {
        const linkedRes = await inheritanceAPI.getBeneficiaryWallets();
        const linkedWallets = linkedRes.data || [];
        setBeneficiaryWallets(linkedWallets);
        if (linkedWallets.length > 0) {
          setProposeForm(prev => ({ ...prev, wallet_id: prev.wallet_id || String(linkedWallets[0].wallet_id) }));
        }
      }
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '继承数据加载失败');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [user?.role]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const result = consumeZkSignatureResult('inheritance-propose')
      || consumeZkSignatureResult('inheritance-execute')
      || consumeZkSignatureResult('inheritance-reject');
    if (!result?.signature) return;
    const key = result.source === 'inheritance-propose'
      ? 'propose'
      : `${result.source === 'inheritance-reject' ? 'reject' : 'execute'}-${result.proposalId || ''}`;
    setActionSignatures(prev => ({ ...prev, [key]: result.signature }));
    toast.success('ZK Signature 已自动填充，请再次确认提交链上操作');
  }, []);

  const saveInheritanceZkRequest = (source, proposal, data) => {
    savePendingZkRequest({
      source,
      label: source === 'inheritance-propose' ? '继承提案' : source === 'inheritance-reject' ? '拒绝继承' : '继承执行',
      returnTo: '/inheritance',
      proposalId: proposal?.id || data?.proposal_id,
      circuitKey: data.circuitKey || 'inheritance',
      userOpHash: data.userOpHash,
      identityCommitment: data.identityCommitment,
      beneficiaryCommitment: data.beneficiaryCommitment,
      inheritanceId: data.inheritanceId,
      deadline: data.deadline,
      operationMode: data.operationMode,
      isRejected: data.isRejected,
      callData: data.callData,
      userOp: data.userOp,
    });
    navigate('/zkproof');
  };

  const beneficiaries = wallets.flatMap(wallet => (wallet.beneficiaries || [])
    .filter(item => item.status === 'active')
    .map(item => ({ ...item, wallet_name: wallet.name, pending_period: wallet.pending_period })));

  const handleAddBeneficiary = async () => {
    setActionLoading('beneficiary');
    try {
      const res = await walletAPI.addBeneficiary(beneficiaryForm.wallet_id, {
        alias: beneficiaryForm.alias,
        beneficiary_hash: beneficiaryForm.beneficiary_hash,
      });
      if (res.data?.requiresSignature) {
        const wallet = wallets.find(item => String(item.id) === String(beneficiaryForm.wallet_id));
        setZkRequest({
          title: '签名并添加受益人',
          subtitle: 'Owner 使用 MetaMask 签名，链上 setBeneficiary 完成受益人授权。',
          circuitKey: 'ownership',
          userOpHash: res.data.userOpHash,
          identityCommitment: wallet?.owner_hash,
          account: user?.eth_address,
          successMessage: '受益人已添加并上链',
          context: {
            kind: 'add-beneficiary',
            walletId: beneficiaryForm.wallet_id,
            beneficiaryHash: beneficiaryForm.beneficiary_hash,
            alias: beneficiaryForm.alias,
            userOp: res.data.userOp,
          },
        });
        setBeneficiaryOpen(false);
        return;
      }
      toast.success(res.message || '受益人已添加');
      setBeneficiaryOpen(false);
      setBeneficiaryForm(prev => ({ ...prev, alias: '', beneficiary_hash: '' }));
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '添加受益人失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleRemoveBeneficiary = async (item) => {
    if (!window.confirm(`确定移除受益人 ${item.alias || item.beneficiary_hash?.slice(0, 12)} 吗？`)) return;
    setActionLoading(`remove-beneficiary-${item.id}`);
    try {
      const res = await walletAPI.removeBeneficiary(item.wallet_id, item.id);
      if (res.data?.requiresSignature) {
        const wallet = wallets.find(entry => String(entry.id) === String(item.wallet_id));
        setZkRequest({
          title: '签名并移除受益人',
          subtitle: 'Owner 使用 MetaMask 签名，链上 removeBeneficiary 撤销受益人权。',
          circuitKey: 'ownership',
          userOpHash: res.data.userOpHash,
          identityCommitment: wallet?.owner_hash,
          account: user?.eth_address,
          successMessage: '受益人已移除',
          context: {
            kind: 'remove-beneficiary',
            walletId: item.wallet_id,
            beneficiaryId: item.id,
            userOp: res.data.userOp,
          },
        });
        return;
      }
      toast.success(res.message || '受益人已移除');
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '移除受益人失败');
    } finally {
      setActionLoading('');
    }
  };

  const handlePropose = async () => {
    setActionLoading('propose');
    try {
      const signature = actionSignatures.propose || undefined;
      const res = await inheritanceAPI.propose({ wallet_id: Number(proposeForm.wallet_id), signature });
      const chain = res.data?.chain;
      if (chain?.requiresSignature) {
        setZkRequest({
          title: '签名并上链继承提案',
          subtitle: '受益人使用 MetaMask 对继承提案签名，后端生成继承证明后提交链上。',
          circuitKey: chain.circuitKey || 'inheritance',
          userOpHash: chain.userOpHash,
          beneficiaryCommitment: chain.beneficiaryCommitment,
          inheritanceId: chain.inheritanceId ?? 0,
          deadline: chain.deadline ?? 0,
          operationMode: chain.operationMode ?? 0,
          isRejected: chain.isRejected ?? 0,
          account: user?.eth_address,
          successMessage: '继承提案已提交链上',
          context: { kind: 'propose', proposalId: res.data?.proposal_id, walletId: proposeForm.wallet_id },
        });
        setProposeOpen(false);
        return;
      }
      toast.success(res.message || '继承提案已发起');
      setProposeOpen(false);
      setActionSignatures(prev => ({ ...prev, propose: '' }));
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '发起继承失败');
    } finally {
      setActionLoading('');
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    const { type, proposal } = confirmAction;
    setActionLoading(`${type}-${proposal.id}`);
    try {
      let res;
      if (type === 'execute') {
        const signature = actionSignatures[`execute-${proposal.id}`] || undefined;
        res = await inheritanceAPI.execute(proposal.id, { signature });
        if (res.data?.requiresSignature) {
          setZkRequest({
            title: '签名并执行继承',
            subtitle: 'MetaMask 对执行继承 UserOperation 签名，证明通过后链上完成所有权转移。',
            circuitKey: res.data.circuitKey || 'inheritance',
            userOpHash: res.data.userOpHash,
            beneficiaryCommitment: res.data.beneficiaryCommitment,
            inheritanceId: res.data.inheritanceId,
            deadline: res.data.deadline,
            operationMode: res.data.operationMode,
            isRejected: res.data.isRejected,
            account: user?.eth_address,
            successMessage: '继承已执行，所有权已转移',
            context: { kind: 'execute', proposalId: proposal.id },
          });
          setConfirmAction(null);
          return;
        }
      } else if (type === 'approve') {
        res = await inheritanceAPI.approve(proposal.id);
      } else {
        const signature = actionSignatures[`reject-${proposal.id}`] || undefined;
        res = await inheritanceAPI.reject(proposal.id, { signature });
        if (res.data?.requiresSignature) {
          toast.success(res.message || '请生成 ZK 签名后返回提交');
          saveInheritanceZkRequest('inheritance-reject', proposal, res.data);
          setConfirmAction(null);
          return;
        }
      }
      toast.success(res.message || (type === 'execute' ? '继承已执行' : type === 'approve' ? '继承提案已确认' : '继承提案已拒绝'));
      setConfirmAction(null);
      setActionSignatures(prev => ({
        ...prev,
        [`execute-${proposal.id}`]: '',
        [`reject-${proposal.id}`]: '',
      }));
      if (type === 'execute' && user?.role === 'beneficiary') {
        await refreshUser();
        navigate('/wallet');
        return;
      }
      await loadData(false);
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || (type === 'execute' ? '执行继承失败' : type === 'approve' ? '确认继承失败' : '拒绝继承失败'));
    } finally {
      setActionLoading('');
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin"></div></div>;

  return (
    <div className="animate-slide-up">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Inheritance</p>
          <h2 className="page-title mt-1.5">隐私继承</h2>
          <p className="page-subtitle max-w-2xl">
            受益人发起继承提案，等待期结束前 Owner 可拒绝；等待期过后由受益人签名并生成继承证明，完成链上所有权转移。
          </p>
        </div>
        {user?.role === 'beneficiary' ? (
          <button className="btn-primary" onClick={() => setProposeOpen(true)} disabled={beneficiaryWallets.length === 0}>
            <span className="material-icons-outlined text-[18px]">add</span>
            发起继承
          </button>
        ) : (
          <span className="chip">等待期结束后可执行继承</span>
        )}
      </div>

      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">继承机制</h3>
        <div className="grid grid-cols-3 gap-4">
          {[
            { icon: 'pending_actions', label: '发起提案', desc: '受益人提交继承请求' },
            { icon: 'hourglass_top', label: '等待期', desc: 'Owner 可在期限内拒绝' },
            { icon: 'swap_horiz', label: '所有权转移', desc: '等待期过后执行继承' },
          ].map((s, i) => (
            <div key={i} className="text-center p-4 bg-white/[0.02] rounded-lg">
              <span className="material-icons-outlined text-2xl text-emerald-400 mb-2">{s.icon}</span>
              <p className="text-sm font-medium">{s.label}</p>
              <p className="text-xs text-slate-500 mt-1">{s.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {user?.role === 'owner' && (
        <div className="glass-card mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold">受益人</h3>
            <button className="btn-outline text-xs" onClick={() => setBeneficiaryOpen(true)} disabled={wallets.length === 0}><span className="material-icons-outlined text-sm">person_add</span>添加</button>
          </div>
          <div className="space-y-3">
            {beneficiaries.length > 0 ? beneficiaries.map(item => (
              <div key={item.id} className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04] flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center">
                    <span className="material-icons-outlined text-emerald-400">person</span>
                  </div>
                  <div>
                    <p className="text-sm font-medium">{item.alias || item.wallet_name || '受益人'}</p>
                    <p className="text-xs text-slate-500 font-mono">Hash: {item.beneficiary_hash?.slice(0, 18)}...</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">等待期</p>
                  <p className="text-sm font-medium">{Math.round((item.pending_period || 0) / 86400)} 天</p>
                  <button className="btn-outline !px-2 !py-1 text-xs text-red-400 mt-2" onClick={() => handleRemoveBeneficiary(item)} disabled={!!actionLoading}>移除</button>
                </div>
              </div>
            )) : (
              <p className="text-slate-500 text-sm text-center py-6">暂无受益人，请添加继承联系人</p>
            )}
          </div>
        </div>
      )}

      <div className="glass-card">
        <h3 className="font-semibold mb-4">继承提案</h3>
        {proposals.length > 0 ? (
          <div className="space-y-3">
            {proposals.map(p => (
              <div key={p.id} className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                <div className="flex items-center justify-between mb-3">
                  <span className="font-medium text-sm">{p.wallet_name}</span>
                  <span className={`text-xs px-2 py-1 rounded ${p.status === 'pending' ? 'bg-amber-500/10 text-amber-400' : p.status === 'approved' ? 'bg-cyan/10 text-cyan' : p.status === 'executed' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'}`}>
                    {p.status === 'pending' ? '等待中' : p.status === 'approved' ? '已确认' : p.status === 'executed' ? '已执行' : '已拒绝'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mb-2">截止时间: {new Date(p.deadline).toLocaleString()}</p>
                <div className="flex gap-2 mt-3">
                  {user?.role === 'beneficiary' && (p.status === 'pending' || p.status === 'approved') && (
                    <button className="btn-primary text-xs !px-4" onClick={() => setConfirmAction({ type: 'execute', proposal: p })} disabled={!!actionLoading}>执行继承</button>
                  )}
                  {user?.role === 'owner' && p.status === 'pending' && (
                    <>
                      <button className="btn-primary text-xs !px-4" onClick={() => setConfirmAction({ type: 'approve', proposal: p })} disabled={!!actionLoading}>确认继承</button>
                      <button className="btn-outline text-xs text-red-400 !border-red-500/20 hover:!bg-red-500/10" onClick={() => setConfirmAction({ type: 'reject', proposal: p })} disabled={!!actionLoading}>拒绝</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-slate-500 text-sm text-center py-8">暂无继承提案</p>
        )}
      </div>

      {beneficiaryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg glass-card">
            <h3 className="font-semibold mb-4">添加受益人</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-2">钱包</label>
                <select className="form-input" value={beneficiaryForm.wallet_id} onChange={e => setBeneficiaryForm({ ...beneficiaryForm, wallet_id: e.target.value })}>
                  {wallets.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">标签</label>
                <input className="form-input" value={beneficiaryForm.alias} onChange={e => setBeneficiaryForm({ ...beneficiaryForm, alias: e.target.value })} placeholder="例如：Carol" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Beneficiary Hash</label>
                <input className="form-input font-mono text-xs" value={beneficiaryForm.beneficiary_hash} onChange={e => setBeneficiaryForm({ ...beneficiaryForm, beneficiary_hash: e.target.value })} placeholder="0x..." />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button className="btn-outline" onClick={() => setBeneficiaryOpen(false)} disabled={!!actionLoading}>取消</button>
              <button className="btn-primary" onClick={handleAddBeneficiary} disabled={actionLoading === 'beneficiary' || !beneficiaryForm.wallet_id || !beneficiaryForm.beneficiary_hash}>{actionLoading === 'beneficiary' ? '添加中...' : '添加受益人'}</button>
            </div>
          </div>
        </div>
      )}

      {proposeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg glass-card">
            <h3 className="font-semibold mb-4">发起继承提案</h3>
            <div>
              <label className="block text-sm text-slate-400 mb-2">可继承钱包</label>
              <select className="form-input" value={proposeForm.wallet_id} onChange={e => setProposeForm({ wallet_id: e.target.value })}>
                {beneficiaryWallets.map(wallet => <option key={wallet.id} value={wallet.wallet_id}>{wallet.wallet_name}</option>)}
              </select>
            </div>
            <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/10 text-xs text-amber-300 mt-4">发起后需等待钱包配置的等待期结束，才能执行继承。</div>
            <div className="flex justify-end gap-3 mt-6">
              <button className="btn-outline" onClick={() => setProposeOpen(false)} disabled={!!actionLoading}>取消</button>
              <button className="btn-primary" onClick={handlePropose} disabled={actionLoading === 'propose' || !proposeForm.wallet_id}>{actionLoading === 'propose' ? '提交中...' : '提交提案'}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!confirmAction}
        title={confirmAction?.type === 'execute' ? '确认执行继承' : confirmAction?.type === 'approve' ? '确认继承提案' : '确认拒绝继承'}
        description={confirmAction?.type === 'execute' ? '执行后该钱包的 Owner Hash 将转移为受益人身份。未提供 ZK 签名时后端只返回待签名数据。' : confirmAction?.type === 'approve' ? '确认后仅标记为已确认，链上仍需等待期结束才能执行。' : '拒绝会在链上调用 rejectInheritance（仅等待期内有效），之后该继承提案无法继续执行。'}
        warning="这是不可逆敏感操作，请确认后继续。"
        details={[
          { label: '钱包', value: confirmAction?.proposal?.wallet_name },
          { label: '提案 ID', value: confirmAction?.proposal?.id },
          { label: '截止时间', value: confirmAction?.proposal?.deadline ? new Date(confirmAction.proposal.deadline).toLocaleString() : '' },
        ]}
        confirmLabel={confirmAction?.type === 'execute' ? '执行继承' : confirmAction?.type === 'approve' ? '确认继承' : '拒绝继承'}
        requireText={confirmAction?.type === 'execute' ? '执行' : confirmAction?.type === 'approve' ? '确认' : '拒绝'}
        loading={actionLoading === `${confirmAction?.type}-${confirmAction?.proposal?.id}`}
        onCancel={() => setConfirmAction(null)}
        onConfirm={handleConfirmAction}
      >
        {confirmAction?.type === 'execute' && (
          <div>
            <label className="block text-xs text-slate-400 mb-2">ZK Signature（回填后再次确认提交）</label>
            <textarea className="form-input font-mono text-xs min-h-20" value={actionSignatures[`execute-${confirmAction?.proposal?.id}`] || ''} onChange={e => setActionSignatures(prev => ({ ...prev, [`execute-${confirmAction?.proposal?.id}`]: e.target.value }))} placeholder="首次确认会构建 UserOperation 并跳转 ZK 证明中心" />
          </div>
        )}
        {confirmAction?.type === 'reject' && (
          <div>
            <label className="block text-xs text-slate-400 mb-2">ZK Signature（回填后再次确认提交）</label>
            <textarea className="form-input font-mono text-xs min-h-20" value={actionSignatures[`reject-${confirmAction?.proposal?.id}`] || ''} onChange={e => setActionSignatures(prev => ({ ...prev, [`reject-${confirmAction?.proposal?.id}`]: e.target.value }))} placeholder="首次确认会构建 rejectInheritance UserOperation 并跳转 ZK 证明中心" />
          </div>
        )}
      </ConfirmModal>

      <RealZkModal
        open={Boolean(zkRequest)}
        request={zkRequest}
        onClose={() => setZkRequest(null)}
        onSubmit={async (signature) => {
          const context = zkRequest?.context || {};
          if (context.kind === 'propose') {
            const res = await inheritanceAPI.propose({
              wallet_id: Number(context.walletId),
              proposal_id: context.proposalId,
              signature,
            });
            return res.data;
          }
          if (context.kind === 'add-beneficiary') {
            const res = await walletAPI.addBeneficiary(context.walletId, {
              alias: context.alias,
              beneficiary_hash: context.beneficiaryHash,
              signature,
              userOp: context.userOp,
            });
            return res.data;
          }
          if (context.kind === 'remove-beneficiary') {
            const res = await walletAPI.removeBeneficiary(context.walletId, context.beneficiaryId, {
              signature,
              userOp: context.userOp,
            });
            return res.data;
          }
          const res = await inheritanceAPI.execute(context.proposalId, { signature });
          return res.data;
        }}
        onSuccess={async () => {
          const wasExecute = zkRequest?.context?.kind === 'execute';
          setZkRequest(null);
          if (wasExecute && user?.role === 'beneficiary') {
            await refreshUser();
            navigate('/wallet');
            return;
          }
          await loadData(false);
        }}
      />
    </div>
  );
}
