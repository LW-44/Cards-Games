import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { getSocket } from '../lib/socket';
import { apiFetch } from '../lib/api';
import { playXiangqiMove, playXiangqiCapture, playXiangqiCheck, playXiangqiWin } from '../lib/sound';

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
  const [showOnline, setShowOnline] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const { onlineUsers, onlineCount } = useGame();

  const chatRef = useRef<HTMLDivElement>(null);
  const prevMoveLen = useRef(0);
  const prevResult = useRef('');

  // 监听棋盘状态
  useEffect(() => {
    const onState = (s: BoardState) => {
      setState(s);
      // 检测对方走子（moveHistory 长度增加）→ 播放音效
      const newLen = s.moveHistory?.length || 0;
      if (newLen > prevMoveLen.current) {
        const lastMove = s.moveHistory[newLen - 1];
        // 判断是否是自己走的（自己走已在回调里播过，这里只播对方走）
        // 简化：只要 moveHistory 增加且不是本回合刚触发，就播。用结果状态判断胜负。
        if (s.status === 'finished' && s.result !== prevResult.current) {
          playXiangqiWin();
          prevResult.current = s.result;
        } else if (lastMove?.captured) {
          playXiangqiCapture();
        } else {
          playXiangqiMove();
        }
        prevMoveLen.current = newLen;
      }
      if (s.status === 'finished' && s.result && s.result !== prevResult.current) {
        if (newLen === prevMoveLen.current) playXiangqiWin();
        prevResult.current = s.result;
      }
    };
    // 断线重连后恢复房间（避免网络瞬断后被当作离线清出座位）
    const onConnect = () => {
      if (roomId) {
        socket.emit('room:reconnect', { roomId }, (res: any) => {
          if (res?.ok) {
            socket.emit('board:getState', {}, (r: any) => {
              if (r?.ok) setState(r.state);
            });
          }
        });
      }
    };
    const onChat = (m: any) => setChat((prev) => (prev.some((c) => c.id === m.id) ? prev : [...prev, m].slice(-100)));
    const onSystem = (m: any) => setSystemMessages((prev) => [...prev, m].slice(-50));
    socket.on('board:state', onState);
    socket.on('connect', onConnect);
    socket.on('chat:message', onChat);
    socket.on('system:message', onSystem);
    // 主动拉一次状态
    socket.emit('board:getState', {}, (res: any) => {
      if (res?.ok) setState(res.state);
    });
    return () => {
      socket.off('board:state', onState);
      socket.off('connect', onConnect);
      socket.off('chat:message', onChat);
      socket.off('system:message', onSystem);
    };
  }, [socket, roomId]);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: 'smooth' });
  }, [chat, systemMessages]);

  const me = user ? state?.seats.find((s) => s.userId === user.id) : undefined;
  const isSpectator = !!user && !me && state?.spectators.some((s) => s.userId === user.id);
  const isHost = state?.hostId === user?.id;
  const mySide = me?.side;
  // 黑方视角翻转：黑方玩家看到的棋盘要「上下颠倒」，让己方棋子在下
  const flipBoard = mySide === 'black';

  // 点击棋盘格（传入的是屏幕坐标；翻转视角时需映射回真实坐标）
  const onClickCell = (row: number, col: number) => {
    // 翻转视角下，屏幕(row,col) 对应真实棋盘 (9-row, 8-col)
    const realRow = flipBoard ? 9 - row : row;
    const realCol = flipBoard ? 8 - col : col;

    if (state?.status !== 'playing') { setMsg('对局未开始'); return; }
    if (!me) { setMsg('观战者不能落子'); return; }
    if (state.turn !== mySide) { setMsg('还没轮到你走'); return; }

    const piece = state.board[realRow][realCol];
    // 点击己方棋子：请求合法落点并显示绿点
    if (piece && piece.side === mySide) {
      setSelected({ row: realRow, col: realCol });
      socket.emit('board:getLegalMoves', { from: { row: realRow, col: realCol } }, (res: any) => {
        if (res?.ok) {
          setLegalTargets(res.moves || []);
        } else {
          setLegalTargets([]);
          setMsg(res?.error || '无法查询走法');
        }
      });
      return;
    }
    // 点击合法落点（绿点）或已选中状态下的目标：走子
    if (selected) {
      socket.emit('board:move', { from: selected, to: { row: realRow, col: realCol } }, (res: any) => {
        if (res?.ok) {
          setSelected(null);
          setLegalTargets([]);
        } else {
          setMsg(res?.error || '非法走子');
        }
      });
    }
  };

  const proposeBet = () => {
    socket.emit('board:proposeBet', { amount: betInput }, (res: any) => {
      if (!res?.ok) {
        setMsg(res?.error || '提议失败');
      } else {
        // 乐观更新：立即刷新本地状态，避免依赖广播导致移动端"点没反应"
        socket.emit('board:getState', {}, (r: any) => {
          if (r?.ok) setState(r.state);
        });
      }
    });
  };

  const agreeBet = () => {
    socket.emit('board:agreeBet', {}, (res: any) => {
      if (!res?.ok) {
        setMsg(res?.error || '同意失败');
      } else {
        // 乐观更新：立即刷新本地状态
        socket.emit('board:getState', {}, (r: any) => {
          if (r?.ok) setState(r.state);
        });
      }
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

  const sendInvite = (targetId: string) => {
    socket.emit('invite:send', { inviteeId: targetId }, (res: any) => {
      if (res?.ok) setInviteMsg('✅ 邀请已发送');
      else setInviteMsg(res?.error || '邀请失败');
      setTimeout(() => setInviteMsg(''), 3000);
    });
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
        <button onClick={() => setShowOnline(!showOnline)} className="ml-auto text-white/60 hover:text-white text-sm">在线 {onlineCount}</button>
      </header>

      {/* 在线玩家列表（含邀请按钮） */}
      {showOnline && (
        <div className="bg-black/40 backdrop-blur border-b border-white/10">
          <div className="max-w-7xl mx-auto px-3 py-2">
            <div className="text-white/60 text-xs mb-1">在线玩家（{onlineCount}）</div>
            {inviteMsg && <div className="text-yellow-300 text-xs mb-1">{inviteMsg}</div>}
            {onlineUsers && onlineUsers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {onlineUsers.map((u, i) => {
                  const isSelf = u.userId === user?.id;
                  const inRoom = !!u.roomId;
                  return (
                    <span key={i} className="px-2.5 py-0.5 rounded-full bg-white/10 text-sm flex items-center gap-1.5">
                      <span>{u.avatar || '🙂'} {u.nickname}</span>
                      {isSelf ? (
                        <span className="text-white/40 text-xs">（我）</span>
                      ) : inRoom ? (
                        <span className="text-orange-300 text-xs">在房间中</span>
                      ) : (
                        <button onClick={() => sendInvite(u.userId)} className="text-xs px-1.5 py-0.5 rounded bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300">邀请</button>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="text-white/40 text-sm">暂无在线玩家</div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* 棋盘区 */}
        <div className="flex-1 flex items-center justify-center p-3 overflow-auto">
          <div className="flex flex-col items-center gap-3">
            {/* 对手（翻转视角时黑方在下方，故上方显示红方） */}
            <SeatBar side={flipBoard ? 'red' : 'black'} seat={state.seats.find((s) => s.side === (flipBoard ? 'red' : 'black'))} turn={state.turn} />
            {/* 棋盘（SVG：标准中国象棋棋盘线 + 圆形棋子） */}
            <div className="bg-[#d9a45b] rounded-lg p-2 shadow-xl">
              <XiangqiBoard
                board={state.board}
                selected={selected}
                legalTargets={legalTargets}
                lastMove={state.moveHistory.length > 0 ? state.moveHistory[state.moveHistory.length - 1] : null}
                onClickCell={onClickCell}
                flip={flipBoard}
              />
            </div>
            {/* 自己（翻转视角时黑方在下方，故下方显示黑方） */}
            <SeatBar side={flipBoard ? 'black' : 'red'} seat={state.seats.find((s) => s.side === (flipBoard ? 'black' : 'red'))} turn={state.turn} />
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
                    {me && !me.betAgreed && <button type="button" onClick={agreeBet} style={{ touchAction: 'manipulation' }} className="w-full py-3 rounded bg-green-500 text-white font-bold text-sm active:bg-green-600">同意下注</button>}
                    {state.seats.every((s) => s.betAgreed) && <div className="text-green-400 text-xs">双方已同意，等待开局</div>}
                  </div>
                ) : (
                  me && (
                    <div className="space-y-2">
                      <input type="number" inputMode="numeric" value={betInput} onChange={(e) => setBetInput(Number(e.target.value))} className="w-full px-2 py-1.5 rounded bg-white/10 text-sm" min={0} placeholder="下注金额（0=不赌）" />
                      <button type="button" onClick={proposeBet} style={{ touchAction: 'manipulation' }} className="w-full py-3 rounded bg-amber-500 text-white font-bold text-sm active:bg-amber-600">提出下注</button>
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

// ===== 象棋棋盘 SVG 渲染（标准正圆棋子，缩放不失真） =====
const CELL = 40;      // 交叉点间距（SVG 单位）
const PAD = 24;       // 棋盘边距
const R = 17;         // 棋子半径（< CELL/2 = 20，避免重叠）
const BOARD_W = PAD * 2 + CELL * 8;  // 9 列 = 8 格间距
const BOARD_H = PAD * 2 + CELL * 9;  // 10 行 = 9 格间距

function pos(row: number, col: number): { x: number; y: number } {
  return { x: PAD + col * CELL, y: PAD + row * CELL };
}

interface XiangqiBoardProps {
  board: (any | null)[][];
  selected: { row: number; col: number } | null;
  legalTargets: { row: number; col: number }[];
  lastMove: { from: { row: number; col: number }; to: { row: number; col: number } } | null;
  onClickCell: (row: number, col: number) => void;
  flip?: boolean;   // 黑方视角：棋盘上下翻转，让己方棋子在下
}

function XiangqiBoard({ board, selected, legalTargets, lastMove, onClickCell, flip = false }: XiangqiBoardProps) {
  // 翻转视角：把真实坐标 (row, col) 映射到屏幕坐标（上下颠倒、左右镜像）
  const screenPos = (row: number, col: number) => {
    const sr = flip ? 9 - row : row;
    const sc = flip ? 8 - col : col;
    return pos(sr, sc);
  };
  // 棋盘横线（10 条，全部完整贯穿左右；第 4、5 条之间即河界）
  const hLines = [];
  for (let r = 0; r < 10; r++) {
    const y = PAD + r * CELL;
    hLines.push(<line key={`h${r}`} x1={PAD} y1={y} x2={PAD + 8 * CELL} y2={y} stroke="#6b4226" strokeWidth={1.2} />);
  }
  // 棋盘竖线（9 条）：边线全高贯穿，其余 7 条在河界（第4-5横线之间）断开
  const vLines = [];
  for (let c = 0; c < 9; c++) {
    const x = PAD + c * CELL;
    if (c === 0 || c === 8) {
      // 边线全高
      vLines.push(<line key={`v${c}`} x1={x} y1={PAD} x2={x} y2={PAD + 9 * CELL} stroke="#6b4226" strokeWidth={1.2} />);
    } else {
      // 其余竖线在河界断开（上段到第 4 横线，下段从第 5 横线开始）
      vLines.push(<line key={`v${c}-t`} x1={x} y1={PAD} x2={x} y2={PAD + 4 * CELL} stroke="#6b4226" strokeWidth={1.2} />);
      vLines.push(<line key={`v${c}-b`} x1={x} y1={PAD + 5 * CELL} x2={x} y2={PAD + 9 * CELL} stroke="#6b4226" strokeWidth={1.2} />);
    }
  }
  // 九宫斜线（左右两个九宫）
  const palaces = [
    { c0: 3, c1: 5, r0: 0, r1: 2 },  // 黑方九宫（上）
    { c0: 3, c1: 5, r0: 7, r1: 9 },  // 红方九宫（下）
  ];
  const diagonals = [];
  for (const p of palaces) {
    const tl = pos(p.r0, p.c0), br = pos(p.r1, p.c1);
    const tr = pos(p.r0, p.c1), bl = pos(p.r1, p.c0);
    diagonals.push(<line key={`d${p.r0}-1`} x1={tl.x} y1={tl.y} x2={br.x} y2={br.y} stroke="#6b4226" strokeWidth={1.2} />);
    diagonals.push(<line key={`d${p.r0}-2`} x1={tr.x} y1={tr.y} x2={bl.x} y2={bl.y} stroke="#6b4226" strokeWidth={1.2} />);
  }
  // 楚河汉界：以中心竖线为界，左右两组独立绘制，留出明显空隙
  const riverY = PAD + 4.5 * CELL;
  const centerX = PAD + 4.5 * CELL;      // 棋盘中心竖线 x 坐标
  const riverFontSize = Math.round(CELL * 0.68);  // 字号随格距自适应（接近河界高度）
  const riverGap = CELL * 0.28;          // 组内两字间距偏移

  return (
    <svg
      viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
      width={BOARD_W * 0.9}
      height={BOARD_H * 0.9}
      className="select-none"
      style={{ maxWidth: '100%', maxHeight: '70vh' }}
    >
      {/* 棋盘底色 */}
      <rect x={0} y={0} width={BOARD_W} height={BOARD_H} fill="#d9a45b" rx={4} />
      {hLines}
      {vLines}
      {diagonals}
      {/* 楚河汉界：左组(楚/河)与右组(汉/界)分居中心线两侧，相距 4 格距，禁止跨中心线 */}
      {/* 翻转视角时左右互换，保证文字从己方视角正向阅读 */}
      <text x={flip ? centerX + 2 * CELL - riverGap : centerX - 2 * CELL - riverGap} y={riverY} fontSize={riverFontSize} fill="#5a3a1e" textAnchor="middle" dominantBaseline="middle" fontFamily="KaiTi, STKaiti, serif">{flip ? '汉' : '楚'}</text>
      <text x={flip ? centerX + 2 * CELL + riverGap : centerX - 2 * CELL + riverGap} y={riverY} fontSize={riverFontSize} fill="#5a3a1e" textAnchor="middle" dominantBaseline="middle" fontFamily="KaiTi, STKaiti, serif">{flip ? '界' : '河'}</text>
      <text x={flip ? centerX - 2 * CELL - riverGap : centerX + 2 * CELL - riverGap} y={riverY} fontSize={riverFontSize} fill="#5a3a1e" textAnchor="middle" dominantBaseline="middle" fontFamily="KaiTi, STKaiti, serif">{flip ? '楚' : '汉'}</text>
      <text x={flip ? centerX - 2 * CELL + riverGap : centerX + 2 * CELL + riverGap} y={riverY} fontSize={riverFontSize} fill="#5a3a1e" textAnchor="middle" dominantBaseline="middle" fontFamily="KaiTi, STKaiti, serif">{flip ? '河' : '界'}</text>

      {/* 上一步标记（目标点：红色同心圆） */}
      {lastMove && (() => {
        const t = screenPos(lastMove.to.row, lastMove.to.col);
        return <circle cx={t.x} cy={t.y} r={R + 3} fill="none" stroke="#e53935" strokeWidth={2} />;
      })()}

      {/* 选中标记（黄色同心圆光环） */}
      {selected && (() => {
        const s = screenPos(selected.row, selected.col);
        return <circle cx={s.x} cy={s.y} r={R + 3} fill="none" stroke="#ffd54f" strokeWidth={3} />;
      })()}

      {/* 合法落点（绿色圆点提示） */}
      {legalTargets.map((t, i) => {
        const p = screenPos(t.row, t.col);
        const hasPiece = !!board[t.row][t.col];
        // 点击绿点时传入屏幕坐标（sr/sc），onClickCell 会映射回真实坐标
        const sr = flip ? 9 - t.row : t.row;
        const sc = flip ? 8 - t.col : t.col;
        return (
          <g key={`lt-${i}`} onClick={() => onClickCell(sr, sc)} style={{ cursor: 'pointer' }}>
            {/* 吃子目标用绿色圆环，空格用绿色实心圆点 */}
            {hasPiece ? (
              <circle cx={p.x} cy={p.y} r={R + 2} fill="none" stroke="#4caf50" strokeWidth={3} />
            ) : (
              <circle cx={p.x} cy={p.y} r={7} fill="#4caf50" />
            )}
          </g>
        );
      })}

      {/* 棋子 */}
      {board.map((row, r) =>
        row.map((cell, c) => {
          if (!cell) return null;
          const p = screenPos(r, c);
          const isRed = cell.side === 'red';
          const glyph = PIECE_GLYPH[`${cell.side}_${cell.type}`] || '?';
          const fill = isRed ? '#f7d9b8' : '#f5ead8';
          const stroke = isRed ? '#c0392b' : '#333333';
          const textColor = isRed ? '#c0392b' : '#222222';
          // 点击棋子时传入屏幕坐标（sr/sc），onClickCell 会映射回真实坐标
          const sr = flip ? 9 - r : r;
          const sc = flip ? 8 - c : c;
          return (
            <g key={`${r}-${c}`} onClick={() => onClickCell(sr, sc)} style={{ cursor: 'pointer' }}>
              {/* 阴影 */}
              <circle cx={p.x + 1} cy={p.y + 2} r={R} fill="rgba(0,0,0,0.25)" />
              {/* 棋子主体（正圆） */}
              <circle cx={p.x} cy={p.y} r={R} fill={fill} stroke={stroke} strokeWidth={1.5} />
              {/* 内圈装饰 */}
              <circle cx={p.x} cy={p.y} r={R - 3.5} fill="none" stroke={stroke} strokeWidth={1} opacity={0.7} />
              {/* 文字（精确居中，字号随半径自适应） */}
              <text x={p.x} y={p.y} fontSize={R * 1.15} fill={textColor} textAnchor="middle" dominantBaseline="central" fontFamily="KaiTi, STKaiti, SimSun, serif" fontWeight="bold">{glyph}</text>
            </g>
          );
        })
      )}
    </svg>
  );
}
