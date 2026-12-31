import { useEffect, useState, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { getSocket } from '../lib/socket';

// 角色显示映射（前端展示用，与后端规则层一致）
const ROLE_INFO: Record<string, { name: string; mp: number; icon: string; ability: string }> = {
  alien:      { name: '外星人',   mp: -1, icon: '👽', ability: '被监禁即胜；优等生发动时可伸舌伪装犯人' },
  infected:   { name: '感染者',   mp: 0,  icon: '🧟', ability: '调和失败即胜；下回合开始若正面朝上可取调和区1张牌' },
  criminal:   { name: '犯人',     mp: 0,  icon: '🔪', ability: '不被监禁即胜；不可主动打出，只能靠技能转手' },
  accomplice: { name: '共犯',     mp: 0,  icon: '🕵️', ability: '犯人胜利即胜；移动1张怀疑牌到另一玩家面前' },
  president:  { name: '学生会长', mp: 3,  icon: '👑', ability: '调和成功即胜；开局先手，无主动技能' },
  monitor:    { name: '班长',     mp: 2,  icon: '📋', ability: '调和成功即胜；选1玩家互换1张手牌' },
  honor:      { name: '优等生',   mp: 2,  icon: '🎓', ability: '调和成功即胜；查看犯人（伸舌）' },
  discipline: { name: '风纪委员', mp: 1,  icon: '📏', ability: '调和成功即胜；查看某人全部手牌' },
  health:     { name: '保健委员', mp: 1,  icon: '💊', ability: '调和成功即胜；夺走1张已使用的牌' },
  librarian:  { name: '图书委员', mp: 1,  icon: '📚', ability: '调和成功即胜；查看调和区所有牌' },
  lady:       { name: '大小姐',   mp: 1,  icon: '👗', ability: '调和成功即胜；随机抽1玩家1手牌再返还' },
  newspaper:  { name: '新闻部',   mp: 1,  icon: '📰', ability: '调和成功即胜；所有人传1张牌给左手' },
  goHome:     { name: '归宅部',   mp: 0,  icon: '🏠', ability: '无任何人胜利时即胜；交换手牌与调和区1张牌' },
};

interface State {
  roomId: string;
  hostId: string;
  gameName: string;
  status: string;
  players: { userId: string; nickname: string; avatar: string; connected: boolean; handCount: number; locked: boolean; hand?: any[] }[];
  reconcileZone: string[];
  reconcileCount: number;
  usedZoneCount: number;
  suspicion: Record<string, number>;
  currentTurn: string | null;
  result: string;
  winnerFaction: string;
  target: number | null;
}

export default function EmbalmingPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const socket = getSocket();

  const [state, setState] = useState<State | null>(null);
  const [myHand, setMyHand] = useState<any[]>([]);
  const [myLocked, setMyLocked] = useState(false);
  const [selectedCard, setSelectedCard] = useState<string | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [peek, setPeek] = useState<string[] | null>(null);
  const [chat, setChat] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onState = (s: State) => setState(s);
    const onPrivate = (p: any) => { if (p.userId === user?.id) { setMyHand(p.hand || []); setMyLocked(!!p.locked); } };
    const onPeek = (p: any) => setPeek(p.cards || null);
    const onPeekReconcile = (p: any) => setPeek(p.cards || null);
    const onChat = (m: any) => setChat((prev) => (prev.some((c) => c.id === m.id) ? prev : [...prev, m].slice(-100)));
    const onConnect = () => {
      if (roomId) socket.emit('room:reconnect', { roomId }, (res: any) => {
        if (res?.ok) socket.emit('embalming:getState', {}, (r: any) => { if (r?.ok) setState(r.state); });
      });
    };
    socket.on('embalming:state', onState);
    socket.on('embalming:private', onPrivate);
    socket.on('embalming:peek', onPeek);
    socket.on('embalming:peekReconcile', onPeekReconcile);
    socket.on('chat:message', onChat);
    socket.on('connect', onConnect);
    socket.emit('embalming:getState', {}, (res: any) => { if (res?.ok) setState(res.state); });
    return () => {
      socket.off('embalming:state', onState);
      socket.off('embalming:private', onPrivate);
      socket.off('embalming:peek', onPeek);
      socket.off('embalming:peekReconcile', onPeekReconcile);
      socket.off('chat:message', onChat);
      socket.off('connect', onConnect);
    };
  }, [socket, roomId, user]);

  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight }); }, [chat]);

  const isHost = state?.hostId === user?.id;
  const isMyTurn = state?.currentTurn === user?.id;
  const me = state?.players.find((p) => p.userId === user?.id);

  const startGame = () => {
    socket.emit('embalming:start', {}, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '开始失败');
    });
  };

  const doAction = (action: 'activate' | 'reconcile' | 'suspect', params: any = {}) => {
    if (!selectedCard) { setMsg('请先选择一张手牌'); return; }
    socket.emit('embalming:action', { action, params: { ...params, cardUid: selectedCard } }, (res: any) => {
      if (res?.ok) { setSelectedCard(null); setSelectedTarget(null); setPeek(null); }
      else setMsg(res?.error || '操作失败');
    });
  };

  const handleLeave = () => { socket.emit('room:leave', {}, () => {}); navigate('/'); };
  const sendChat = () => { if (!chatInput.trim()) return; socket.emit('chat:send', { content: chatInput.trim(), type: 'text' }); setChatInput(''); };

  if (!state) return <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center">加载中...</div>;

  const winnerText: Record<string, string> = {
    alien: '👽 外星人胜', infected: '🧟 感染者胜', criminal: '🔪 犯人/共犯胜',
    student: '🏫 学生阵营胜', goHome: '🏠 归宅部胜', draw: '💀 全员同归于尽',
  };

  return (
    <div className="flex flex-col h-screen bg-neutral-900 text-white">
      <header className="bg-black/40 px-3 py-2 flex items-center gap-3 flex-wrap">
        <button onClick={handleLeave} className="px-3 py-1.5 rounded bg-white/10 text-sm">← 退出</button>
        <span className="font-bold">❄️ {state.gameName}</span>
        <span className="text-white/60 text-xs">状态：{state.status === 'waiting' ? '等待中' : state.status === 'playing' ? '进行中' : '已结束'}</span>
        {state.target != null && <span className="text-yellow-300 text-xs">目标值 {state.target}</span>}
        {state.status === 'finished' && <span className="text-yellow-300 text-sm font-bold">🏆 {winnerText[state.winnerFaction] || state.winnerFaction}</span>}
        {isMyTurn && state.status === 'playing' && <span className="text-green-300 text-xs font-bold">● 轮到你行动</span>}
      </header>

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* 主游戏区 */}
        <div className="flex-1 flex flex-col p-4 overflow-auto">
          {/* 调和区 + 已使用区 */}
          <div className="flex gap-3 mb-4 flex-wrap">
            <div className="bg-black/30 rounded-xl p-3 flex-1 min-w-[160px]">
              <div className="text-xs text-white/60 mb-2">调和区（{state.reconcileCount}）</div>
              <div className="flex gap-2 flex-wrap">
                {state.reconcileZone.map((r, i) => (
                  <CardFace key={i} role={r} />
                ))}
                {state.reconcileCount === 0 && <span className="text-white/30 text-xs">空</span>}
              </div>
            </div>
            <div className="bg-black/30 rounded-xl p-3 flex-1 min-w-[160px]">
              <div className="text-xs text-white/60 mb-2">已使用区（{state.usedZoneCount}）</div>
              <span className="text-white/30 text-xs">背面朝上（不可见）</span>
            </div>
          </div>

          {/* 其他玩家（含怀疑区） */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
            {state.players.filter((p) => p.userId !== user?.id).map((p) => (
              <div key={p.userId} className={`bg-black/30 rounded-xl p-3 ${state.currentTurn === p.userId ? 'ring-2 ring-yellow-400' : ''}`}>
                <div className="flex items-center gap-2 mb-2">
                  <span>{p.avatar || '🙂'}</span>
                  <span className="text-sm font-semibold truncate">{p.nickname}</span>
                  {!p.connected && <span className="text-red-400 text-xs">离线</span>}
                </div>
                <div className="text-xs text-white/60">手牌 {p.handCount} 张{p.locked && <span className="text-amber-300 ml-1">🔒锁定</span>}</div>
                <div className="text-xs text-red-300 mt-1">怀疑 {state.suspicion[p.userId] || 0}</div>
                {selectedTarget === p.userId && <span className="text-green-300 text-xs">已选为目标</span>}
                {isMyTurn && selectedCard && (
                  <button onClick={() => setSelectedTarget(p.userId)} className="mt-1 px-2 py-0.5 rounded bg-white/10 text-xs">选择为目标</button>
                )}
              </div>
            ))}
          </div>

          {/* 自己的手牌 */}
          <div className="mt-auto">
            <div className="text-sm font-bold mb-2">你的手牌 {myLocked && <span className="text-amber-300">🔒 已锁定</span>}</div>
            <div className="flex gap-3 flex-wrap pb-4">
              {myHand.map((c) => (
                <button
                  key={c.uid}
                  onClick={() => setSelectedCard(selectedCard === c.uid ? null : c.uid)}
                  className={`p-4 rounded-xl border-2 transition min-w-[100px] ${selectedCard === c.uid ? 'border-yellow-400 bg-yellow-400/20 scale-105' : 'border-white/10 bg-black/30 hover:border-white/30'}`}
                >
                  <div className="text-3xl mb-1 text-center">{ROLE_INFO[c.role]?.icon || '?'}</div>
                  <div className="text-sm font-bold text-center">{ROLE_INFO[c.role]?.name || c.role}</div>
                  <div className="text-xs text-white/50 text-center mt-1">MP {ROLE_INFO[c.role]?.mp}</div>
                </button>
              ))}
              {myHand.length === 0 && <span className="text-white/30 text-sm">无手牌</span>}
            </div>
          </div>
        </div>

        {/* 右侧操作栏 + 聊天 */}
        <div className="w-full lg:w-80 bg-black/30 border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col overflow-hidden">
          <div className="p-3 border-b border-white/10 space-y-2">
            <div className="font-semibold text-sm">操作</div>
            {state.status === 'waiting' && isHost && (
              <button onClick={startGame} className="w-full py-2 rounded bg-yellow-400 text-green-900 font-bold text-sm">开始游戏（需3-6人）</button>
            )}
            {state.status === 'playing' && isMyTurn && !myLocked && (
              <div className="space-y-2">
                <div className="text-xs text-white/60">选择一张手牌，然后选择行动：</div>
                <button onClick={() => doAction('activate')} className="w-full py-2 rounded bg-cyan-500 text-white font-bold text-sm">正面发动能力</button>
                <button onClick={() => doAction('reconcile')} className="w-full py-2 rounded bg-green-500 text-white font-bold text-sm">背面防腐调和</button>
                <button onClick={() => { if (selectedTarget) doAction('suspect', { targetId: selectedTarget }); else setMsg('请先在上方选择一个怀疑目标'); }} className="w-full py-2 rounded bg-red-500 text-white font-bold text-sm">背面怀疑他人</button>
              </div>
            )}
            {state.status === 'playing' && myLocked && (
              <div className="text-amber-300 text-xs">你已锁定身份（手牌剩1张），跳过回合，但仍可被怀疑</div>
            )}
            {peek && (
              <div className="bg-white/5 rounded-lg p-2 text-xs">
                <div className="text-cyan-300 mb-1">👁 查看结果：</div>
                <div className="flex gap-1 flex-wrap">
                  {peek.map((r, i) => <span key={i}>{ROLE_INFO[r]?.icon} {ROLE_INFO[r]?.name}</span>)}
                </div>
              </div>
            )}
            {msg && <div className="text-red-300 text-xs" onClick={() => setMsg('')}>{msg}</div>}
          </div>

          <div className="flex-1 flex flex-col overflow-hidden">
            <div ref={chatRef} className="flex-1 overflow-y-auto p-3 space-y-2">
              {chat.map((m) => (
                <div key={m.id} className="text-sm"><span className="text-white/50">{m.nickname}: </span><span>{m.content}</span></div>
              ))}
            </div>
            <div className="p-2 flex gap-2 border-t border-white/10">
              <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendChat()} placeholder="说点什么..." className="flex-1 px-2 py-1.5 rounded bg-white/10 text-sm" />
              <button onClick={sendChat} className="px-3 py-1.5 rounded bg-yellow-400 text-green-900 text-sm font-bold">发送</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CardFace({ role }: { role: string }) {
  const info = ROLE_INFO[role] || { name: role, icon: '?', mp: 0 };
  return (
    <div className="w-16 h-20 rounded-lg bg-gradient-to-b from-indigo-600 to-indigo-800 border border-white/20 flex flex-col items-center justify-center p-1">
      <div className="text-xl leading-none">{info.icon}</div>
      <div className="text-[10px] text-center leading-tight mt-1 break-words">{info.name}</div>
      <div className="text-[9px] text-white/50 mt-0.5">MP{info.mp}</div>
    </div>
  );
}
