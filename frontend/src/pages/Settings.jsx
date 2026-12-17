import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { settingsAPI, authAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

export default function Settings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState({
    theme: 'dark', language: 'zh-CN', notification_enabled: 1,
    auto_lock_minutes: 5, default_network: 'sepolia', default_gas_level: 'standard',
    show_background_animation: 1, accent_color: '#6C63FF'
  });
  const [pwForm, setPwForm] = useState({ oldPassword: '', newPassword: '', confirm: '' });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    settingsAPI.get().then(res => {
      if (res.data) setSettings(prev => ({ ...prev, ...res.data }));
    }).catch(err => toast.error(err?.friendlyMessage || err?.message || '设置加载失败'));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMsg('');
    try {
      await settingsAPI.update(settings);
      setMsg('设置已保存');
      setTimeout(() => setMsg(''), 2000);
    } catch (err) {
      const message = err?.friendlyMessage || err?.message || '保存失败';
      setMsg(message);
      toast.error(message);
    }
    finally { setSaving(false); }
  };

  const handlePasswordChange = async () => {
    if (pwForm.newPassword !== pwForm.confirm) { setMsg('两次密码不一致'); return; }
    try {
      await authAPI.changePassword({ oldPassword: pwForm.oldPassword, newPassword: pwForm.newPassword });
      setMsg('密码修改成功');
      setPwForm({ oldPassword: '', newPassword: '', confirm: '' });
    } catch (e) {
      const message = e?.friendlyMessage || e.message || '密码修改失败';
      setMsg(message);
      toast.error(message);
    }
  };

  return (
    <div className="animate-slide-up max-w-3xl">
      <h2 className="text-2xl font-bold mb-6">系统设置</h2>

      {msg && (
        <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${msg.includes('成功') || msg.includes('已保存') ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' : 'bg-red-500/10 border border-red-500/20 text-red-400'}`}>
          {msg}
        </div>
      )}

      {/* Account Info */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">账户信息</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">用户名</label>
            <p className="text-sm font-medium">{user?.username}</p>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">邮箱</label>
            <p className="text-sm font-medium">{user?.email}</p>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">角色</label>
            <span className={`text-xs px-2 py-1 rounded font-medium ${
              user?.role === 'owner' ? 'bg-accent/20 text-accent' :
              user?.role === 'guardian' ? 'bg-cyan/20 text-cyan' :
              'bg-emerald-500/20 text-emerald-400'
            }`}>{user?.role}</span>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">ETH 地址</label>
            <p className="text-xs font-mono text-slate-400">{user?.eth_address || '未绑定'}</p>
          </div>
        </div>
      </div>

      {/* General Settings */}
      <div className="glass-card mb-6">
        <h3 className="font-semibold mb-4">通用设置</h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">语言</p>
              <p className="text-xs text-slate-500">界面显示语言</p>
            </div>
            <select className="form-input !w-40" value={settings.language}
              onChange={e => setSettings({ ...settings, language: e.target.value })}>
              <option value="zh-CN">简体中文</option>
              <option value="en">English</option>
            </select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">默认网络</p>
              <p className="text-xs text-slate-500">交易使用的以太坊网络</p>
            </div>
            <select className="form-input !w-40" value={settings.default_network}
              onChange={e => setSettings({ ...settings, default_network: e.target.value })}>
              <option value="sepolia">Sepolia Testnet</option>
              <option value="goerli">Goerli Testnet</option>
              <option value="mainnet">Mainnet</option>
            </select>
          </div>

          {user?.role === 'owner' && (
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">Gas 策略</p>
                <p className="text-xs text-slate-500">默认 Gas 费等级</p>
              </div>
              <select className="form-input !w-40" value={settings.default_gas_level}
                onChange={e => setSettings({ ...settings, default_gas_level: e.target.value })}>
                <option value="slow">经济</option>
                <option value="standard">标准</option>
                <option value="fast">快速</option>
              </select>
            </div>
          )}

          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">自动锁定</p>
              <p className="text-xs text-slate-500">闲置后自动锁定时间</p>
            </div>
            <select className="form-input !w-40" value={settings.auto_lock_minutes}
              onChange={e => setSettings({ ...settings, auto_lock_minutes: parseInt(e.target.value) })}>
              <option value="1">1 分钟</option>
              <option value="5">5 分钟</option>
              <option value="15">15 分钟</option>
              <option value="30">30 分钟</option>
            </select>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">消息通知</p>
              <p className="text-xs text-slate-500">交易和提案状态通知</p>
            </div>
            <button
              className={`w-12 h-7 rounded-full transition-all relative ${settings.notification_enabled ? 'bg-accent' : 'bg-white/10'}`}
              onClick={() => setSettings({ ...settings, notification_enabled: settings.notification_enabled ? 0 : 1 })}
            >
              <div className={`w-5 h-5 bg-white rounded-full absolute top-1 transition-all ${settings.notification_enabled ? 'right-1' : 'left-1'}`}></div>
            </button>
          </div>
        </div>

        <button className="btn-primary mt-6" onClick={handleSave} disabled={saving}>
          {saving ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : '保存设置'}
        </button>
      </div>

      {/* Password Change */}
      <div className="glass-card">
        <h3 className="font-semibold mb-4">修改密码</h3>
        <div className="space-y-3 max-w-md">
          <div>
            <label className="block text-xs text-slate-500 mb-1">当前密码</label>
            <input type="password" className="form-input" value={pwForm.oldPassword}
              onChange={e => setPwForm({ ...pwForm, oldPassword: e.target.value })} />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">新密码</label>
            <input type="password" className="form-input" value={pwForm.newPassword}
              onChange={e => setPwForm({ ...pwForm, newPassword: e.target.value })} />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">确认新密码</label>
            <input type="password" className="form-input" value={pwForm.confirm}
              onChange={e => setPwForm({ ...pwForm, confirm: e.target.value })} />
          </div>
          <button className="btn-outline" onClick={handlePasswordChange}>修改密码</button>
        </div>
      </div>
    </div>
  );
}
