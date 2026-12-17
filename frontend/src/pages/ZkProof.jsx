import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { zkAPI } from '../services/api';
import { clearPendingZkRequest, loadPendingZkRequest, saveZkSignatureResult } from '../utils/zkFlow';

export default function ZkProof() {
  const { user } = useAuth();
  const [circuits, setCircuits] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [records, setRecords] = useState(() => {
    try { return JSON.parse(localStorage.getItem('anonaa_zk_records') || '[]'); } catch { return []; }
  });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pendingRequest, setPendingRequest] = useState(null);
  const [form, setForm] = useState({
    circuitKey: 'ownership',
    identityCommitment: '',
    guardianCommitment: '',
    beneficiaryCommitment: '',
    newOwnerHash: '',
    inheritanceId: '0',
    deadline: '0',
    operationMode: '0',
    isRejected: '0',
    userOpHash: '',
    publicKey: '',
    signature: '',
    encodeSignature: true,
  });

  useEffect(() => {
    zkAPI.getCircuits()
      .then(res => setCircuits(res.data || []))
      .catch(err => {
        const message = err?.friendlyMessage || err.message || '加载电路失败';
        setError(message);
        toast.error(message);
      });
  }, []);

  useEffect(() => {
    const request = loadPendingZkRequest();
    if (!request?.userOpHash) return;
    setPendingRequest(request);
    setAdvancedOpen(true);
    setForm(prev => ({
      ...prev,
      circuitKey: request.circuitKey || prev.circuitKey,
      userOpHash: request.userOpHash || prev.userOpHash,
      identityCommitment: request.identityCommitment || prev.identityCommitment,
      guardianCommitment: request.guardianCommitment || prev.guardianCommitment,
      beneficiaryCommitment: request.beneficiaryCommitment || prev.beneficiaryCommitment,
      newOwnerHash: request.newOwnerHash || prev.newOwnerHash,
      inheritanceId: request.inheritanceId !== undefined ? String(request.inheritanceId) : prev.inheritanceId,
      deadline: request.deadline !== undefined ? String(request.deadline) : prev.deadline,
      operationMode: request.operationMode !== undefined ? String(request.operationMode) : prev.operationMode,
      isRejected: request.isRejected !== undefined ? String(request.isRejected) : prev.isRejected,
    }));
    toast.success('已导入待签名 UserOperation');
  }, []);

  const updateForm = (key, value) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const selectedCircuit = circuits.find(item => item.key === form.circuitKey);

  const proofCircuits = circuits.filter(item => ['ownership', 'recovery', 'inheritance'].includes(item.key));

  const buildPayload = () => {
    if (form.circuitKey === 'recovery') {
      return {
        guardianCommitment: form.guardianCommitment,
        newOwnerHash: form.newOwnerHash,
        userOpHash: form.userOpHash,
        publicKey: form.publicKey,
        signature: form.signature,
      };
    }
    if (form.circuitKey === 'inheritance') {
      return {
        beneficiaryCommitment: form.beneficiaryCommitment,
        inheritanceId: form.inheritanceId,
        deadline: form.deadline,
        operationMode: form.operationMode,
        isRejected: form.isRejected,
        userOpHash: form.userOpHash,
        publicKey: form.publicKey,
        signature: form.signature,
      };
    }
    return {
      identityCommitment: form.identityCommitment,
      userOpHash: form.userOpHash,
      publicKey: form.publicKey,
      signature: form.signature,
    };
  };

  const currentCommitment = () => {
    if (form.circuitKey === 'recovery') return form.guardianCommitment;
    if (form.circuitKey === 'inheritance') return form.beneficiaryCommitment;
    return form.identityCommitment;
  };

  const handleBuildInputs = async () => {
    setGenerating(true);
    setError('');
    setResult(null);
    try {
      const res = await zkAPI.buildInputs(form.circuitKey, buildPayload());
      setResult(res.data);
      toast.success('Witness Inputs 已构造');
    } catch (err) {
      const message = err?.friendlyMessage || err.message || '构造 witness 输入失败';
      setError(message);
      toast.error(message);
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setError('');
    setResult(null);
    try {
      const res = await zkAPI.prove({
        circuitKey: form.circuitKey,
        inputs: buildPayload(),
        encodeSignature: form.encodeSignature,
        identityCommitment: currentCommitment(),
      });
      const data = res.data;
      setResult(data);
      toast.success(data.proverEnabled ? 'ZK 证明已生成' : '已返回证明输入与占位签名');
      setRecords(prev => {
        const next = [{
          id: Date.now(),
          circuit: form.circuitKey,
          authType: data.authType,
          proverEnabled: data.proverEnabled,
          hasProof: data.proof && data.proof !== '0x',
          createdAt: new Date().toLocaleString(),
        }, ...prev].slice(0, 50);
        try { localStorage.setItem('anonaa_zk_records', JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    } catch (err) {
      const message = err?.friendlyMessage || err.message || '生成证明失败';
      setError(message);
      toast.error(message);
    } finally {
      setGenerating(false);
    }
  };

  const handleCommitmentFromAddress = async () => {
    const address = window.prompt('输入 ETH 地址（0x...），将计算 Pedersen 身份承诺');
    if (!address) return;
    try {
      const res = await zkAPI.commit([address.trim()]);
      const commitment = res.data?.commitments?.[0];
      if (!commitment) throw new Error('后端未返回承诺值');
      updateForm('identityCommitment', commitment);
      toast.success('已计算 Pedersen 承诺');
    } catch (err) {
      toast.error(err?.friendlyMessage || err.message || '计算 Pedersen 承诺失败');
    }
  };

  const cards = [
    { label: '电路框架', value: 'Noir', icon: 'code' },
    { label: '证明系统', value: 'UltraPlonk', icon: 'memory' },
    { label: '可用电路', value: `${proofCircuits.filter(item => item.available).length}/${proofCircuits.length}`, icon: 'hub' },
    { label: '账户认证', value: 'authType 1/2/3', icon: 'verified' },
  ];

  const scenarios = [
    {
      key: 'ownership',
      title: '账户所有权证明',
      role: 'Owner',
      icon: 'account_circle',
      desc: '用于普通转账、账户配置等 Owner 权限操作',
      values: { circuitKey: 'ownership' },
    },
    {
      key: 'recovery',
      title: '社交恢复批准',
      role: 'Guardian',
      icon: 'shield',
      desc: '守护者对恢复提案生成隐私批准证明',
      values: { circuitKey: 'recovery' },
    },
    {
      key: 'inheritance-propose',
      title: '发起继承证明',
      role: 'Beneficiary',
      icon: 'volunteer_activism',
      desc: '受益人证明继承身份并发起等待期',
      values: { circuitKey: 'inheritance', operationMode: '0', isRejected: '0' },
    },
    {
      key: 'inheritance-execute',
      title: '执行继承证明',
      role: 'Beneficiary',
      icon: 'swap_horiz',
      desc: '等待期结束后证明身份并执行继承',
      values: { circuitKey: 'inheritance', operationMode: '1', isRejected: '0' },
    },
  ];

  const activeScenario = scenarios.find(item => item.values.circuitKey === form.circuitKey && (form.circuitKey !== 'inheritance' || item.values.operationMode === form.operationMode)) || scenarios[0];

  const selectScenario = (scenario) => {
    setError('');
    setResult(null);
    setForm(prev => ({ ...prev, ...scenario.values }));
  };

  const handleCopySignatureAndReturn = async () => {
    if (!result?.signature) {
      toast.error('当前结果中没有可回填的 signature');
      return;
    }
    const payload = saveZkSignatureResult({
      source: pendingRequest?.source,
      proposalId: pendingRequest?.proposalId,
      transactionId: pendingRequest?.transactionId,
      signature: result.signature,
      userOpHash: form.userOpHash,
      circuitKey: form.circuitKey,
      userOp: pendingRequest?.userOp,
      callData: pendingRequest?.callData,
      newOwnerHash: pendingRequest?.newOwnerHash,
      walletId: pendingRequest?.wallet_id,
      businessPayload: pendingRequest?.businessPayload,
    });
    try {
      await navigator.clipboard?.writeText(result.signature);
      toast.success('签名已复制并写回业务流程');
    } catch {
      toast.success('签名已写回业务流程');
    }
    clearPendingZkRequest();
    setPendingRequest(null);
    if (pendingRequest?.returnTo) {
      window.location.href = pendingRequest.returnTo;
    }
    return payload;
  };

  return (
    <div className="animate-slide-up">
      <div className="mb-7">
        <p className="eyebrow">Zero-Knowledge</p>
        <h2 className="page-title mt-1.5">ZK 证明中心</h2>
        <p className="page-subtitle max-w-2xl">生成所有权、社交恢复与继承证明，并查看电路与链上校验状态。</p>
      </div>

      {pendingRequest && (
        <div className="glass-card mb-6 border border-cyan/20 bg-cyan/5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-cyan">已接收待签名 UserOperation</p>
              <p className="text-xs text-slate-400 mt-2">来源：{pendingRequest.label || pendingRequest.source || '业务页面'}；生成证明后可一键复制签名并返回。</p>
              <p className="text-[10px] text-slate-500 mt-2 font-mono break-all">UserOpHash: {pendingRequest.userOpHash}</p>
            </div>
            <button className="btn-outline text-xs" onClick={() => { clearPendingZkRequest(); setPendingRequest(null); }}>
              清除导入
            </button>
          </div>
        </div>
      )}

      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">电路信息</h3>
        <div className="grid grid-cols-4 gap-4">
          {cards.map(item => (
            <div key={item.label} className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04] text-center">
              <span className="material-icons-outlined text-accent mb-2">{item.icon}</span>
              <p className="text-xs text-slate-500">{item.label}</p>
              <p className="text-sm font-semibold mt-1">{item.value}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="glass-card mb-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-semibold">选择证明场景</h3>
            <p className="text-xs text-slate-500 mt-1">按业务动作选择场景，系统会自动切换到对应电路和关键参数。</p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs bg-cyan/10 text-cyan">当前：{activeScenario.title}</span>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {scenarios.map(item => (
            <button key={item.key} className={`p-4 rounded-xl border text-left transition-all ${activeScenario.key === item.key ? 'border-accent bg-accent/10' : 'border-white/[0.06] bg-white/[0.02] hover:border-accent/40'}`} onClick={() => selectScenario(item)}>
              <span className="material-icons-outlined text-accent mb-3">{item.icon}</span>
              <p className="text-sm font-semibold">{item.title}</p>
              <p className="text-[10px] text-slate-500 mt-1">适用角色：{item.role}</p>
              <p className="text-xs text-slate-400 mt-3 leading-5">{item.desc}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="glass-card mb-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-semibold">生成证明</h3>
            <p className="text-xs text-slate-500 mt-1">当前角色：{user?.role || '—'}；证明结果可直接编码为 UserOperation.signature。</p>
          </div>
          <span className={`px-3 py-1 rounded-full text-xs ${selectedCircuit?.available ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-300'}`}>
            {selectedCircuit?.available ? '电路就绪' : '电路缺失'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-sm text-slate-400 mb-2">证明类型</label>
            <select className="form-input" value={form.circuitKey} onChange={e => updateForm('circuitKey', e.target.value)}>
              {proofCircuits.map(item => (
                <option key={item.key} value={item.key}>{item.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-2">UserOp Hash</label>
            <input className="form-input font-mono text-xs" value={form.userOpHash} onChange={e => updateForm('userOpHash', e.target.value)} placeholder="0x...32 bytes" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-4">
          {form.circuitKey === 'ownership' && (
            <div>
              <label className="block text-sm text-slate-400 mb-2">Owner Identity Commitment</label>
              <div className="flex gap-2">
                <input className="form-input font-mono text-xs" value={form.identityCommitment} onChange={e => updateForm('identityCommitment', e.target.value)} placeholder="owner hash" />
                <button type="button" className="btn-outline !px-2 !py-1 text-[10px] whitespace-nowrap" onClick={handleCommitmentFromAddress}>Pedersen</button>
              </div>
            </div>
          )}
          {form.circuitKey === 'recovery' && (
            <>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Guardian Commitment</label>
                <input className="form-input font-mono text-xs" value={form.guardianCommitment} onChange={e => updateForm('guardianCommitment', e.target.value)} placeholder="guardian hash" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">New Owner Hash</label>
                <input className="form-input font-mono text-xs" value={form.newOwnerHash} onChange={e => updateForm('newOwnerHash', e.target.value)} placeholder="new owner hash" />
              </div>
            </>
          )}
          {form.circuitKey === 'inheritance' && (
            <>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Beneficiary Commitment</label>
                <input className="form-input font-mono text-xs" value={form.beneficiaryCommitment} onChange={e => updateForm('beneficiaryCommitment', e.target.value)} placeholder="beneficiary hash" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Inheritance ID</label>
                <input className="form-input" value={form.inheritanceId} onChange={e => updateForm('inheritanceId', e.target.value)} />
              </div>
            </>
          )}
        </div>

        <button className="btn-outline text-xs mb-4" onClick={() => setAdvancedOpen(!advancedOpen)}>
          <span className="material-icons-outlined text-sm">{advancedOpen ? 'expand_less' : 'expand_more'}</span>
          {advancedOpen ? '收起高级字段' : '展开高级字段'}
        </button>

        {advancedOpen && <div className="grid grid-cols-2 gap-4 mb-4">
          {form.circuitKey === 'inheritance' && (
            <>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Deadline</label>
                <input className="form-input" value={form.deadline} onChange={e => updateForm('deadline', e.target.value)} />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Operation Mode</label>
                <select className="form-input" value={form.operationMode} onChange={e => updateForm('operationMode', e.target.value)}>
                  <option value="0">proposeInheritance</option>
                  <option value="1">executeInheritance</option>
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">Rejected Flag</label>
                <select className="form-input" value={form.isRejected} onChange={e => updateForm('isRejected', e.target.value)}>
                  <option value="0">not rejected</option>
                  <option value="1">rejected</option>
                </select>
              </div>
            </>
          )}
          <div>
            <label className="block text-sm text-slate-400 mb-2">Public Key (64 bytes)</label>
            <textarea className="form-input font-mono text-xs min-h-24" value={form.publicKey} onChange={e => updateForm('publicKey', e.target.value)} placeholder="0x... or [byte array]" />
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-2">ECDSA Signature r+s (64 bytes)</label>
            <textarea className="form-input font-mono text-xs min-h-24" value={form.signature} onChange={e => updateForm('signature', e.target.value)} placeholder="0x...64 bytes" />
          </div>
        </div>}

        <label className="flex items-center gap-2 text-xs text-slate-400 mb-4">
          <input type="checkbox" checked={form.encodeSignature} onChange={e => updateForm('encodeSignature', e.target.checked)} />
          返回 abi.encode(authType, identityCommitment, zkProof)
        </label>

        {generating ? (
          <div className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04] text-sm text-slate-400">
            正在调用 ZK Prover...
          </div>
        ) : (
          <div className="flex gap-3">
            <button className="btn-outline" onClick={handleBuildInputs}>
              <span className="material-icons-outlined text-sm">input</span>构造 Witness Inputs
            </button>
            <button className="btn-primary" onClick={handleGenerate}>
              <span className="material-icons-outlined text-sm">memory</span>生成 ZK 证明
            </button>
          </div>
        )}

        {error && (
          <div className="mt-4 p-4 rounded-lg border border-red-500/20 bg-red-500/10 text-red-300 text-xs">
            {error}
          </div>
        )}

        {result && (
          <div className="mt-4 p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs text-slate-500">结果</p>
              {result.signature && pendingRequest && (
                <button className="btn-primary text-xs" onClick={handleCopySignatureAndReturn}>
                  <span className="material-icons-outlined text-sm">content_copy</span>复制签名并返回
                </button>
              )}
            </div>
            <pre className="text-[10px] text-slate-300 overflow-auto max-h-80 whitespace-pre-wrap">{JSON.stringify(result, null, 2)}</pre>
          </div>
        )}
      </div>

      <div className="glass-card">
        <h3 className="font-semibold mb-4">证明记录</h3>
        <div className="space-y-2">
          {records.length === 0 && (
            <div className="p-4 text-sm text-slate-500 bg-white/[0.02] rounded-lg">暂无证明记录</div>
          )}
          {records.map(p => (
            <div key={p.id} className="flex items-center justify-between p-3 bg-white/[0.02] rounded-lg">
              <div className="flex items-center gap-3">
                <div className={`w-8 h-8 rounded-lg ${p.hasProof ? 'bg-emerald-500/10' : 'bg-amber-500/10'} flex items-center justify-center`}>
                  <span className={`material-icons-outlined ${p.hasProof ? 'text-emerald-400' : 'text-amber-300'} text-sm`}>{p.hasProof ? 'check_circle' : 'pending'}</span>
                </div>
                <div>
                  <p className="text-sm font-medium capitalize">{p.circuit}</p>
                  <p className="text-xs text-slate-500">{p.createdAt}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-400">authType: {p.authType}</p>
                <p className="text-xs text-slate-500">{p.proverEnabled ? '实际证明' : '证明器未启用'}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
