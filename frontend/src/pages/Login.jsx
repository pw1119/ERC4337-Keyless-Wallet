import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

const DEMO_ACCOUNTS = [
  { label: 'Alice', role: 'Owner', email: 'alice@example.com' },
  { label: 'Bob', role: 'Guardian', email: 'bob@example.com' },
  { label: 'Carol', role: 'Owner · 恢复后', email: 'carol@example.com' },
  { label: 'Dave', role: 'Owner · 继承后', email: 'dave@example.com' },
];

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err.message || '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden lg:grid lg:grid-cols-[1.08fr_1fr]">
      {/* ── Brand panel ─────────────────────────────────── */}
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
          <p className="eyebrow">Keyless · Private · Recoverable</p>
          <h1 className="mt-4 font-display text-[46px] font-semibold leading-[1.06] tracking-tight text-white">
            无需私钥，
            <br />
            也能真正
            <span className="gradient-text"> 掌控身份</span>。
          </h1>
          <p className="mt-5 max-w-md text-sm leading-7 text-slate-500">
            基于 ERC-4337 账户抽象与 Noir 零知识证明：Owner 用 ZK 证明所有权，守护者与受益人通过 Pedersen 承诺完成社交恢复与链上继承。
          </p>

          <div className="mt-9 grid max-w-lg grid-cols-3 gap-3">
            {[
              { value: 'ERC-4337', label: '账户抽象' },
              { value: 'Noir 0.6', label: 'UltraPlonk' },
              { value: '3', label: 'ZK 电路' },
            ].map(item => (
              <div key={item.label} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
                <p className="font-display text-[15px] font-semibold text-white">{item.value}</p>
                <p className="mt-0.5 text-[10px] uppercase tracking-[0.14em] text-slate-600">{item.label}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-3 text-[11px] text-slate-600">
          <span className="badge">
            <span className="badge-dot bg-emerald-400" />
            Local Geth · 887766
          </span>
          <span>毕业设计 · 2026</span>
        </div>
      </div>

      {/* ── Form panel ──────────────────────────────────── */}
      <div className="relative flex min-h-screen items-center justify-center px-5 py-12">
        <div className="w-full max-w-[400px]">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-gradient shadow-glow">
              <span className="material-icons-outlined text-[20px] text-white">shield</span>
            </div>
            <div>
              <p className="font-display text-[16px] font-semibold text-white">AnonAA</p>
              <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-slate-600">Privacy Wallet</p>
            </div>
          </div>

          <p className="eyebrow">Welcome back</p>
          <h2 className="mt-2 font-display text-[30px] font-semibold tracking-tight text-white">登录</h2>
          <p className="mt-2 text-sm text-slate-500">继续管理你的无私钥智能账户。</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-200">
                <span className="material-icons-outlined text-[16px]">error_outline</span>
                {error}
              </div>
            )}
            <div>
              <label className="form-label">邮箱</label>
              <input
                type="email"
                className="form-input"
                value={email}
                onChange={event => setEmail(event.target.value)}
                placeholder="your@email.com"
                required
              />
            </div>
            <div>
              <label className="form-label">密码</label>
              <input
                type="password"
                className="form-input"
                value={password}
                onChange={event => setPassword(event.target.value)}
                placeholder="请输入密码"
                required
              />
            </div>
            <button type="submit" disabled={loading} className="btn-primary w-full py-3">
              {loading ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <>
                  登录
                  <span className="material-icons-outlined text-[18px]">arrow_forward</span>
                </>
              )}
            </button>
          </form>

          <p className="mt-5 text-center text-[13px] text-slate-500">
            还没有账户？
            <Link to="/register" className="ml-1 font-medium text-accent-light transition-colors hover:text-white">
              创建身份
            </Link>
          </p>

          {import.meta.env.DEV && (
            <div className="mt-8 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600">测试账户 · 密码 123456</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map(account => (
                  <button
                    key={account.email}
                    type="button"
                    onClick={() => {
                      setEmail(account.email);
                      setPassword('123456');
                    }}
                    className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-left transition-all hover:border-accent/30 hover:bg-accent/[0.06]"
                  >
                    <p className="text-[12px] font-medium text-slate-200">{account.label}</p>
                    <p className="mt-0.5 text-[10px] text-slate-600">{account.role}</p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
