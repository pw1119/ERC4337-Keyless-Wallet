import { useEffect, useState } from 'react';

export default function ConfirmModal({
  open,
  title,
  description,
  warning,
  details = [],
  confirmLabel = '确认',
  cancelLabel = '取消',
  requireText = '',
  onConfirm,
  onCancel,
  loading = false,
  variant = 'danger',
  children,
}) {
  const [input, setInput] = useState('');

  useEffect(() => {
    if (open) setInput('');
  }, [open]);

  if (!open) return null;

  const canConfirm = !requireText || input.trim() === requireText;
  const variantClass = variant === 'danger'
    ? 'border-red-500/30 bg-red-500/10 text-red-300'
    : 'border-amber-500/30 bg-amber-500/10 text-amber-300';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
      <div className="w-full max-w-lg glass-card !p-0 overflow-hidden">
        <div className="p-6 border-b border-white/[0.06]">
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${variantClass}`}>
              <span className="material-icons-outlined">warning</span>
            </div>
            <div>
              <h3 className="text-lg font-semibold">{title}</h3>
              {description && <p className="text-sm text-slate-400 mt-2 leading-6">{description}</p>}
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {warning && (
            <div className={`p-3 rounded-lg border text-xs leading-5 ${variantClass}`}>
              {warning}
            </div>
          )}

          {details.length > 0 && (
            <div className="space-y-2">
              {details.map(item => (
                <div key={item.label} className="flex items-start justify-between gap-4 p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                  <span className="text-xs text-slate-500">{item.label}</span>
                  <span className="text-xs text-slate-300 font-mono text-right break-all">{item.value || '—'}</span>
                </div>
              ))}
            </div>
          )}

          {children}

          {requireText && (
            <div>
              <label className="block text-xs text-slate-400 mb-2">请输入 “{requireText}” 以继续</label>
              <input className="form-input" value={input} onChange={e => setInput(e.target.value)} autoFocus />
            </div>
          )}
        </div>

        <div className="p-6 border-t border-white/[0.06] flex justify-end gap-3">
          <button type="button" className="btn-outline" onClick={onCancel} disabled={loading}>{cancelLabel}</button>
          <button type="button" className="btn-primary" onClick={onConfirm} disabled={loading || !canConfirm}>
            {loading ? '处理中...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
