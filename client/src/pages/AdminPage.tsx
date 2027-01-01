import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';

export default function AdminPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'stats' | 'users' | 'rooms' | 'logs' | 'announcements' | 'reports' | 'learning'>('stats');
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [lsPrograms, setLsPrograms] = useState<any[]>([]);
  const [keyword, setKeyword] = useState('');
  const [msg, setMsg] = useState('');

  const loadStats = async () => {
    try { setStats((await apiFetch('/admin/stats')).stats); } catch {}
  };
  const loadUsers = async () => {
    try { const d = await apiFetch(`/admin/users?keyword=${keyword}`); setUsers(d.users); } catch {}
  };
  const loadRooms = async () => {
    try { setRooms((await apiFetch('/admin/rooms')).rooms); } catch {}
  };
  const loadLogs = async () => {
    try { setLogs((await apiFetch('/admin/logs')).logs); } catch {}
  };
  const loadAnnouncements = async () => {
    try { setAnnouncements((await apiFetch('/admin/announcements')).announcements); } catch {}
  };
  const loadReports = async () => {
    try { setReports((await apiFetch('/admin/reports')).reports); } catch {}
  };
  const loadLsPrograms = async () => {
    try {
      const d = await apiFetch(`/learning-space/admin/programs`);
      setLsPrograms(d.programs || []);
    } catch {}
  };

  const handleToggleProgram = async (id: string) => {
    await apiFetch(`/learning-space/programs/${id}/toggle`, { method: 'POST', body: '{}' });
    loadLsPrograms();
  };

  const handleDeleteProgram = async (id: string, name: string) => {
    if (!confirm(`确认删除程序「${name}」吗？此操作不可恢复。`)) return;
    await apiFetch(`/learning-space/programs/${id}`, { method: 'DELETE', body: '{}' });
    loadLsPrograms();
  };

  useEffect(() => {
    loadStats();
    loadRooms();
  }, []);

  useEffect(() => {
    if (tab === 'users') loadUsers();
    if (tab === 'logs') loadLogs();
    if (tab === 'announcements') loadAnnouncements();
    if (tab === 'reports') loadReports();
    if (tab === 'learning') loadLsPrograms();
  }, [tab]);

  const handleBan = async (id: string, banned: boolean) => {
    const reason = banned ? prompt('封禁原因：') : '';
    await apiFetch(`/admin/users/${id}/ban`, { method: 'POST', body: JSON.stringify({ banned, reason }) });
    loadUsers();
  };

  const handleAdjustChips = async (id: string) => {
    const amount = prompt('调整筹码（正数增加，负数减少）：');
    if (!amount) return;
    await apiFetch(`/admin/users/${id}/chips`, { method: 'POST', body: JSON.stringify({ amount: Number(amount) }) });
    loadUsers();
  };

  const handleClearRelief = async (id: string, nickname: string) => {
    if (!confirm(`确认抹除「${nickname}」的被救济次数吗？`)) return;
    await apiFetch(`/admin/users/${id}/relief-count`, { method: 'POST', body: '{}' });
    loadUsers();
  };

  const handleMute = async (id: string, nickname: string) => {
    const minutes = prompt(`禁言「${nickname}」多少分钟？（0 = 永久禁言）`, '60');
    if (minutes === null) return;
    const reason = prompt('禁言原因：') || '';
    await apiFetch(`/chatroom/mutes/${id}`, { method: 'POST', body: JSON.stringify({ durationMinutes: Number(minutes), reason }) });
    alert(`已禁言「${nickname}」`);
  };

  const handleUnmute = async (id: string) => {
    await apiFetch(`/chatroom/mutes/${id}`, { method: 'DELETE', body: '{}' });
    alert('已解禁');
  };

  const handleCloseRoom = async (id: string) => {
    await apiFetch(`/admin/rooms/${id}/close`, { method: 'POST', body: '{}' });
    loadRooms();
  };

  const handleAddAnnouncement = async () => {
    const title = prompt('公告标题：');
    if (!title) return;
    const content = prompt('公告内容：');
    if (!content) return;
    await apiFetch('/admin/announcements', { method: 'POST', body: JSON.stringify({ title, content, type: 'notice' }) });
    loadAnnouncements();
  };

  const handleResolveReport = async (id: string, status: string) => {
    await apiFetch(`/admin/reports/${id}/resolve`, { method: 'POST', body: JSON.stringify({ status }) });
    loadReports();
  };

  return (
    <div className="felt-bg min-h-screen">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
          <h1 className="text-lg font-bold">管理后台</h1>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 py-6">
        <div className="flex flex-wrap gap-2 mb-6">
          {[
            { key: 'stats', label: '📈 统计' },
            { key: 'users', label: '👥 用户' },
            { key: 'rooms', label: '🏠 房间' },
            { key: 'logs', label: '📜 日志' },
            { key: 'announcements', label: '📢 公告' },
            { key: 'reports', label: '🚨 举报' },
            { key: 'learning', label: '📚 学习空间' },
          ].map((t) => (
            <button key={t.key} onClick={() => setTab(t.key as any)} className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${tab === t.key ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'stats' && stats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['总用户', stats.totalUsers],
              ['在线', stats.onlineUsers],
              ['活跃房间', stats.activeRooms],
              ['总局数', stats.totalRounds],
              ['总手数', stats.totalHands],
              ['总下注', stats.totalBet],
              ['总胜局', stats.totalWins],
              ['综合胜率', stats.winRate + '%'],
            ].map(([label, val]) => (
              <div key={label as string} className="bg-black/30 rounded-xl p-4">
                <div className="text-white/60 text-sm">{label}</div>
                <div className="text-2xl font-bold text-yellow-300">{val}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'users' && (
          <div>
            <div className="flex gap-2 mb-4">
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索昵称/用户名/ID" className="input flex-1" />
              <button onClick={loadUsers} className="px-4 py-2 rounded bg-yellow-400 text-green-900 font-bold">搜索</button>
            </div>
            <div className="bg-black/30 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/20">
                    <th className="text-left p-3">用户</th><th className="text-left p-3">筹码</th>
                    <th className="text-left p-3">救济</th>
                    <th className="text-left p-3">战绩</th><th className="text-left p-3">状态</th><th className="text-left p-3">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-white/10">
                      <td className="p-3"><div className="font-semibold">{u.nickname}</div><div className="text-white/50 text-xs">{u.id}{u.is_guest ? ' · 游客' : ''}</div></td>
                      <td className="p-3 text-yellow-300">{u.chips.toLocaleString()}</td>
                      <td className="p-3">
                        <span className={u.relief_count > 0 ? 'text-orange-300' : 'text-white/50'}>{u.relief_count || 0} 次</span>
                        {u.relief_count > 0 && (
                          <button onClick={() => handleClearRelief(u.id, u.nickname)} className="ml-2 px-2 py-0.5 rounded bg-orange-500/40 text-xs" title="抹除救济次数">抹除</button>
                        )}
                      </td>
                      <td className="p-3 text-xs">{u.total_wins}胜/{u.total_losses}负</td>
                      <td className="p-3">{u.is_banned ? <span className="text-red-400">已封禁</span> : <span className="text-green-400">正常</span>}</td>
                      <td className="p-3">
                        <div className="flex gap-1 flex-wrap">
                          <button onClick={() => handleAdjustChips(u.id)} className="px-2 py-1 rounded bg-white/10 text-xs">筹码</button>
                          <button onClick={() => handleBan(u.id, !u.is_banned)} className={`px-2 py-1 rounded text-xs ${u.is_banned ? 'bg-green-500/40' : 'bg-red-500/40'}`}>{u.is_banned ? '解封' : '封禁'}</button>
                          <button onClick={() => handleMute(u.id, u.nickname)} className="px-2 py-1 rounded bg-orange-500/40 text-xs">禁言</button>
                          <button onClick={() => handleUnmute(u.id)} className="px-2 py-1 rounded bg-white/10 text-xs">解禁</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'rooms' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {rooms.map((r) => (
              <div key={r.id} className="bg-black/30 rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold">{r.name}</span>
                  <span className="text-white/60 text-sm">#{r.roundNo} · {r.phase}</span>
                </div>
                <div className="text-white/60 text-sm mb-2">房间码 {r.code} · {r.players.length} 人 · {r.status}</div>
                <div className="text-xs text-white/50 mb-2">
                  {r.players.map((p: any) => `${p.nickname}${p.connected ? '' : '(离线)'}${p.isSpectator ? '(观战)' : ''}`).join('、')}
                </div>
                <button onClick={() => handleCloseRoom(r.id)} className="px-3 py-1.5 rounded bg-red-500/40 text-sm">关闭房间</button>
              </div>
            ))}
            {rooms.length === 0 && <div className="text-white/50 text-center py-8 col-span-2">暂无房间</div>}
          </div>
        )}

        {tab === 'logs' && (
          <div className="bg-black/30 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-white/20"><th className="text-left p-3">时间</th><th className="text-left p-3">动作</th><th className="text-left p-3">详情</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-b border-white/10">
                    <td className="p-3 text-white/60 text-xs">{new Date(l.created_at + 'Z').toLocaleString()}</td>
                    <td className="p-3"><span className="px-2 py-0.5 rounded bg-white/10 text-xs">{l.action}</span></td>
                    <td className="p-3 text-xs text-white/70">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'announcements' && (
          <div>
            <button onClick={handleAddAnnouncement} className="mb-4 px-4 py-2 rounded bg-yellow-400 text-green-900 font-bold">＋ 新增公告</button>
            <div className="space-y-3">
              {announcements.map((a) => (
                <div key={a.id} className="bg-black/30 rounded-xl p-4 flex items-center justify-between">
                  <div>
                    <div className="font-bold">{a.title} {a.is_active ? <span className="text-green-400 text-xs">启用</span> : <span className="text-white/40 text-xs">停用</span>}</div>
                    <div className="text-white/70 text-sm">{a.content}</div>
                  </div>
                  <button onClick={() => apiFetch(`/admin/announcements/${a.id}/toggle`, { method: 'POST', body: '{}' }).then(loadAnnouncements)} className="px-3 py-1.5 rounded bg-white/10 text-sm">
                    {a.is_active ? '停用' : '启用'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'reports' && (
          <div className="space-y-3">
            {reports.map((r) => (
              <div key={r.id} className="bg-black/30 rounded-xl p-4">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold">{r.reporter_name} 举报 {r.target_name}</span>
                  <span className={`px-2 py-0.5 rounded text-xs ${r.status === 'pending' ? 'bg-yellow-400/30' : 'bg-green-500/30'}`}>{r.status}</span>
                </div>
                <div className="text-white/70 text-sm">原因：{r.reason} {r.detail && `· ${r.detail}`}</div>
                {r.status === 'pending' && (
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => handleResolveReport(r.id, 'resolved')} className="px-3 py-1.5 rounded bg-red-500/40 text-sm">处理（封禁）</button>
                    <button onClick={() => handleResolveReport(r.id, 'dismissed')} className="px-3 py-1.5 rounded bg-white/10 text-sm">驳回</button>
                  </div>
                )}
              </div>
            ))}
            {reports.length === 0 && <div className="text-white/50 text-center py-8">暂无举报</div>}
          </div>
        )}

        {tab === 'learning' && (
          <div>
            <h3 className="font-bold text-lg mb-4">学习空间 · 程序管理</h3>
            {lsPrograms.length === 0 ? (
              <div className="text-white/50 text-center py-8">暂无已登记程序</div>
            ) : (
              <div className="space-y-3">
                {lsPrograms.map((p) => (
                  <div key={p.id} className="bg-black/30 rounded-xl p-4 flex items-center justify-between flex-wrap gap-3">
                    <div className="min-w-0">
                      <div className="font-bold">{p.name} <span className="text-white/40 text-xs">v{p.version}</span></div>
                      <div className="text-white/60 text-xs mt-1">学科 {p.subjectId} · {p.category} · 入口 {p.entry_path}</div>
                    </div>
                    <div className="flex gap-2">
                      <span className={`px-2 py-0.5 rounded text-xs ${p.status === 'enabled' ? 'bg-green-500/30 text-green-200' : 'bg-white/10 text-white/50'}`}>{p.status === 'enabled' ? '已启用' : '已停用'}</span>
                      <button onClick={() => handleToggleProgram(p.id)} className="px-3 py-1.5 rounded bg-white/10 text-sm">{p.status === 'enabled' ? '停用' : '启用'}</button>
                      <button onClick={() => handleDeleteProgram(p.id, p.name)} className="px-3 py-1.5 rounded bg-red-500/40 text-sm">删除</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
