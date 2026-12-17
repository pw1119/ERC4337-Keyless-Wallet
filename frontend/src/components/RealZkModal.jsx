import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { generateRealZk, prepareRealZk } from '../utils/zkFlow';

const STEPS = [
  { key: 'signing', label: '签名 UserOperation', detail: 'MetaMask 对 EIP-191 消息签名', icon: 'draw' },
  { key: 'checking', label: '校验角色承诺', detail: '确认签名地址的 Pedersen 身份', icon: 'fingerprint' },
  { key: 'proving', label: '生成 UltraPlonk 证明', detail: 'nargo 0.6 · 约 30–90 秒', icon: 'memory' },
  { key: 'submitting', label: '提交到 EntryPoint', detail: '真实 verifier 链上校验', icon: 'hub' },
];

const ORDER = ['signing', 'checking', 'proving', 'submitting', 'done'];

function short(value, head = 10, tail = 6) {
  if (!value) return '—';
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export default function RealZkModal({ open, request, onClose, onSubmit, onSuccess }) {
  const [stage, setStage] = useState('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [signed, setSigned] = useState(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (open) {
      setStage('idle');
      setError('');
      setResult(null);
      setSigned(null);
      setRunning(false);
    }
  }, [open, request?.userOpHash]);

  const circuit = request?.circuitKey || 'ownership';
  const expected = request?.identityCommitment || request?.guardianCommitment || request?.beneficiaryCommitment;
  const currentIndex = ORDER.indexOf(stage === 'error' ? 'idle' : stage);
  const done = stage === 'done';

  const meta = useMemo(() => ([
    { label: 'Circuit', value: circuit.toUpperCase() },
    { label: 'Role Commitment', value: expected ? short(expected, 12, 8) : '—', mono: true },
    { label: 'UserOpHash', value: request?.userOpHash ? short(request.userOpHash) : '—', mono: true },
  ]), [circuit, expected, request?.userOpHash]);

  if (!open || !request) return null;

  const run = async () => {
    setRunning(true);
    setError('');
    setStage('signing');
    try {
      const prepared = await prepareRealZk({
        userOpHash: request.userOpHash,
        expectedCommitment: expected,
        account: request.account,
        onStage: setStage,
      });
      setSigned(prepared);
      const proof = await generateRealZk({
        circuitKey: circuit,
        data: request,
        signed: prepared,
        identityCommitment: expected,
        onStage: setStage,
      });
      setStage('submitting');
      const res = await onSubmit(proof.signature, proof);
      setResult({ ...proof, ...(res || {}) });
      setStage('done');
      toast.success(request.successMessage || '真实 ZK 操作已完成');
      onSuccess?.(res, proof);
    } catch (err) {
      setError(err?.friendlyMessage || err?.message || '真实 ZK 流程失败');
      setStage('error');
    } finally {
      setRunning(false);
    }
  };

  const close = () => {
    if (running) return;
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="modal-panel max-w-[580px] animate-slide-up">
        <div className="relative overflow-hidden border-b border-white/[0.06] px-6 pb-5 pt-6">
          <div className="glow-orb -right-10 -top-24 h-56 w-56 bg-accent/25" />
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-gradient shadow-glow">
              <span className="material-icons-outlined text-[24px] text-white">verified_user</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="eyebrow">Real ZK Pipeline</p>
              <h3 className="mt-1 font-display text-[20px] font-semibold tracking-tight text-white">
                {request.title || '完成真实 ZK 签名'}
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-6 text-slate-500">
                {request.subtitle || '使用 MetaMask 对 UserOperation 签名，后端生成 UltraPlonk 证明后提交链上。'}
              </p>
            </div>
            <button className="btn-icon !h-9 !w-9" onClick={close} disabled={running}>
              <span className="material-icons-outlined text-[18px]">close</span>
            </button>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2">
            {meta.map(item => (
              <div key={item.label} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-slate-600">{item.label}</p>
                <p className={`mt-1 truncate text-[12px] font-medium text-slate-200 ${item.mono ? 'font-mono' : ''}`}>
                  {item.value}
                </p>
              </div>
            ))}
          </div>

          {signed?.address && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
              <span className="material-icons-outlined text-[15px] text-accent-light">account_circle</span>
              <span className="text-[11px] text-slate-500">签名账户</span>
              <span className="ml-auto font-mono text-[11px] text-slate-200">{short(signed.address, 10, 8)}</span>
              {signed.commitment && (
                <span className="badge border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                  <span className="badge-dot bg-emerald-400" />
                  承诺匹配
                </span>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-5">
          <div className="space-y-1">
            {STEPS.map((step, index) => {
              const active = stage === step.key;
              const complete = currentIndex > index || done;
              return (
                <div key={step.key} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
                  <div
                    className={`step-dot ${
                      complete
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : active
                          ? 'border-accent/40 bg-accent/10 text-accent-light shadow-glow'
                          : 'border-white/[0.08] bg-white/[0.02] text-slate-600'
                    }`}
                  >
                    {complete ? (
                      <span className="material-icons-outlined text-[18px]">check</span>
                    ) : active ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent-light border-t-transparent" />
                    ) : (
                      <span className="material-icons-outlined text-[18px]">{step.icon}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[13px] font-medium ${complete || active ? 'text-white' : 'text-slate-500'}`}>
                      {step.label}
                    </p>
                    <p className="text-[11px] text-slate-600">{step.detail}</p>
                  </div>
                  {active && <span className="text-[10px] font-medium text-accent-light">进行中</span>}
                </div>
              );
            })}
          </div>

          {stage === 'proving' && (
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.04]">
              <div className="h-full w-1/3 animate-[shimmer_1.6s_linear_infinite] rounded-full bg-accent-gradient" style={{ backgroundSize: '200% 100%' }} />
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3">
              <span className="material-icons-outlined text-[18px] text-rose-400">error_outline</span>
              <p className="text-[12px] leading-5 text-rose-200">{error}</p>
            </div>
          )}

          {done && (
            <div className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <span className="material-icons-outlined text-[18px] text-emerald-400">check_circle</span>
                <p className="text-[13px] font-medium text-emerald-200">真实 ZK 证明已通过链上校验</p>
              </div>
              {result?.tx_hash && (
                <p className="mt-1.5 break-all font-mono text-[11px] text-emerald-300/80">tx: {result.tx_hash}</p>
              )}
              {result?.submission?.txHash && !result?.tx_hash && (
                <p className="mt-1.5 break-all font-mono text-[11px] text-emerald-300/80">tx: {result.submission.txHash}</p>
              )}
              {result?.proof && (
                <p className="mt-1 text-[11px] text-emerald-300/70">
                  proof: {(result.proof.length - 2) / 2} bytes
                </p>
              )}
            </div>
          )}

          <div className="mt-5 flex gap-2.5">
            {stage === 'idle' && (
              <button className="btn-primary flex-1 py-3" onClick={run}>
                <span className="material-icons-outlined text-[18px]">bolt</span>
                签名并生成证明
              </button>
            )}
            {stage === 'error' && (
              <>
                <button className="btn-secondary flex-1" onClick={() => { setStage('idle'); setError(''); }}>
                  重试
                </button>
                <button className="btn-ghost" onClick={close}>关闭</button>
              </>
            )}
            {done && (
              <button className="btn-primary flex-1 py-3" onClick={close}>
                完成
              </button>
            )}
            {running && stage !== 'error' && (
              <div className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] py-3 text-[12px] text-slate-400">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent-light border-t-transparent" />
                正在处理，请勿关闭窗口
              </div>
            )}
          </div>

          <p className="mt-3 text-center text-[10px] text-slate-600">
            签名仅在本地由 MetaMask 完成；证明由后端 nargo 生成，链上由真实 verifier 校验。
          </p>
        </div>
      </div>
    </div>
  );
}
