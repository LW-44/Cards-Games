import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

const AVATARS = ['🦊', '🐱', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐹', '🐨', '🐮', '🐷'];

export default function ProfilePage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const updateUser = useAuth((s) => s.updateUser);
  const refresh = useAuth((s) => s.refresh);

  const [nickname, setNickname] = useState(user?.nickname || '');
  const [avatar, setAvatar] = useState(user?.avatar || '');
  const [stats, setStats] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [achievements, setAchievements] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [tab, setTab] = useState<'profile' | 'history' | 'achievements' | 'tasks' | 'rank' | 'invite'>('profile');
  const [msg, setMsg] = useState('');
  const [autoReject, setAutoReject] = useState(false);
  const [blocks, setBlocks] = useState<any[]>([]);

  useEffect(() => {
    refresh();
    loadAll();
    loadInviteSettings();
  }, []);

  const loadInviteSettings = async () => {
    try {
      const [s, b] = await Promise.all([
        apiFetch('/invite/settings'),
        apiFetch('/invite/blocks'),
      ]);
      setAutoReject(s.autoReject);
      setBlocks(b.blocks);
    } catch {}
  };

  const toggleAutoReject = async () => {
    try {
      await apiFetch('/invite/settings', { method: 'POST', body: JSON.stringify({ autoReject: !autoReject }) });
      setAutoReject(!autoReject);
    } catch (e: any) { setMsg(e.message); }
  };

  const unblock = async (userId: string) => {
    try {
      await apiFetch(`/invite/blocks/${userId}`, { method: 'DELETE' });
      loadInviteSettings();
    } catch (e: any) { setMsg(e.message); }
  };

  const loadAll = async () => {
    try {
      const [h, a, t, l] = await Promise.all([
        apiFetch('/auth/me/history'),
        apiFetch('/auth/me/achievements'),
        apiFetch('/auth/me/tasks'),
        apiFetch('/leaderboard'),
      ]);
      setStats(h.stats);
      setHistory(h.history);
      setAchievements(a.achievements);
      setTasks(t.tasks);
      setLeaderboard(l.leaderboard);
    } catch (e) {
      // ignore
    }
  };

  const handleSave = async () => {
    setMsg('');
    try {
      const data = await apiFetch('/auth/me/update', { method: 'POST', body: JSON.stringify({ nickname, avatar }) });
      updateUser(data.user);
      setMsg('保存成功');
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const handleRecharge = async () => {
    const amount = prompt('输入充值金额（虚拟筹码）：', '1000');
    if (!amount) return;
    try {
      const data = await apiFetch('/auth/me/recharge', { method: 'POST', body: JSON.stringify({ amount: Number(amount) }) });
      updateUser(data.user);
      setMsg(`充值成功，当前筹码 ${data.user.chips}`);
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const handleClaim = async (code: string) => {
    try {
      const data = await apiFetch('/auth/me/tasks/claim', { method: 'POST', body: JSON.stringify({ code }) });
      updateUser({ ...user!, chips: user!.chips + data.reward });
      setMsg(`领取成功 +${data.reward} 筹码`);
      loadAll();
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const winRate = stats && stats.total_games > 0 ? ((stats.total_wins / stats.total_games) * 100).toFixed(1) : '0';

  return (
    <div className="felt-bg min-h-screen">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <h1 className="text-lg font-bold">个人中心</h1>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-6">
        {/* 用户卡片 */}
        <div className="bg-black/30 rounded-2xl p-6 mb-6 flex items-center gap-4">
          <div className="text-5xl">{user?.avatar || '🙂'}</div>
          <div className="flex-1">
            <div className="text-xl font-bold">{user?.nickname}</div>
            <div className="text-yellow-300 font-semibold">💰 {user?.chips.toLocaleString()} 筹码</div>
            <div className="text-white/60 text-sm">
              胜率 {winRate}% · {stats?.total_wins || 0}胜 {stats?.total_losses || 0}负 {stats?.total_pushes || 0}平
            </div>
          </div>
          {user?.role === 'admin' && (
            <button onClick={handleRecharge} className="px-4 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300">充值</button>
          )}
        </div>

        <div className="flex flex-wrap gap-2 mb-6">
          {[
            { key: 'profile', label: '👤 资料设置' },
            { key: 'history', label: '📊 战绩' },
            { key: 'achievements', label: '🏆 成就' },
            { key: 'tasks', label: '📋 每日任务' },
            { key: 'rank', label: '🏅 排行榜' },
            { key: 'invite', label: '📨 邀请设置' },
          ].map((t) => (
            <button key={t.key} onClick={() => setTab(t.key as any)} className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${tab === t.key ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
              {t.label}
            </button>
          ))}
        </div>

        {msg && <div className="mb-4 px-4 py-2 rounded bg-white/10 text-yellow-300 text-sm">{msg}</div>}

        {tab === 'profile' && (
          <div className="bg-black/30 rounded-2xl p-6 space-y-4 max-w-md">
            <div>
              <label className="block text-sm text-white/70 mb-1">昵称</label>
              <input value={nickname} onChange={(e) => setNickname(e.target.value)} className="input" />
            </div>
            <div>
              <label className="block text-sm text-white/70 mb-2">选择头像</label>
              <div className="flex flex-wrap gap-2">
                {AVATARS.map((a) => (
                  <button key={a} onClick={() => setAvatar(a)} className={`text-3xl p-2 rounded-lg transition ${avatar === a ? 'bg-yellow-400/40 ring-2 ring-yellow-400' : 'bg-white/10 hover:bg-white/20'}`}>
                    {a}
                  </button>
                ))}
              </div>
            </div>
            <button onClick={handleSave} className="px-6 py-2.5 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300">保存</button>
          </div>
        )}

        {tab === 'history' && (
          <div className="bg-black/30 rounded-2xl p-6">
            {history.length === 0 ? (
              <div className="text-center text-white/50 py-8">暂无战绩，快去玩一局吧</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-white/20">
                      <th className="text-left py-2">时间</th>
                      <th className="text-left py-2">下注</th>
                      <th className="text-left py-2">结果</th>
                      <th className="text-left py-2">盈亏</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.id} className="border-b border-white/10">
                        <td className="py-2 text-white/60">{new Date(h.created_at + 'Z').toLocaleString()}</td>
                        <td className="py-2">{h.bet}</td>
                        <td className={`py-2 ${h.payout > 0 ? 'text-yellow-300' : h.payout < 0 ? 'text-red-400' : ''}`}>{h.result}</td>
                        <td className={`py-2 ${h.payout > 0 ? 'text-yellow-300' : h.payout < 0 ? 'text-red-400' : ''}`}>{h.payout > 0 ? `+${h.payout}` : h.payout}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'achievements' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {achievements.map((a) => (
              <div key={a.code} className={`bg-black/30 rounded-xl p-4 ${a.unlocked ? '' : 'opacity-40'}`}>
                <div className="text-3xl mb-1">{a.icon}</div>
                <div className="font-bold">{a.name}</div>
                <div className="text-white/60 text-sm">{a.description}</div>
                <div className="text-xs mt-1 text-yellow-300">{a.unlocked ? '✅ 已解锁' : '🔒 未解锁'}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'tasks' && (
          <div className="space-y-3">
            {tasks.map((t) => (
              <div key={t.code} className="bg-black/30 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="font-bold">{t.name}</div>
                  <div className="text-white/60 text-sm">{t.description} · 奖励 {t.reward} 筹码</div>
                  <div className="text-xs text-white/50 mt-1">进度 {t.progress}/{t.condition_value}</div>
                </div>
                {t.claimed ? (
                  <span className="text-white/40 text-sm">已领取</span>
                ) : t.progress >= t.condition_value ? (
                  <button onClick={() => handleClaim(t.code)} className="px-4 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold text-sm">领取</button>
                ) : (
                  <span className="text-white/40 text-sm">进行中</span>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === 'rank' && (
          <div className="bg-black/30 rounded-2xl p-6">
            {leaderboard.map((u, i) => (
              <div key={u.user_id} className={`flex items-center gap-3 py-2 border-b border-white/10 ${u.user_id === user?.id ? 'bg-yellow-400/10 rounded' : ''}`}>
                <span className="text-lg font-bold w-8">{i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`}</span>
                <span>{u.avatar || '🙂'}</span>
                <span className="font-semibold flex-1">{u.nickname}</span>
                <span className="text-white/60 text-sm">胜率 {u.win_rate.toFixed(1)}%</span>
                <span className="text-yellow-300 font-semibold">{u.chips.toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'invite' && (
          <div className="space-y-6 max-w-md">
            <div className="bg-black/30 rounded-2xl p-6">
              <div className="font-bold mb-2">自动拒绝邀请</div>
              <div className="flex items-center justify-between">
                <span className="text-white/70 text-sm">开启后，自动拒绝所有人发来的房间邀请</span>
                <button onClick={toggleAutoReject} className={`w-12 h-6 rounded-full transition ${autoReject ? 'bg-yellow-400' : 'bg-white/20'}`}>
                  <div className={`w-5 h-5 rounded-full bg-white transition ${autoReject ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
              <div className="text-xs mt-2 text-white/50">{autoReject ? '✅ 已开启自动拒绝' : '❌ 正常接收邀请'}</div>
            </div>

            <div className="bg-black/30 rounded-2xl p-6">
              <div className="font-bold mb-3">屏蔽列表</div>
              {blocks.length === 0 ? (
                <div className="text-white/40 text-sm">暂无屏蔽的用户</div>
              ) : (
                <div className="space-y-2">
                  {blocks.map((b) => (
                    <div key={b.friend_id} className="flex items-center gap-3 py-2 border-b border-white/10">
                      <span>{b.avatar || '🙂'}</span>
                      <span className="flex-1">{b.nickname}</span>
                      <button onClick={() => unblock(b.friend_id)} className="px-3 py-1 rounded bg-white/10 text-xs hover:bg-white/20">解除屏蔽</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
