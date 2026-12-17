import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

const ROLES = [
  { value: 'owner', label: '所有者', en: 'Owner', desc: '创建与掌控智能账户', icon: 'account_balance_wallet' },
  { value: 'guardian', label: '守护者', en: 'Guardian', desc: '参与社交恢复投票', icon: 'shield' },
  { value: 'beneficiary', label: '受益人', en: 'Beneficiary', desc: '发起与执行继承', icon: 'volunteer_activism' },
];

export default function Register() {
  const [form, setForm] = useState({ username: '', email: '', password: '', role: 'owner', eth_address: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await register(form);
      navigate('/');
    } catch (err) {
      setError(err.message || '注册失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden lg:grid lg:grid-cols-[1.02fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.06] p-12 lg:flex xl:p-16">
        <div className="glow-orb -left-24 top-8 h-[440px] w-[440px] bg-accent/25" />
        <div className="glow-orb -right-24 bottom-0 h-[380px] w-[380px] bg-cyan/10" />
        <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />

        <div className="relative flex items-center gap-3">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-gradient shadow-glow">
            <span className="material-icons-outlined text-[22px] text-white">shield</span>
            <span className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/25" />
          </div>
          <div>
            <p className="font-display text-[17px] font-semibold tracking-tight text-white">AnonAA</p>
            <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-slate-600">Privacy Wallet</p>
          </div>
        </div>

        <div className="relative max-w-xl">
          <p className="eyebrow">Create your identity</p>
          <h1 className="mt-4 font-display text-[46px] font-semibold leading-[1.06] tracking-tight text-white">
            你的身份，
            <br />
            由你
            <span className="gradient-text"> 定义</span>。
          </h1>
          <p className="mt-5 max-w-md text-sm leading-7 text-slate-500">
            一个邮箱即可加入。注册时会把你的以太坊地址转换为 Pedersen 承诺，链上只保存承诺，不暴露真实身份。
          </p>

          <div className="mt-9 space-y-2.5">
            {ROLES.map(role => (
              <div key={role.value} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
                <div className="icon-box !h-9 !w-9 text-accent-light">
                  <span className="material-icons-outlined text-[18px]">{role.icon}</span>
                </div>
                <div>
                  <p className="text-[13px] font-medium text-white">{role.label} <span className="text-[10px] text-slate-600">{role.en}</span></p>
                  <p className="text-[11px] text-slate-600">{role.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-3 text-[11px] text-slate-600">
          <span className="badge"><span className="badge-dot bg-emerald-400" /> Pedersen Commitment</span>
          <span>隐私优先</span>
        </div>
      </div>

      <div className="relative flex min-h-screen items-center justify-center px-5 py-12">
        <div className="w-full max-w-[440px]">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-gradient shadow-glow">
              <span className="material-icons-outlined text-[20px] text-white">shield</span>
            </div>
            <div>
              <p className="font-display text-[16px] font-semibold text-white">AnonAA</p>
              <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-slate-600">Privacy Wallet</p>
            </div>
          </div>

          <p className="eyebrow">Get started</p>
          <h2 className="mt-2 font-display text-[30px] font-semibold tracking-tight text-white">创建身份</h2>
          <p className="mt-2 text-sm text-slate-500">选择角色，加入 AnonAA 的无私钥身份体系。</p>

          <form onSubmit={handleSubmit} className="mt-8">
            <div className="mb-5">
              <label className="form-label">选择角色</label>
              <div className="grid grid-cols-3 gap-2">
                {ROLES.map(role => (
                  <button
                    key={role.value}
                    type="button"
                    onClick={() => setForm(prev => ({ ...prev, role: role.value }))}
                    className={`rounded-2xl border p-3 text-left transition-all ${
                      form.role === role.value
                        ? 'border-accent/40 bg-accent/[0.07] shadow-glow'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12]'
                    }`}
                  >
                    <span className={`material-icons-outlined text-[20px] ${form.role === role.value ? 'text-accent-light' : 'text-slate-500'}`}>
                      {role.icon}
                    </span>
                    <p className={`mt-2 text-[12px] font-medium ${form.role === role.value ? 'text-white' : 'text-slate-300'}`}>{role.label}</p>
                    <p className="mt-0.5 text-[9px] text-slate-600">{role.en}</p>
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-200">
                <span className="material-icons-outlined text-[16px]">error_outline</span>
                {error}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="form-label">用户名</label>
                <input
                  type="text"
                  className="form-input"
                  value={form.username}
                  onChange={event => setForm(prev => ({ ...prev, username: event.target.value }))}
                  placeholder="3-50 字符"
                  required
                  minLength={3}
                />
              </div>
              <div>
                <label className="form-label">邮箱</label>
                <input
                  type="email"
                  className="form-input"
                  value={form.email}
                  onChange={event => setForm(prev => ({ ...prev, email: event.target.value }))}
                  placeholder="your@email.com"
                  required
                />
              </div>
            </div>

            <div className="mt-3">
              <label className="form-label">密码</label>
              <input
                type="password"
                className="form-input"
                value={form.password}
                onChange={event => setForm(prev => ({ ...prev, password: event.target.value }))}
                placeholder="至少 6 位"
                required
                minLength={6}
              />
            </div>

            <div className="mt-3">
              <label className="form-label">以太坊地址（可选）</label>
              <input
                type="text"
                className="form-input font-mono text-xs"
                value={form.eth_address}
                onChange={event => setForm(prev => ({ ...prev, eth_address: event.target.value }))}
                placeholder="0x…（注册时计算 Pedersen 承诺）"
              />
              <p className="form-hint">链上仅保存该地址的 Pedersen 承诺，不保存明文地址。</p>
            </div>

            <button type="submit" disabled={loading} className="btn-primary mt-6 w-full py-3">
              {loading ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <>
                  创建身份
                  <span className="material-icons-outlined text-[18px]">arrow_forward</span>
                </>
              )}
            </button>
          </form>

          <p className="mt-5 text-center text-[13px] text-slate-500">
            已有账户？
            <Link to="/login" className="ml-1 font-medium text-accent-light transition-colors hover:text-white">
              登录
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
