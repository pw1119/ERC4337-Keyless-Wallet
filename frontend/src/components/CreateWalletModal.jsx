import { useMemo, useState } from 'react';
import { zkAPI } from '../services/api';

const emptyGuardian = { alias: '', guardian_hash: '' };
const emptyBeneficiary = { alias: '', beneficiary_hash: '' };

export default function CreateWalletModal({ open, loading, onCancel, onCreate }) {
  const [step, setStep] = useState(1);
  const [commitKey, setCommitKey] = useState('');
  const [form, setForm] = useState({
    name: '',
    wallet_type: 'erc4337',
    account_address: '',
    owner_hash: '',
    recovery_threshold: 2,
    pending_days: 1,
    guardians: [{ ...emptyGuardian }],
    beneficiaries: [{ ...emptyBeneficiary }],
  });

  const validGuardians = useMemo(() => form.guardians.filter(item => item.guardian_hash.trim()), [form.guardians]);
  const validBeneficiaries = useMemo(() => form.beneficiaries.filter(item => item.beneficiary_hash.trim()), [form.beneficiaries]);
  const maxThreshold = Math.max(validGuardians.length, 1);

  if (!open) return null;

  const update = (key, value) => setForm(prev => ({ ...prev, [key]: value }));
  const computeCommitment = async (key, setter) => {
    const address = window.prompt('输入 ETH 地址（0x...），将计算 Pedersen 身份承诺');
    if (!address) return;
    setCommitKey(key);
    try {
      const res = await zkAPI.commit([address.trim()]);
      const commitment = res.data?.commitments?.[0];
      if (!commitment) throw new Error('后端未返回承诺值');
      setter(commitment);
    } catch (err) {
      window.alert(err?.friendlyMessage || err.message || '计算 Pedersen 承诺失败');
    } finally {
      setCommitKey('');
    }
  };
  const updateGuardian = (index, key, value) => setForm(prev => ({
    ...prev,
    guardians: prev.guardians.map((item, i) => i === index ? { ...item, [key]: value } : item),
  }));
  const updateBeneficiary = (index, key, value) => setForm(prev => ({
    ...prev,
    beneficiaries: prev.beneficiaries.map((item, i) => i === index ? { ...item, [key]: value } : item),
  }));
  const addGuardian = () => update('guardians', [...form.guardians, { ...emptyGuardian }]);
  const addBeneficiary = () => update('beneficiaries', [...form.beneficiaries, { ...emptyBeneficiary }]);
  const removeGuardian = (index) => update('guardians', form.guardians.filter((_, i) => i !== index));
  const removeBeneficiary = (index) => update('beneficiaries', form.beneficiaries.filter((_, i) => i !== index));

  const submit = () => onCreate({
    name: form.name.trim(),
    wallet_type: form.wallet_type,
    account_address: form.account_address.trim(),
    owner_hash: form.owner_hash.trim(),
    recovery_threshold: Math.min(Number(form.recovery_threshold) || 1, maxThreshold),
    pending_period: Math.max(Number(form.pending_days) || 1, 1) * 86400,
    guardians: validGuardians,
    beneficiaries: validBeneficiaries,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
      <div className="w-full max-w-3xl glass-card !p-0 overflow-hidden">
        <div className="p-6 border-b border-white/[0.06] flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold">创建智能钱包</h3>
            <p className="text-xs text-slate-500 mt-2">完成基础配置后会保存到后端；链上部署仍需使用已接入的 ERC-4337 部署/演示流程。</p>
          </div>
          <button className="btn-outline !px-3 !py-2" onClick={onCancel} disabled={loading}>关闭</button>
        </div>

        <div className="px-6 pt-5">
          <div className="flex items-center gap-2 mb-2">
            {[1, 2, 3, 4].map(item => (
              <div key={item} className={`flex-1 h-1.5 rounded-full transition-colors ${item < step ? 'bg-emerald-500' : item === step ? 'bg-accent animate-pulse' : 'bg-white/[0.06]'}`}></div>
            ))}
          </div>
          <div className="flex justify-between text-[10px] text-slate-500 px-1">
            {['\u57fa\u7840\u914d\u7f6e', '\u5b88\u62a4\u8005', '\u53d7\u76ca\u4eba', '\u786e\u8ba4'].map((label, i) => (
              <span key={label} className={i + 1 === step ? 'text-accent font-semibold' : i + 1 < step ? 'text-emerald-400' : ''}>{label}</span>
            ))}
          </div>
        </div>

        <div className="p-6 min-h-[420px]">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-2">钱包名称</label>
                <input className="form-input" value={form.name} onChange={e => update('name', e.target.value)} placeholder="例如：主智能账户" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-slate-400 mb-2">钱包类型</label>
                  <select className="form-input" value={form.wallet_type} onChange={e => update('wallet_type', e.target.value)}>
                    <option value="erc4337">ERC-4337 智能账户</option>
                    <option value="eoa">EOA 记录</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-2">Owner Hash</label>
                  <div className="flex gap-2">
                    <input className="form-input font-mono text-xs" value={form.owner_hash} onChange={e => update('owner_hash', e.target.value)} placeholder="0x..." />
                    <button type="button" className="btn-outline !px-2 !py-1 text-[10px] whitespace-nowrap" onClick={() => computeCommitment('owner', value => update('owner_hash', value))} disabled={commitKey === 'owner'}>
                      {commitKey === 'owner' ? '...' : 'Pedersen'}
                    </button>
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">智能账户地址</label>
                <input className="form-input font-mono text-xs" value={form.account_address} onChange={e => update('account_address', e.target.value)} placeholder="已部署则填写 0x...；未部署可留空" />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-semibold">守护者</h4>
                  <p className="text-xs text-slate-500 mt-1">填写守护者 Hash，可添加多位守护者并设置恢复阈值。</p>
                </div>
                <button className="btn-outline text-xs" onClick={addGuardian}><span className="material-icons-outlined text-sm">person_add</span>添加</button>
              </div>
              <div className="space-y-3">
                {form.guardians.map((item, index) => (
                  <div key={index} className="grid grid-cols-[1fr_2fr_auto] gap-3 items-center">
                    <input className="form-input" value={item.alias} onChange={e => updateGuardian(index, 'alias', e.target.value)} placeholder="标签" />
                    <div className="flex gap-2">
                      <input className="form-input font-mono text-xs" value={item.guardian_hash} onChange={e => updateGuardian(index, 'guardian_hash', e.target.value)} placeholder="guardian hash" />
                      <button type="button" className="btn-outline !px-2 !py-1 text-[10px] whitespace-nowrap" onClick={() => computeCommitment(`guardian-${index}`, value => updateGuardian(index, 'guardian_hash', value))} disabled={commitKey === `guardian-${index}`}>
                        {commitKey === `guardian-${index}` ? '...' : 'Pedersen'}
                      </button>
                    </div>
                    <button className="btn-outline !px-3" onClick={() => removeGuardian(index)} disabled={form.guardians.length === 1}><span className="material-icons-outlined text-sm">delete</span></button>
                  </div>
                ))}
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">恢复阈值：{Math.min(Number(form.recovery_threshold) || 1, maxThreshold)}/{validGuardians.length || 1}</label>
                <input type="range" min="1" max={maxThreshold} value={Math.min(Number(form.recovery_threshold) || 1, maxThreshold)} onChange={e => update('recovery_threshold', e.target.value)} className="w-full" />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-semibold">受益人</h4>
                  <p className="text-xs text-slate-500 mt-1">受益人可在等待期结束后发起继承执行。</p>
                </div>
                <button className="btn-outline text-xs" onClick={addBeneficiary}><span className="material-icons-outlined text-sm">person_add</span>添加</button>
              </div>
              <div className="space-y-3">
                {form.beneficiaries.map((item, index) => (
                  <div key={index} className="grid grid-cols-[1fr_2fr_auto] gap-3 items-center">
                    <input className="form-input" value={item.alias} onChange={e => updateBeneficiary(index, 'alias', e.target.value)} placeholder="标签" />
                    <div className="flex gap-2">
                      <input className="form-input font-mono text-xs" value={item.beneficiary_hash} onChange={e => updateBeneficiary(index, 'beneficiary_hash', e.target.value)} placeholder="beneficiary hash" />
                      <button type="button" className="btn-outline !px-2 !py-1 text-[10px] whitespace-nowrap" onClick={() => computeCommitment(`beneficiary-${index}`, value => updateBeneficiary(index, 'beneficiary_hash', value))} disabled={commitKey === `beneficiary-${index}`}>
                        {commitKey === `beneficiary-${index}` ? '...' : 'Pedersen'}
                      </button>
                    </div>
                    <button className="btn-outline !px-3" onClick={() => removeBeneficiary(index)} disabled={form.beneficiaries.length === 1}><span className="material-icons-outlined text-sm">delete</span></button>
                  </div>
                ))}
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-2">继承等待期（天）</label>
                <input type="number" min="1" className="form-input" value={form.pending_days} onChange={e => update('pending_days', e.target.value)} />
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              {[
                ['钱包名称', form.name || '未填写'],
                ['钱包类型', form.wallet_type],
                ['账户地址', form.account_address || '未部署'],
                ['Owner Hash', form.owner_hash || '0x'],
                ['守护者数量', validGuardians.length],
                ['恢复阈值', `${Math.min(Number(form.recovery_threshold) || 1, maxThreshold)}/${validGuardians.length || 1}`],
                ['受益人数量', validBeneficiaries.length],
                ['继承等待期', `${form.pending_days || 1} 天`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-4 p-3 bg-white/[0.02] rounded-lg border border-white/[0.04]">
                  <span className="text-xs text-slate-500">{label}</span>
                  <span className="text-xs text-slate-300 font-mono text-right break-all">{value}</span>
                </div>
              ))}
              <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/10 text-xs text-amber-300">确认后将创建后端钱包记录并保存守护者/受益人配置。</div>
              <div className="p-3 rounded-lg border border-cyan/20 bg-cyan/5 text-xs text-cyan">
                <p className="font-semibold mb-1">下一步：在钱包卡片中部署到链上</p>
                <p className="text-slate-400">创建完成后，在「钱包管理」卡片上点击「部署到链上」，用 MetaMask 调用 AccountFactory 完成真实部署，账户随即可用于 ERC-4337 操作。</p>
              </div>
            </div>
          )}
        </div>

        <div className="p-6 border-t border-white/[0.06] flex justify-between">
          <button className="btn-outline" onClick={() => setStep(Math.max(step - 1, 1))} disabled={step === 1 || loading}>上一步</button>
          {step < 4 ? (
            <button className="btn-primary" onClick={() => setStep(Math.min(step + 1, 4))} disabled={step === 1 && !form.name.trim()}>下一步</button>
          ) : (
            <button className="btn-primary" onClick={submit} disabled={loading || !form.name.trim()}>{loading ? '创建中...' : '确认创建'}</button>
          )}
        </div>
      </div>
    </div>
  );
}
