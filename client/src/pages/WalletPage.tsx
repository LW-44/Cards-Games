import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

// 货币兑换页面：钻石 ↔ 筹码兑换 + 管理员发放钻石
export default function WalletPage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const refresh = useAuth((s) => s.refresh);

  const [exchCount, setExchCount] = useState('1');
  const [grantNickname, setGrantNickname] = useState('');
  const [grantAmount, setGrantAmount] = useState('1');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const isAdmin = user?.role === 'admin';

  const exchangeDiamond = async () => {
    setMsg('');
    const count = Number(exchCount);
    if (!Number.isInteger(count) || count < 1) { setMsg('请输入正整数钻石数量'); return; }
    setLoading(true);
    try {
      const r = await apiFetch('/wallet/exchange', { method: 'POST', body: JSON.stringify({ count }) });
      setMsg(`✅ 兑换成功：${r.exchanged} 钻石 → ${r.chips} 筹码`);
      setExchCount('1');
      refresh();
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  const grantDiamond = async () => {
    setMsg('');
    if (!grantNickname.trim()) { setMsg('请输入目标玩家昵称'); return; }
    const amount = Number(grantAmount);
    if (!Number.isInteger(amount) || amount < 1) { setMsg('请输入正整数钻石数量'); return; }
    setLoading(true);
    try {
      await apiFetch('/wallet/grant', { method: 'POST', body: JSON.stringify({ targetNickname: grantNickname.trim(), amount }) });
      setMsg(`✅ 已发放 ${amount} 钻石给 ${grantNickname}`);
      setGrantNickname('');
      setGrantAmount('1');
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="felt-bg min-h-screen text-white">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
            <span className="font-bold text-lg">💱 货币兑换</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-yellow-300 font-semibold">💰 {user?.chips.toLocaleString()}</span>
            <span className="text-cyan-300 font-semibold">💎 {user?.diamonds ?? 0}</span>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        {/* 兑换卡片 */}
        <div className="bg-black/30 backdrop-blur rounded-2xl p-6 shadow-xl">
          <div className="flex items-center gap-2 mb-4">
            <span className="text-2xl">💎</span>
            <h2 className="text-xl font-bold">钻石兑换筹码</h2>
          </div>
          <p className="text-white/70 text-sm mb-4">1 钻石 = 5000 筹码，你当前有 <span className="text-cyan-300 font-bold">{user?.diamonds ?? 0}</span> 钻石</p>
          <div className="space-y-3">
            <div>
              <label className="block text-sm text-white/70 mb-1">兑换钻石数量</label>
              <input type="number" inputMode="numeric" value={exchCount} onChange={(e) => setExchCount(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 text-white outline-none focus:ring-2 focus:ring-cyan-500/50" min={1} />
            </div>
            <div className="text-yellow-300 text-sm font-semibold">将获得 {(Number(exchCount) || 0) * 5000} 筹码</div>
            <button onClick={exchangeDiamond} disabled={loading || (user?.diamonds ?? 0) < 1} className="w-full py-3 rounded-lg bg-cyan-500 text-white font-bold hover:bg-cyan-400 transition disabled:opacity-50">
              {loading ? '兑换中...' : '确认兑换'}
            </button>
          </div>
        </div>

        {/* 管理员发钻石 */}
        {isAdmin && (
          <div className="bg-black/30 backdrop-blur rounded-2xl p-6 shadow-xl">
            <div className="flex items-center gap-2 mb-4">
              <span className="text-2xl">🎁</span>
              <h2 className="text-xl font-bold">发放钻石（管理员）</h2>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-sm text-white/70 mb-1">目标玩家昵称</label>
                <input value={grantNickname} onChange={(e) => setGrantNickname(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 text-white outline-none focus:ring-2 focus:ring-amber-500/50" placeholder="输入玩家昵称" />
              </div>
              <div>
                <label className="block text-sm text-white/70 mb-1">钻石数量</label>
                <input type="number" inputMode="numeric" value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 text-white outline-none focus:ring-2 focus:ring-amber-500/50" min={1} />
              </div>
              <button onClick={grantDiamond} disabled={loading} className="w-full py-3 rounded-lg bg-amber-500 text-white font-bold hover:bg-amber-400 transition disabled:opacity-50">
                {loading ? '发放中...' : '发放钻石'}
              </button>
            </div>
          </div>
        )}

        {msg && (
          <div className={`px-4 py-3 rounded-lg text-sm ${msg.startsWith('✅') ? 'bg-green-500/20 text-green-200' : 'bg-red-500/20 text-red-200'}`}>{msg}</div>
        )}
      </main>
    </div>
  );
}
