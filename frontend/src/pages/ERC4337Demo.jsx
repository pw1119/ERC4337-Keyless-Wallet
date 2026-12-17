import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { blockchainAPI, bundlerAPI, paymasterAPI, zkAPI } from '../services/api';

export default function ERC4337Demo() {
  const [network, setNetwork] = useState(null);
  const [bundlerStatus, setBundlerStatus] = useState(null);
  const [paymasterStatus, setPaymasterStatus] = useState(null);
  const [circuits, setCircuits] = useState([]);
  const [form, setForm] = useState({ sender: '', to: '', value: '0', nonceKey: '0', operationType: 'transfer' });
  const [userOp, setUserOp] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState('');

  useEffect(() => {
    Promise.allSettled([
      blockchainAPI.getNetwork(),
      bundlerAPI.getStatus(),
      paymasterAPI.getStatus(),
      zkAPI.getCircuits(),
    ]).then(([networkRes, bundlerRes, paymasterRes, circuitsRes]) => {
      const failed = [networkRes, bundlerRes, paymasterRes, circuitsRes].filter(item => item.status === 'rejected');
      if (failed.length > 0) toast.error('部分 ERC-4337 状态加载失败，请检查后端或链服务');
      if (networkRes.status === 'fulfilled') {
        const data = networkRes.value.data;
        setNetwork(data);
        setForm(prev => ({
          ...prev,
          sender: prev.sender || (data.mockAccount && data.mockAccount !== '0x0000000000000000000000000000000000000000' ? data.mockAccount : data.smartAccount) || '',
          to: prev.to || (data.mockAccount && data.mockAccount !== '0x0000000000000000000000000000000000000000' ? data.mockAccount : data.smartAccount) || '',
        }));
      }
      if (bundlerRes.status === 'fulfilled') setBundlerStatus(bundlerRes.value.data);
      if (paymasterRes.status === 'fulfilled') setPaymasterStatus(paymasterRes.value.data);
      if (circuitsRes.status === 'fulfilled') setCircuits(circuitsRes.value.data || []);
    }).catch(err => toast.error(err?.friendlyMessage || err?.message || 'ERC-4337 状态加载失败'));
  }, []);

  const runStep = async (step, fn) => {
    setLoading(step);
    setResult(null);
    try {
      const data = await fn();
      setResult({ ok: true, step, data });
      return data;
    } catch (err) {
      const message = err?.friendlyMessage || err?.message || `${step} failed`;
      toast.error(message);
      setResult({ ok: false, step, error: message });
      return null;
    } finally {
      setLoading('');
    }
  };

  const buildUserOp = async () => runStep('build', async () => {
    const encoded = await bundlerAPI.encodeCallData({
      type: 'transfer',
      params: {
        to: form.to,
        value: form.value || '0',
      },
    });
    const built = await bundlerAPI.buildUserOp({
      sender: form.sender,
      callData: encoded.data.callData,
      nonceKey: form.nonceKey || '0',
    });
    setUserOp(built.data.userOp);
    return built.data;
  });

  const sponsorUserOp = async () => runStep('sponsor', async () => {
    if (!userOp) throw new Error('请先构造 UserOperation');
    const sponsored = await paymasterAPI.sponsor(userOp, { operationType: form.operationType });
    setUserOp(sponsored.data.userOp);
    return sponsored.data;
  });

  const simulateUserOp = async () => runStep('simulate', async () => {
    if (!userOp) throw new Error('请先构造 UserOperation');
    const simulated = await bundlerAPI.simulateValidation(userOp);
    return simulated.data;
  });

  const enqueueUserOp = async () => runStep('mempool', async () => {
    if (!userOp) throw new Error('请先构造 UserOperation');
    const sent = await bundlerAPI.sendUserOperation(userOp, { allowInvalid: true });
    const mempool = await bundlerAPI.getMempool();
    setBundlerStatus(prev => prev ? { ...prev, mempoolSize: mempool.data.length } : prev);
    return { sent: sent.data, mempool: mempool.data };
  });

  const handleOps = async () => runStep('handleOps', async () => {
    const handled = await bundlerAPI.handleOps({ maxOps: 5 });
    const status = await bundlerAPI.getStatus();
    setBundlerStatus(status.data);
    return handled.data;
  });

  const runRealClosedLoop = async () => runStep('real-aa-closed-loop', async () => {
    const result = await bundlerAPI.runMockClosedLoop({
      sender: form.sender || network?.mockAccount,
      to: form.to || network?.mockAccount,
      value: form.value || '0',
      nonceKey: form.nonceKey || '0',
    });
    const status = await bundlerAPI.getStatus();
    setBundlerStatus(status.data);
    setUserOp(result.data.userOp);
    return result.data;
  });

  const runSmartAccountClosedLoop = async () => runStep('smart-account-aa-closed-loop', async () => {
    const result = await bundlerAPI.runSmartAccountClosedLoop({
      to: form.to || network?.demoSmartAccount || network?.smartAccount,
      value: form.value || '0',
      nonceKey: form.nonceKey || '0',
    });
    const status = await bundlerAPI.getStatus();
    setBundlerStatus(status.data);
    setUserOp(result.data.userOp);
    return result.data;
  });

  const statusCards = [
    { label: 'EntryPoint', value: network?.entryPoint, icon: 'input', color: 'accent' },
    { label: 'Smart Account', value: network?.smartAccount, icon: 'account_balance_wallet', color: 'emerald-400' },
    { label: 'Demo Smart', value: network?.demoSmartAccount, icon: 'verified_user', color: 'cyan' },
    { label: 'Mock Account', value: network?.mockAccount, icon: 'science', color: 'purple-400' },
    { label: 'Paymaster', value: paymasterStatus?.paymasterAddress || network?.paymaster, icon: 'local_gas_station', color: paymasterStatus?.enabled ? 'cyan' : 'amber-300' },
    { label: 'Mempool', value: `${bundlerStatus?.mempoolSize ?? 0} UserOps`, icon: 'hub', color: 'accent' },
  ];

  return (
    <div className="animate-slide-up">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold">ERC-4337 演示台</h2>
          <p className="text-sm text-slate-500 mt-2">用于演示 UserOperation Builder、Paymaster 策略、Bundler mempool、simulateValidation 与 handleOps。</p>
        </div>
        <div className="px-3 py-1.5 rounded-lg bg-cyan/10 border border-cyan/20 text-cyan text-xs">
          Chain ID: {network?.network?.chainId || '—'}
        </div>
      </div>

      <div className="grid grid-cols-6 gap-4 mb-6">
        {statusCards.map(card => (
          <div key={card.label} className="glass-card !p-4">
            <div className="flex items-center gap-3 mb-3">
              <span className={`material-icons-outlined text-${card.color}`}>{card.icon}</span>
              <p className="text-xs text-slate-500">{card.label}</p>
            </div>
            <p className="text-xs font-mono text-slate-300 break-all">{card.value || '—'}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-6">
        <div className="glass-card col-span-1">
          <h3 className="font-semibold mb-4">构造参数</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-xs text-slate-500 mb-2">Sender / MockAccount 或 SmartAccount</label>
              <input className="form-input font-mono text-xs" value={form.sender} onChange={e => setForm({ ...form, sender: e.target.value })} placeholder="0x..." />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-2">To</label>
              <input className="form-input font-mono text-xs" value={form.to} onChange={e => setForm({ ...form, to: e.target.value })} placeholder="0x..." />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-2">Value (wei)</label>
              <input className="form-input" value={form.value} onChange={e => setForm({ ...form, value: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-2">Nonce Key</label>
              <input className="form-input" value={form.nonceKey} onChange={e => setForm({ ...form, nonceKey: e.target.value })} placeholder="0" />
              <p className="text-[10px] text-slate-500 mt-1">用于 EntryPoint.getNonce(sender, key)，支持并发 UserOperation 通道。</p>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-2">Operation Type</label>
              <select className="form-input" value={form.operationType} onChange={e => setForm({ ...form, operationType: e.target.value })}>
                <option value="transfer">transfer</option>
                <option value="recovery">recovery</option>
                <option value="inheritance">inheritance</option>
              </select>
            </div>
            <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/10 text-xs text-amber-300">
              更新 backend/.env 后需要重启后端。MockAccount 可用于本地跑通 AA 流程，正式 SmartAccount 仍需要真实 ZK proof 签名。
            </div>
          </div>
        </div>

        <div className="glass-card col-span-2">
          <h3 className="font-semibold mb-4">执行流程</h3>
          <div className="grid grid-cols-3 gap-2 mb-4 text-xs">
            <div className={`p-2 rounded-lg border ${network?.mockAccount && network.mockAccount !== '0x' + '0'.repeat(40) ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-400' : 'border-amber-500/20 bg-amber-500/5 text-amber-300'}`}>
              MockAccount: {network?.mockAccount && network.mockAccount !== '0x' + '0'.repeat(40) ? '已部署 ✓' : '未部署 — npm run deploy:mock-account'}
            </div>
            <div className={`p-2 rounded-lg border ${network?.demoSmartAccount && network.demoSmartAccount !== '0x' + '0'.repeat(40) ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-400' : 'border-amber-500/20 bg-amber-500/5 text-amber-300'}`}>
              DemoSmartAccount: {network?.demoSmartAccount && network.demoSmartAccount !== '0x' + '0'.repeat(40) ? '已部署 ✓' : '未部署 — npm run deploy:demo-smart-account'}
            </div>
            <div className={`p-2 rounded-lg border ${bundlerStatus?.entryPointBalance && Number(bundlerStatus.entryPointBalance) > 0 ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-400' : 'border-amber-500/20 bg-amber-500/5 text-amber-300'}`}>
              EntryPoint Deposit: {bundlerStatus?.entryPointBalance && Number(bundlerStatus.entryPointBalance) > 0 ? '充足 ✓' : '余额为 0 或未查询'}
            </div>
          </div>
          <div className="grid grid-cols-7 gap-2 mb-5">
            <button className="btn-primary justify-center text-xs" disabled={!!loading} onClick={buildUserOp}>{loading === 'build' ? '构造中...' : '1 构造'}</button>
            <button className="btn-outline justify-center text-xs" disabled={!!loading || !userOp} onClick={sponsorUserOp}>{loading === 'sponsor' ? '赞助中...' : '2 赞助'}</button>
            <button className="btn-outline justify-center text-xs" disabled={!!loading || !userOp} onClick={simulateUserOp}>{loading === 'simulate' ? '模拟中...' : '3 模拟'}</button>
            <button className="btn-outline justify-center text-xs" disabled={!!loading || !userOp} onClick={enqueueUserOp}>{loading === 'mempool' ? '入池中...' : '4 入池'}</button>
            <button className="btn-outline justify-center text-xs" disabled={!!loading} onClick={handleOps}>{loading === 'handleOps' ? '提交中...' : '5 打包'}</button>
            <button className="btn-primary justify-center text-xs" disabled={!!loading || !network?.mockAccount || network.mockAccount === '0x' + '0'.repeat(40)} onClick={runRealClosedLoop} title={!network?.mockAccount || network.mockAccount === '0x' + '0'.repeat(40) ? '需要先部署 MockAccount' : ''}>{loading === 'real-aa-closed-loop' ? '闭环中...' : '6 真闭环'}</button>
            <button className="btn-primary justify-center text-xs" disabled={!!loading || !network?.demoSmartAccount || network.demoSmartAccount === '0x' + '0'.repeat(40)} onClick={runSmartAccountClosedLoop} title={!network?.demoSmartAccount || network.demoSmartAccount === '0x' + '0'.repeat(40) ? '需要先部署 DemoSmartAccount' : ''}>{loading === 'smart-account-aa-closed-loop' ? '强闭环中...' : '7 强闭环'}</button>
          </div>

          <div className="grid grid-cols-2 gap-4 mb-5">
            <div className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500 mb-2">Paymaster 策略</p>
              <p className={`text-sm font-semibold ${paymasterStatus?.enabled ? 'text-emerald-400' : 'text-amber-300'}`}>{paymasterStatus?.enabled ? '已启用' : '已禁用'}</p>
              <p className="text-[10px] text-slate-500 mt-1">Deposit: {paymasterStatus?.deposit ?? '—'} ETH</p>
              <p className="text-[10px] text-slate-500 mt-1">Daily Limit: {paymasterStatus?.dailyLimit ?? '—'}</p>
              <p className="text-[10px] text-slate-500 mt-1 font-mono break-all">Signer: {paymasterStatus?.signerAddress || '—'}</p>
            </div>
            <div className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <p className="text-xs text-slate-500 mb-2">ZK Circuits</p>
              <p className="text-sm font-semibold text-cyan">{circuits.length} circuits</p>
              <p className="text-[10px] text-slate-500 mt-1">Ownership / Hash 已接入；Recovery / Inheritance 为后续扩展。</p>
            </div>
          </div>

          {userOp && (
            <div className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04] mb-5">
              <p className="text-xs text-slate-500 mb-2">当前 UserOperation</p>
              <pre className="text-[10px] text-slate-300 overflow-auto max-h-56 whitespace-pre-wrap">{JSON.stringify(userOp, null, 2)}</pre>
            </div>
          )}

          {result && (
            <div className={`p-4 rounded-lg border text-xs ${result.ok ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300' : 'border-red-500/20 bg-red-500/10 text-red-300'}`}>
              <p className="font-semibold mb-2">{result.ok ? '执行完成' : '执行失败'} · {result.step}</p>
              <pre className="overflow-auto max-h-56 whitespace-pre-wrap">{JSON.stringify(result.data || result.error, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
