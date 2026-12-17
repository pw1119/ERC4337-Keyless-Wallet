import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { securityAPI } from '../services/api';

export default function Security() {
  const [score, setScore] = useState(null);
  const [threats, setThreats] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([securityAPI.getScore(), securityAPI.getThreats()])
      .then(([scoreRes, threatRes]) => {
        setScore(scoreRes.data);
        setThreats(threatRes.data);
      })
      .catch(err => toast.error(err?.friendlyMessage || err?.message || '安全数据加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const levelColors = { high: 'text-red-400 bg-red-500/10', medium: 'text-amber-400 bg-amber-500/10', low: 'text-emerald-400 bg-emerald-500/10' };

  if (loading) return <div className="flex justify-center py-16"><div className="w-8 h-8 border-3 border-accent border-t-transparent rounded-full animate-spin"></div></div>;

  return (
    <div className="animate-slide-up">
      <h2 className="text-2xl font-bold mb-6">安全中心</h2>

      <div className="grid grid-cols-3 gap-6 mb-6">
        {/* Score */}
        <div className="glass-card text-center">
          <div className="w-32 h-32 mx-auto relative flex items-center justify-center">
            <svg className="w-full h-full" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="10" />
              <circle cx="60" cy="60" r="50" fill="none" stroke="url(#scoreGrad)" strokeWidth="10" strokeLinecap="round"
                strokeDasharray={`${(score?.score || 0) / 100 * 314} 314`}
                transform="rotate(-90 60 60)" />
              <defs>
                <linearGradient id="scoreGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#6C63FF" />
                  <stop offset="100%" stopColor="#00D9FF" />
                </linearGradient>
              </defs>
            </svg>
            <div className="absolute">
              <p className="text-4xl font-bold bg-gradient-to-r from-accent to-cyan bg-clip-text text-transparent">{score?.score || 0}</p>
            </div>
          </div>
          <p className="text-sm text-slate-400 mt-2">安全评分</p>
        </div>

        {/* Checks */}
        <div className="col-span-2 glass-card">
          <h3 className="font-semibold mb-4">安全检查项</h3>
          <div className="space-y-3">
            {(score?.checks || []).map((check, i) => (
              <div key={i} className="flex items-center justify-between p-3 bg-white/[0.02] rounded-lg">
                <div className="flex items-center gap-3">
                  <span className={`material-icons-outlined text-lg ${check.status === 'pass' ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {check.status === 'pass' ? 'check_circle' : 'warning'}
                  </span>
                  <div>
                    <p className="text-sm font-medium">{check.name}</p>
                    <p className="text-xs text-slate-500">{check.detail}</p>
                  </div>
                </div>
                <span className={`text-xs px-2 py-1 rounded ${check.status === 'pass' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-400'}`}>
                  {check.status === 'pass' ? '通过' : '建议'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Threat Model */}
      <div className="glass-card">
        <h3 className="font-semibold mb-4">威胁模型</h3>
        <div className="space-y-3">
          {threats.map((t, i) => (
            <div key={i} className="p-4 bg-white/[0.02] rounded-lg border border-white/[0.04]">
              <div className="flex items-center gap-3 mb-2">
                <span className={`text-xs px-2 py-1 rounded font-medium ${levelColors[t.level]}`}>{t.level.toUpperCase()}</span>
                <h4 className="font-medium text-sm">{t.title}</h4>
              </div>
              <p className="text-xs text-slate-500 mb-1">威胁: {t.desc}</p>
              <p className="text-xs text-emerald-400/80">防御: {t.defense}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
