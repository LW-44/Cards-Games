import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { getSocket } from '../lib/socket';
import { apiFetch } from '../lib/api';

// 棋子 Unicode 显示映射
const PIECE_GLYPH: Record<string, string> = {
  'red_king': '帥', 'red_advisor': '仕', 'red_elephant': '相', 'red_rook': '車', 'red_knight': '馬', 'red_cannon': '炮', 'red_pawn': '兵',
  'black_king': '將', 'black_advisor': '士', 'black_elephant': '象', 'black_rook': '車', 'black_knight': '馬', 'black_cannon': '砲', 'black_pawn': '卒',
};

interface BoardState {
  roomId: string; hostId: string; gameType: string; gameName: string; status: string;
  board: (any | null)[][]; turn: string; moveHistory: any[];
  seats: { side: string; userId: string; nickname: string; avatar: string; chips: number; connected: boolean; betAgreed: boolean; ready: boolean }[];
  spectators: { userId: string; nickname: string; avatar: string }[];
  betProposal: { amount: number; proposedBy: string } | null;
  betAmount: number; result: string; allowSpectate: boolean; chipThreshold: number;
}

export default function BoardGamePage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const refresh = useAuth((s) => s.refresh);
  const socket = getSocket();

  const [state, setState] = useState<BoardState | null>(null);
  const [selected, setSelected] = useState<{ row: number; col: number } | null>(null);
  const [legalTargets, setLegalTargets] = useState<{ row: number; col: number }[]>([]);
  const [betInput, setBetInput] = useState(0);
  const [msg, setMsg] = useState('');
  const [chat, setChat] = useState<any[]>([]);
  const [systemMessages, setSystemMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');

  const chatRef = useRef<HTMLDivElement>(null);

  // 监听棋盘状态
  useEffect(() => {
    const onState = (s: BoardState) => setState(s);
    const onChat = (m: any) => setChat((prev) => (prev.some((c) => c.id === m.id) ? prev : [...prev, m].slice(-100)));
    const onSystem = (m: any) => setSystemMessages((prev) => [...prev, m].slice(-50));
    socket.on('board:state', onState);
    socket.on('chat:message', onChat);
    socket.on('system:message', onSystem);
    // 主动拉一次状态
    socket.emit('board:getState', {}, (res: any) => {
      if (res?.ok) setState(res.state);
    });
    return () => {
      socket.off('board:state', onState);
      socket.off('chat:message', onChat);
      socket.off('system:message', onSystem);
    };
  }, [socket]);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: 'smooth' });
  }, [chat, systemMessages]);

  const me = user ? state?.seats.find((s) => s.userId === user.id) : undefined;
  const isSpectator = !!user && !me && state?.spectators.some((s) => s.userId === user.id);
  const isHost = state?.hostId === user?.id;
  const mySide = me?.side;

  // 点击棋盘格
  const onClickCell = (row: number, col: number) => {
    if (state?.status !== 'playing') { setMsg('对局未开始'); return; }
    if (!me) { setMsg('观战者不能落子'); return; }
    if (state.turn !== mySide) { setMsg('还没轮到你走'); return; }

    const piece = state.board[row][col];
    // 选中己方棋子
    if (piece && piece.side === mySide) {
      setSelected({ row, col });
      // 请求合法落点（本地简化：不请求后端，直接高亮所有可能，实际由后端校验）
      setLegalTargets([]);
      return;
    }
    // 尝试落子
    if (selected) {
      socket.emit('board:move', { from: selected, to: { row, col } }, (res: any) => {
        if (!res?.ok) { setMsg(res?.error || '非法走子'); }
        setSelected(null);
      });
    }
  };

  const proposeBet = () => {
    socket.emit('board:proposeBet', { amount: betInput }, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '提议失败');
    });
  };

  const agreeBet = () => {
    socket.emit('board:agreeBet', {}, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '同意失败');
    });
  };

  const resign = () => {
    if (!confirm('确认认输？')) return;
    socket.emit('board:resign', {}, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '认输失败');
    });
  };

  const offerDraw = () => {
    socket.emit('board:offerDraw', {}, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '求和失败');
    });
  };

  const kickSpectator = (targetId: string) => {
    socket.emit('board:kick', { targetId }, (res: any) => {
      if (!res?.ok) setMsg(res?.error || '踢人失败');
    });
  };

  const sendChat = () => {
    if (!chatInput.trim()) return;
    socket.emit('chat:send', { content: chatInput.trim(), type: 'text' });
    setChatInput('');
  };

  const handleLeave = () => {
    socket.emit('room:leave', {}, () => {});
    navigate('/');
  };

  if (!state) {
    return <div className="min-h-screen bg-neutral-900 text-white flex items-center justify-center">加载中...</div>;
  }

  const resultText = (() => {
    if (state.result === 'red_win') return '红方胜';
    if (state.result === 'black_win') return '黑方胜';
    if (state.result === 'draw') return '和棋';
    return '';
  })();

  return (
    <div className="flex flex-col h-screen bg-neutral-900 text-white">
      <header className="bg-black/40 px-3 py-2 flex items-center gap-3 flex-wrap">
        <button onClick={handleLeave} className="px-3 py-1.5 rounded bg-white/10 text-sm">← 退出</button>
        <span className="font-bold">🏮 {state.gameName}</span>
        <span className="text-white/60 text-xs">状态：{state.status === 'waiting' ? '等待入座' : state.status === 'playing' ? '对局中' : '已结束'}</span>
        {state.betAmount > 0 && <span className="text-yellow-300 text-xs">底注 {state.betAmount}</span>}
        {resultText && <span className="text-yellow-300 text-sm font-bold">🏆 {resultText}</span>}
        {state.spectators.length > 0 && <span className="text-white/60 text-xs">👁 {state.spectators.length} 观战</span>}
      </header>

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* 棋盘区 */}
        <div className="flex-1 flex items-center justify-center p-3 overflow-auto">
          <div className="flex flex-col items-center gap-3">
            {/* 对手（黑方，上方） */}
            <SeatBar side="black" seat={state.seats.find((s) => s.side === 'black')} turn={state.turn} />
            {/* 棋盘 */}
            <div className="inline-block bg-amber-100 rounded p-2 shadow-xl">
              <div className="grid" style={{ gridTemplateColumns: `repeat(9, minmax(0,1fr))` }}>
                {state.board.map((row, r) =>
                  row.map((cell, c) => {
                    const isSelected = selected?.row === r && selected?.col === c;
                    const isLast = state.moveHistory.length > 0 && state.moveHistory[state.moveHistory.length - 1].to.row === r && state.moveHistory[state.moveHistory.length - 1].to.col === c;
                    return (
                      <div
                        key={`${r}-${c}`}
                        onClick={() => onClickCell(r, c)}
                        className={`w-9 h-9 sm:w-11 sm:h-11 flex items-center justify-center cursor-pointer relative border border-amber-200/60 text-2xl sm:text-3xl select-none ${isSelected ? 'bg-yellow-300/60' : ''} ${isLast ? 'ring-2 ring-red-400' : ''}`}
                        style={{ background: 'transparent' }}
                      >
                        {cell && (
                          <span className={cell.side === 'red' ? 'text-red-600' : 'text-neutral-800'}>
                            {PIECE_GLYPH[`${cell.side}_${cell.type}`] || '?'}
                          </span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            {/* 自己（红方，下方） */}
            <SeatBar side="red" seat={state.seats.find((s) => s.side === 'red')} turn={state.turn} />
          </div>
        </div>

        {/* 右侧栏：下注/操作 + 聊天 */}
        <div className="w-full lg:w-80 bg-black/30 border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col overflow-hidden">
          {/* 下注协商 + 操作 */}
          <div className="p-3 border-b border-white/10 space-y-2">
            <div className="font-semibold text-sm">对局操作</div>

            {/* 等待阶段：下注协商 */}
            {state.status === 'waiting' && (
              <div className="space-y-2">
                {state.betProposal ? (
                  <div className="text-sm">
                    <div className="text-white/70">当前提议底注：<span className="text-yellow-300 font-bold">{state.betProposal.amount}</span> 筹码</div>
                    {me && !me.betAgreed && <button onClick={agreeBet} className="w-full py-2 rounded bg-green-500 text-white font-bold text-sm">同意下注</button>}
                    {state.seats.every((s) => s.betAgreed) && <div className="text-green-400 text-xs">双方已同意，等待开局</div>}
                  </div>
                ) : (
                  me && (
                    <div className="space-y-2">
                      <input type="number" value={betInput} onChange={(e) => setBetInput(Number(e.target.value))} className="w-full px-2 py-1.5 rounded bg-white/10 text-sm" min={0} placeholder="下注金额（0=不赌）" />
                      <button onClick={proposeBet} className="w-full py-2 rounded bg-amber-500 text-white font-bold text-sm">提出下注</button>
                    </div>
                  )
                )}
              </div>
            )}

            {/* 对局中：认输/求和 */}
            {state.status === 'playing' && me && (
              <div className="flex gap-2">
                <button onClick={resign} className="flex-1 py-2 rounded bg-red-500 text-white font-bold text-sm">认输</button>
                <button onClick={offerDraw} className="flex-1 py-2 rounded bg-white/10 text-sm">求和</button>
              </div>
            )}
            {state.status === 'playing' && isSpectator && <div className="text-white/50 text-xs">你正在观战</div>}
          </div>

          {/* 观战者列表 */}
          {state.spectators.length > 0 && (
            <div className="p-3 border-b border-white/10">
              <div className="text-xs text-white/60 mb-1">观战者</div>
              {state.spectators.map((s) => (
                <div key={s.userId} className="flex items-center gap-2 text-sm">
                  <span>{s.avatar || '🙂'}</span>
                  <span className="flex-1">{s.nickname}</span>
                  {(isHost || user?.role === 'admin') && <button onClick={() => kickSpectator(s.userId)} className="text-xs text-red-400">踢出</button>}
                </div>
              ))}
            </div>
          )}

          {/* 聊天 */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <div ref={chatRef} className="flex-1 overflow-y-auto p-3 space-y-2">
              {systemMessages.map((m, i) => (
                <div key={`s${i}`} className="text-center text-xs text-white/50">{m.content}</div>
              ))}
              {chat.map((m) => (
                <div key={m.id} className="text-sm">
                  <span className="text-white/50">{m.nickname}: </span>
                  <span>{m.content}</span>
                </div>
              ))}
            </div>
            <div className="p-2 flex gap-2 border-t border-white/10">
              <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendChat()} placeholder="说点什么..." className="flex-1 px-2 py-1.5 rounded bg-white/10 text-sm" />
              <button onClick={sendChat} className="px-3 py-1.5 rounded bg-yellow-400 text-green-900 text-sm font-bold">发送</button>
            </div>
          </div>
        </div>
      </div>

      {msg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded bg-red-500/90 text-white text-sm z-50" onClick={() => setMsg('')}>{msg}</div>
      )}
    </div>
  );
}

function SeatBar({ side, seat, turn }: { side: string; seat: any; turn: string }) {
  const isTurn = seat && seat.side === turn;
  return (
    <div className={`flex items-center gap-2 px-4 py-2 rounded-lg ${isTurn ? 'bg-yellow-400/20 ring-2 ring-yellow-400' : 'bg-black/30'} min-w-[160px] justify-center`}>
      <span className="text-xs font-bold">{side === 'red' ? '红方' : '黑方'}</span>
      {seat?.userId ? (
        <>
          <span>{seat.avatar || '🙂'}</span>
          <span className="text-sm">{seat.nickname}</span>
          {!seat.connected && <span className="text-red-400 text-xs">离线</span>}
          {isTurn && <span className="text-yellow-300 text-xs">● 走棋中</span>}
        </>
      ) : (
        <span className="text-white/40 text-sm">空位</span>
      )}
    </div>
  );
}
