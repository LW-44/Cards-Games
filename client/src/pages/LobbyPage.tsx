import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { apiFetch } from '../lib/api';
import { getSocket } from '../lib/socket';
import { RoomInfo } from '../types';
import logo from '../assets/logo.jpg';

export default function LobbyPage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const refresh = useAuth((s) => s.refresh);
  const updateUser = useAuth((s) => s.updateUser);
  const { roomList, onlineCount, onlineUsers, fetchRooms, joinRoom, followRoom } = useGame();

  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [showOnline, setShowOnline] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [roomName, setRoomName] = useState('');
  const [minBet, setMinBet] = useState(10);
  const [maxBet, setMaxBet] = useState(1000);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
  const [gameType, setGameType] = useState<'blackjack' | 'texas' | 'doudizhu' | 'xiangqi' | 'embalming'>('blackjack');
  const [isFreeMode, setIsFreeMode] = useState(false);
  const [allowSpectate, setAllowSpectate] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showLearningNotice, setShowLearningNotice] = useState(false);

  // 密码充值（狼王管理员）
  const [showGrant, setShowGrant] = useState(false);
  const [grantPassword, setGrantPassword] = useState('');
  const [grantNickname, setGrantNickname] = useState('');
  const [grantAmount, setGrantAmount] = useState(1000);
  const [grantAsset, setGrantAsset] = useState<'chips' | 'diamonds'>('chips');
  const [grantMsg, setGrantMsg] = useState('');

  // 救济
  const [showRelief, setShowRelief] = useState(false);
  const [reliefMsg, setReliefMsg] = useState('');

  // 成为管理员
  const [showBecomeAdmin, setShowBecomeAdmin] = useState(false);
  const [becomePassword, setBecomePassword] = useState('');
  const [becomeMsg, setBecomeMsg] = useState('');

  useEffect(() => {
    refresh();
    fetchRooms();
    const timer = setInterval(fetchRooms, 5000);
    return () => clearInterval(timer);
  }, [refresh, fetchRooms]);

  // 监听筹码变动（管理员充值等），实时刷新顶栏筹码
  useEffect(() => {
    const socket = getSocket();
    const onChipsUpdated = (d: any) => {
      if (d?.userId === user?.id) refresh();
    };
    socket.on('chips:updated', onChipsUpdated);
    return () => { socket.off('chips:updated', onChipsUpdated); };
  }, [user, refresh]);

  // 系统检测：筹码为负时自动弹窗询问是否需要救济
  useEffect(() => {
    if ((user?.chips ?? 0) < 0 && !showRelief) {
      setShowRelief(true);
      setReliefMsg('');
    }
  }, [user?.chips, showRelief]);

  const handleCreate = async () => {
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch('/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: roomName || `${user?.nickname} 的房间`, minBet, maxBet, maxPlayers, isPrivate, password, gameType, isFreeMode, allowSpectate }),
      });
      const res = await joinRoom({ roomId: data.room.id });
      if (res.ok) navigate(gameType === 'xiangqi' ? `/board/${data.room.id}` : gameType === 'embalming' ? `/embalming/${data.room.id}` : `/game/${data.room.id}`);
      else setError(res.error || '加入失败');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleJoinByCode = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await joinRoom({ code: joinCode.toUpperCase(), password: joinPassword });
      if (res.ok) {
        const roomId = useGame.getState().roomId;
        const rooms = useGame.getState().roomList;
        const r = rooms.find((x) => x.id === roomId);
        navigate(r?.gameType === 'xiangqi' ? `/board/${roomId}` : r?.gameType === 'embalming' ? `/embalming/${roomId}` : `/game/${roomId}`);
      } else setError(res.error || '加入失败');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleJoinRoom = async (room: RoomInfo) => {
    setError('');
    try {
      const res = await joinRoom({ roomId: room.id });
      if (res.ok) navigate((room as any).gameType === 'xiangqi' ? `/board/${room.id}` : (room as any).gameType === 'embalming' ? `/embalming/${room.id}` : `/game/${room.id}`);
      else setError(res.error || '加入失败');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleGrant = async () => {
    setGrantMsg('');
    if (!grantNickname.trim()) {
      setGrantMsg('请输入目标玩家昵称');
      return;
    }
    if (!grantAmount || grantAmount <= 0) {
      setGrantMsg('请输入充值金额');
      return;
    }
    try {
      const data = await apiFetch('/auth/admin-grant', {
        method: 'POST',
        body: JSON.stringify({ password: grantPassword, targetNickname: grantNickname.trim(), amount: grantAmount, asset: grantAsset }),
      });
      const unit = data.asset === 'diamonds' ? '钻石' : '筹码';
      setGrantMsg(`充值成功：给「${data.target.nickname}」增加 ${data.amount} ${unit}`);
      setGrantPassword('');
      setGrantNickname('');
      refresh();
      // 充值成功后退出充值界面
      setShowGrant(false);
      // 显示成功提示
      setError(`✅ 充值成功：给「${data.target.nickname}」增加 ${data.amount} ${unit}`);
      setTimeout(() => setError(''), 3000);
    } catch (err: any) {
      setGrantMsg(err.message || '充值失败');
    }
  };

  const handleRelief = async () => {
    setReliefMsg('');
    try {
      const data = await apiFetch('/auth/me/relief', { method: 'POST', body: '{}' });
      updateUser(data.user);
      setReliefMsg(`救济成功：已发放 ${data.amount} 筹码（累计救济 ${data.user.reliefCount} 次）`);
      setTimeout(() => setShowRelief(false), 1500);
    } catch (err: any) {
      setReliefMsg(err.message || '救济失败');
    }
  };

  const handleBecomeAdmin = async () => {
    setBecomeMsg('');
    if (!becomePassword.trim()) {
      setBecomeMsg('请输入密码');
      return;
    }
    try {
      const data = await apiFetch('/auth/become-admin', {
        method: 'POST',
        body: JSON.stringify({ password: becomePassword }),
      });
      updateUser(data.user);
      setBecomeMsg('恭喜！你已成为管理员 🐺');
      setBecomePassword('');
      setTimeout(() => setShowBecomeAdmin(false), 1200);
    } catch (err: any) {
      setBecomeMsg(err.message || '密码错误');
    }
  };

  const handleFollow = async (targetUserId: string) => {
    const res = await followRoom(targetUserId);
    if (res.ok && res.roomId) {
      navigate(`/game/${res.roomId}`);
    } else {
      setError(res.error || '跟房失败');
    }
  };

  const avatarEmojis = ['🦊', '🐱', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄'];

  return (
    <div className="felt-bg min-h-screen">
      {/* 顶栏 */}
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={logo} alt="狼王的服务器" className="w-9 h-9 rounded-full object-cover ring-2 ring-white/20" />
            <span className="font-bold text-lg hidden sm:block">狼王的服务器</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-yellow-300 font-semibold">💰 {user?.chips.toLocaleString()}</span>
            <button onClick={() => setShowOnline(!showOnline)} className="text-white/60 text-sm hidden sm:block hover:text-white">
              在线 {onlineCount}
            </button>
            <button onClick={() => navigate('/help')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">帮助</button>
            <button onClick={() => navigate('/profile')} className="flex items-center gap-2 px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">
              <span>{user?.avatar || avatarEmojis[(user?.nickname?.length || 0) % 8]}</span>
              <span className="hidden sm:block">{user?.nickname}</span>
            </button>
            {user?.role === 'admin' && (
              <button onClick={() => navigate('/admin')} className="px-3 py-1.5 rounded bg-red-500/30 hover:bg-red-500/40 text-sm">管理</button>
            )}
            <button onClick={logout} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">退出</button>
          </div>
        </div>
      </header>

      {/* 在线玩家昵称列表 */}
      {showOnline && (
        <div className="bg-black/40 backdrop-blur border-b border-white/10">
          <div className="max-w-6xl mx-auto px-4 py-3">
            <div className="text-white/60 text-xs mb-2">在线玩家（{onlineCount}）</div>
            {onlineUsers.length === 0 ? (
              <div className="text-white/40 text-sm">暂无在线玩家</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {onlineUsers.map((u, i) => (
                  <div key={i} className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-sm">
                    <span>{u.avatar || '🙂'}</span>
                    <span>{u.nickname}</span>
                    {u.roomId && u.userId !== user?.id && (
                      <button onClick={() => handleFollow(u.userId)} className="ml-1 px-2 py-0.5 rounded bg-yellow-400/80 text-green-900 text-xs font-bold hover:bg-yellow-300">
                        跟房
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 py-6">
        {/* 操作按钮 */}
        <div className="flex flex-wrap gap-3 mb-6">
          <button onClick={() => setShowCreate(true)} className="px-6 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition shadow-lg">
            ➕ 创建房间
          </button>
          <button onClick={() => setShowJoin(true)} className="px-6 py-3 rounded-xl bg-white/10 text-white font-bold hover:bg-white/20 transition">
            🔑 输入房间码加入
          </button>
          <button onClick={() => { if (user?.isGuest) { setError('游客请先注册/登录后再使用画板'); return; } navigate('/canvas'); }} className="px-6 py-3 rounded-xl bg-cyan-500 text-white font-bold hover:bg-cyan-400 transition shadow-lg">
            🎨 共创画板
          </button>
          <button onClick={() => { if (user?.isGuest) { setError('游客请先注册/登录后再使用聊天房'); return; } navigate('/chatroom'); }} className="px-6 py-3 rounded-xl bg-pink-500 text-white font-bold hover:bg-pink-400 transition shadow-lg">
            💬 聊天房
          </button>
          <button onClick={() => { if (user?.isGuest) { setError('游客请先注册/登录后再使用货币兑换'); return; } navigate('/wallet'); }} className="px-6 py-3 rounded-xl bg-cyan-500 text-white font-bold hover:bg-cyan-400 transition shadow-lg">
            💱 货币兑换
          </button>
          {!user?.isGuest && (
            <button onClick={() => navigate('/bugbox')} className="px-6 py-3 rounded-xl bg-orange-500 text-white font-bold hover:bg-orange-400 transition shadow-lg">
              🐛 Bug 留言箱
            </button>
          )}
          <button onClick={() => { if (user?.isGuest) { setError('游客请先注册/登录后再使用学习空间'); return; } navigate('/learning'); }} className="px-6 py-3 rounded-xl bg-indigo-500 text-white font-bold hover:bg-indigo-400 transition shadow-lg">
            📚 学习空间
          </button>
          {user?.role === 'admin' && (
            <button onClick={() => { setShowGrant(true); setGrantMsg(''); }} className="px-6 py-3 rounded-xl bg-emerald-500 text-white font-bold hover:bg-emerald-400 transition shadow-lg">
              💎 密码充值
            </button>
          )}
          {user?.role !== 'admin' && (
            <button onClick={() => { setShowBecomeAdmin(true); setBecomeMsg(''); }} className="px-6 py-3 rounded-xl bg-purple-500 text-white font-bold hover:bg-purple-400 transition shadow-lg">
              🐺 成为管理员
            </button>
          )}
          {/* 救济入口：筹码为负时显示 */}
          {(user?.chips ?? 0) < 0 && (
            <button onClick={() => { setShowRelief(true); setReliefMsg(''); }} className="px-6 py-3 rounded-xl bg-orange-500 text-white font-bold hover:bg-orange-400 transition shadow-lg">
              🤝 申请救济
            </button>
          )}
        </div>

        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/20 text-red-200">{error}</div>
        )}

        {/* 房间列表 */}
        <h2 className="text-xl font-bold mb-4">房间列表</h2>
        {roomList.length === 0 ? (
          <div className="text-center py-12 text-white/50">
            <div className="text-5xl mb-3">🎲</div>
            <p>暂无房间，快来创建第一个房间吧</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {roomList.map((room) => (
              <div key={room.id} className="bg-black/30 rounded-xl p-4 hover:bg-black/40 transition cursor-pointer" onClick={() => handleJoinRoom(room)}>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold truncate">{room.name}</span>
                  <span className={`px-2 py-0.5 rounded text-xs ${room.status === 'playing' ? 'bg-red-500/40 text-red-100' : 'bg-green-500/40 text-green-100'}`}>
                    {room.status === 'playing' ? '进行中' : '等待中'}
                  </span>
                </div>
                <div className="text-white/60 text-sm space-y-1">
                  <div>类型：<span className="text-cyan-300">{gameTypeLabel(room.gameType)}</span>{room.isFreeMode && <span className="text-amber-300 ml-1">🎮 娱乐</span>}</div>
                  <div>房间码：<span className="text-yellow-300 font-mono font-bold">{room.code}</span></div>
                  <div>玩家：{room.playerCount}/{room.maxPlayers}</div>
                  <div>下注：{room.minBet} - {room.maxBet}</div>
                  {room.isPrivate && <div className="text-amber-300">🔒 私人房间</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* 创建房间弹窗 */}
      {showCreate && (
        <Modal title="创建房间" onClose={() => setShowCreate(false)}>
          <div className="space-y-3">
            <Field label="游戏类型">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { key: 'blackjack', label: '21 点' },
                  { key: 'texas', label: '德州扑克' },
                  { key: 'doudizhu', label: '斗地主' },
                  { key: 'xiangqi', label: '中国象棋' },
                  { key: 'embalming', label: '防腐' },
                ].map((g) => (
                  <button
                    key={g.key}
                    onClick={() => setGameType(g.key as any)}
                    className={`py-2 rounded-lg font-bold text-sm transition ${gameType === g.key ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </Field>
            {gameType === 'xiangqi' && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={allowSpectate} onChange={(e) => setAllowSpectate(e.target.checked)} />
                允许观战
              </label>
            )}
            {gameType === 'doudizhu' && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isFreeMode} onChange={(e) => setIsFreeMode(e.target.checked)} />
                娱乐模式（不赌筹码，纯计分）
              </label>
            )}
            <Field label="房间名称">
              <input value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder={`${user?.nickname} 的房间`} className="input" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="最低下注">
                <input type="number" value={minBet} onChange={(e) => setMinBet(Number(e.target.value))} className="input" min={10} />
              </Field>
              <Field label="最高下注">
                <input type="number" value={maxBet} onChange={(e) => setMaxBet(Number(e.target.value))} className="input" min={minBet} />
              </Field>
            </div>
            <Field label="最大玩家数">
              <select value={maxPlayers} onChange={(e) => setMaxPlayers(Number(e.target.value))} className="input">
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} 人</option>)}
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
              设为私人房间
            </label>
            {isPrivate && (
              <Field label="房间密码">
                <input value={password} onChange={(e) => setPassword(e.target.value)} className="input" placeholder="留空则无需密码" />
              </Field>
            )}
            <button onClick={handleCreate} disabled={loading} className="w-full py-3 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition disabled:opacity-50">
              {loading ? '创建中...' : '创建并进入'}
            </button>
          </div>
        </Modal>
      )}

      {/* 加入房间弹窗 */}
      {showJoin && (
        <Modal title="输入房间码加入" onClose={() => setShowJoin(false)}>
          <div className="space-y-3">
            <Field label="房间码（6 位）">
              <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} className="input text-center font-mono text-xl tracking-widest" maxLength={6} placeholder="ABC123" />
            </Field>
            <Field label="密码（私人房间需要）">
              <input value={joinPassword} onChange={(e) => setJoinPassword(e.target.value)} className="input" placeholder="无密码留空" />
            </Field>
            <button onClick={handleJoinByCode} disabled={loading || joinCode.length !== 6} className="w-full py-3 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition disabled:opacity-50">
              {loading ? '加入中...' : '加入房间'}
            </button>
          </div>
        </Modal>
      )}

      {/* 密码充值弹窗（管理员） */}
      {showGrant && (
        <Modal title="💎 密码充值" onClose={() => setShowGrant(false)}>
          <div className="space-y-3">
            <p className="text-sm text-white/70">输入密码后，给指定玩家充值指定金额。</p>
            <Field label="充值密码">
              <input type="password" value={grantPassword} onChange={(e) => setGrantPassword(e.target.value)} className="input" placeholder="请输入密码" />
            </Field>
            <Field label="目标玩家昵称（可以是自己）">
              <input value={grantNickname} onChange={(e) => setGrantNickname(e.target.value)} className="input" placeholder="输入玩家昵称" />
            </Field>
            <Field label="代币类型">
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setGrantAsset('chips')} className={`py-2 rounded font-bold transition ${grantAsset === 'chips' ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>💰 筹码</button>
                <button onClick={() => setGrantAsset('diamonds')} className={`py-2 rounded font-bold transition ${grantAsset === 'diamonds' ? 'bg-cyan-500 text-white' : 'bg-white/10 hover:bg-white/20'}`}>💎 钻石</button>
              </div>
            </Field>
            <Field label="充值金额">
              <div className="flex flex-wrap gap-2">
                {[500, 1000, 2000, 5000, 10000].map((n) => (
                  <button key={n} onClick={() => setGrantAmount(n)} className={`px-3 py-1.5 rounded text-sm font-bold transition ${grantAmount === n ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
                    {n}
                  </button>
                ))}
              </div>
              <input type="number" value={grantAmount} onChange={(e) => setGrantAmount(Number(e.target.value))} className="input mt-2" min={1} placeholder="自定义金额" />
            </Field>
            {grantMsg && <div className="px-3 py-2 rounded bg-white/10 text-yellow-300 text-sm">{grantMsg}</div>}
            <button onClick={handleGrant} className="w-full py-3 rounded-lg bg-emerald-500 text-white font-bold hover:bg-emerald-400 transition">
              确认充值 +{grantAmount} {grantAsset === 'chips' ? '筹码' : '钻石'}
            </button>
          </div>
        </Modal>
      )}

      {/* 救济弹窗 */}
      {showRelief && (
        <Modal title="🤝 申请救济" onClose={() => setShowRelief(false)}>
          <div className="space-y-3">
            <p className="text-sm text-white/70">你的筹码为负数，可向系统申请一次救济，发放 500 筹码。</p>
            <p className="text-sm text-white/50">当前累计被救济：{user?.reliefCount ?? 0} 次</p>
            {reliefMsg && <div className="px-3 py-2 rounded bg-white/10 text-yellow-300 text-sm">{reliefMsg}</div>}
            <button onClick={handleRelief} className="w-full py-3 rounded-lg bg-orange-500 text-white font-bold hover:bg-orange-400 transition">
              确认申请救济（+500 筹码）
            </button>
          </div>
        </Modal>
      )}

      {/* 学习空间开发中提示 */}
      {showLearningNotice && (
        <Modal title="📚 学习空间" onClose={() => setShowLearningNotice(false)}>
          <div className="space-y-3 text-center">
            <div className="text-5xl">🚧</div>
            <p className="text-white/80 font-semibold">学习空间正在开发中</p>
            <p className="text-white/60 text-sm">知识总结、测试网站、讲解教学等内容即将上线，敬请期待。</p>
            <button onClick={() => setShowLearningNotice(false)} className="w-full py-3 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
              我知道了
            </button>
          </div>
        </Modal>
      )}

      {/* 成为管理员弹窗 */}
      {showBecomeAdmin && (
        <Modal title="🐺 成为管理员" onClose={() => setShowBecomeAdmin(false)}>
          <div className="space-y-3">
            <p className="text-sm text-white/70">输入密码后，你将成为管理员，头像变为狼 🐺。</p>
            <Field label="管理员密码">
              <input type="password" value={becomePassword} onChange={(e) => setBecomePassword(e.target.value)} className="input" placeholder="请输入密码" />
            </Field>
            {becomeMsg && <div className="px-3 py-2 rounded bg-white/10 text-yellow-300 text-sm">{becomeMsg}</div>}
            <button onClick={handleBecomeAdmin} className="w-full py-3 rounded-lg bg-purple-500 text-white font-bold hover:bg-purple-400 transition">
              成为管理员
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className="bg-green-900 rounded-2xl p-6 w-full max-w-md shadow-2xl fade-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-bold">{title}</h3>
          <button onClick={onClose} className="text-white/60 hover:text-white text-2xl">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm text-white/70 mb-1">{label}</label>
      {children}
    </div>
  );
}

function gameTypeLabel(gt?: string) {
  if (gt === 'texas') return '德州扑克';
  if (gt === 'doudizhu') return '斗地主';
  if (gt === 'xiangqi') return '中国象棋';
  if (gt === 'embalming') return '防腐';
  return '21 点';
}
