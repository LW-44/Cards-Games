import { useEffect, useState, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { GameState, PublicPlayer } from '../types';
import PlayingCard from '../components/PlayingCard';
import TexasTable from './TexasTable';
import DoudizhuTable from './DoudizhuTable';
import { handValue, isBlackjack, resultText, resultColor } from '../lib/game';
import { playDeal, playWin, playLose, playBust, playClick, playTurn, playHit, playStand } from '../lib/sound';
import { getSocket } from '../lib/socket';

const QUICK_PHRASES = ['你好', '加油', '好牌', '再来一局', '👍', '😂', '😎', '🤝'];
const CHIP_OPTIONS = [10, 50, 100, 200, 500, 1000];

export default function GamePage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const refresh = useAuth((s) => s.refresh);
  const { game, roomCode, roomName, chat, systemMessages, connected, leaveRoom, startBetting, bet, action, insurance, sendChat, onlineUsers, onlineCount } = useGame();

  const [betAmount, setBetAmount] = useState(100);
  const [chatInput, setChatInput] = useState('');
  const [prevPhase, setPrevPhase] = useState<string>('');
  const [showOnline, setShowOnline] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);

  const me = useMemo(() => {
    // 先查玩家，再查观战者（对局中加入的人）
    const p = game?.players.find((p) => p.userId === user?.id);
    if (p) return p;
    const spec = (game as any)?.spectators?.find((s: any) => s.userId === user?.id);
    return spec;
  }, [game, user]);
  const myHand = me?.hands?.[me.activeHandIndex];
  const isMyTurn = game?.currentTurn === user?.id && game?.phase === 'acting';
  const dealerCards = game?.dealer?.cards || [];
  const gameType = (game as any)?.gameType || 'blackjack';

  // 音效：发牌、轮到我、结算
  useEffect(() => {
    if (!game) return;
    if (game.phase !== prevPhase) {
      if (game.phase === 'acting') playDeal();
      if (game.phase === 'settlement' && game.results) {
        const myResult = game.results.find((r) => r.userId === user?.id);
        if (myResult) {
          if (myResult.payout > 0) playWin();
          else if (myResult.payout < 0) playLose();
          else if (myResult.result === 'bust') playBust();
        }
        // 结算后刷新筹码（结算更新了数据库，但 auth store 的 user.chips 是旧快照）
        refresh();
      }
      setPrevPhase(game.phase);
    }
    if (isMyTurn) playTurn();
  }, [game, prevPhase, isMyTurn, user]);

  // 聊天滚动到底部
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: 'smooth' });
  }, [chat, systemMessages]);

  // 监听筹码变动（管理员充值等），实时刷新顶栏筹码
  useEffect(() => {
    const socket = getSocket();
    const onChipsUpdated = (d: any) => {
      if (d?.userId === user?.id) refresh();
    };
    socket.on('chips:updated', onChipsUpdated);
    return () => { socket.off('chips:updated', onChipsUpdated); };
  }, [user, refresh]);

  const handleLeave = () => {
    leaveRoom();
    navigate('/');
  };

  const handleBet = async (amount: number) => {
    playClick();
    const res = await bet(amount);
    if (!res.ok) alert(res.error);
  };

  const handleAction = async (a: string) => {
    if (a === 'hit') playHit();
    else if (a === 'stand') playStand();
    else playClick();
    const res = await action(a);
    if (!res.ok) alert(res.error);
  };

  const handleInsurance = async (take: boolean) => {
    playClick();
    const res = await insurance(take);
    if (!res.ok) alert(res.error);
  };

  const handleSendChat = () => {
    if (!chatInput.trim()) return;
    sendChat(chatInput.trim());
    setChatInput('');
  };

  // 德州扑克 / 斗地主：分发到对应牌桌（保留本页顶栏和聊天侧栏）
  if (gameType === 'texas') {
    return (
      <div className="felt-bg min-h-screen flex flex-col">
        <GameHeader roomName={roomName} roomCode={roomCode} connected={connected} chips={user?.chips} onLeave={handleLeave} onlineUsers={onlineUsers} onlineCount={onlineCount} currentUserId={user?.id} currentRoomId={roomId} />
        <div className="flex-1 flex flex-col lg:flex-row max-w-7xl w-full mx-auto">
          <TexasTable game={game} me={me} />
          <ChatSidebar chatRef={chatRef} systemMessages={systemMessages} chat={chat} chatInput={chatInput} setChatInput={setChatInput} onSend={handleSendChat} />
        </div>
      </div>
    );
  }
  if (gameType === 'doudizhu') {
    return (
      <div className="felt-bg min-h-screen flex flex-col">
        <GameHeader roomName={roomName} roomCode={roomCode} connected={connected} chips={user?.chips} onLeave={handleLeave} onlineUsers={onlineUsers} onlineCount={onlineCount} currentUserId={user?.id} currentRoomId={roomId} />
        <div className="flex-1 flex flex-col lg:flex-row max-w-7xl w-full mx-auto">
          <DoudizhuTable game={game} me={me} />
          <ChatSidebar chatRef={chatRef} systemMessages={systemMessages} chat={chat} chatInput={chatInput} setChatInput={setChatInput} onSend={handleSendChat} />
        </div>
      </div>
    );
  }

  // 判断当前是否可行动
  const canDouble = myHand && myHand.cards.length === 2 && !myHand.doubled && !myHand.isSplit && me && me.chips >= myHand.bet;
  const canSplit = myHand && myHand.cards.length === 2 && myHand.cards[0].rank === myHand.cards[1].rank && me && me.hands.length < 4 && me.chips >= myHand.bet;
  const canSurrender = myHand && myHand.cards.length === 2;

  // 观战者提示
  const isSpectator = me?.isSpectator;

  const phaseText: Record<string, string> = {
    idle: '等待开始',
    betting: '下注阶段',
    dealing: '发牌中',
    insurance: '保险阶段',
    acting: '行动阶段',
    dealer: '庄家行动',
    settlement: '结算中',
  };

  return (
    <div className="felt-bg min-h-screen flex flex-col">
      {/* 顶栏 */}
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-3 py-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={handleLeave} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 退出</button>
            <span className="font-semibold truncate max-w-[120px] sm:max-w-none">{roomName}</span>
            <span className="text-yellow-300 font-mono font-bold bg-black/30 px-2 py-0.5 rounded">房间码 {roomCode}</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className={`px-2 py-0.5 rounded ${connected ? 'bg-green-500/30 text-green-200' : 'bg-red-500/30 text-red-200'}`}>
              {connected ? '已连接' : '重连中...'}
            </span>
            <button onClick={() => setShowOnline(!showOnline)} className="text-white/60 hover:text-white text-sm">在线 {onlineCount}</button>
            <span className="text-yellow-300 font-semibold">💰 {user?.chips.toLocaleString()}</span>
          </div>
        </div>
      </header>

      {/* 在线玩家列表 */}
      {showOnline && (
        <div className="bg-black/40 backdrop-blur border-b border-white/10">
          <div className="max-w-7xl mx-auto px-3 py-2">
            <div className="text-white/60 text-xs mb-1">在线玩家（{onlineCount}）</div>
            {onlineUsers.length === 0 ? (
              <div className="text-white/40 text-sm">暂无在线玩家</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {onlineUsers.map((u, i) => (
                  <span key={i} className="px-2.5 py-0.5 rounded-full bg-white/10 text-sm">{u.avatar || '🙂'} {u.nickname}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row max-w-7xl w-full mx-auto">
        {/* 牌桌 */}
        <div className="flex-1 p-4">
          {/* 庄家区域 */}
          <div className="flex flex-col items-center mb-6">
            <div className="text-white/70 text-sm mb-1">庄家 {dealerCards.length > 0 && !game?.dealer.hasHidden ? `(${game?.dealer.value})` : ''}</div>
            <div className="flex gap-1">
              {dealerCards.map((c, i) => (
                <PlayingCard key={i} card={c} hidden={game?.dealer.hasHidden && i === 1} anim />
              ))}
            </div>
          </div>

          {/* 状态提示 */}
          <div className="text-center mb-6">
            <div className="text-lg font-bold text-yellow-300">
              {game ? phaseText[game.phase] : '加载中...'}
              {game && game.roundNo > 0 && ` · 第 ${game.roundNo} 局`}
            </div>
            {game && game.shoeCount > 0 && <div className="text-white/50 text-xs mt-1">剩余牌数 {game.shoeCount}</div>}
            {isMyTurn && <div className="text-2xl mt-2 animate-pulse text-yellow-300 font-bold">轮到你行动！</div>}
            {game?.phase === 'betting' && !isSpectator && <div className="text-white/70 mt-1">请下注</div>}
          </div>

          {/* 结算结果 */}
          {game?.phase === 'settlement' && game.results && (
            <div className="bg-black/40 rounded-xl p-4 mb-6 max-w-lg mx-auto">
              <h3 className="text-center font-bold mb-3">本局结果</h3>
              {game.results.map((r, i) => (
                <div key={i} className="flex items-center justify-between py-1 text-sm">
                  <span>{r.nickname}</span>
                  <span className={resultColor(r.result)}>
                    {resultText(r.result)} {r.payout > 0 ? `+${r.payout}` : r.payout < 0 ? r.payout : '±0'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* 玩家区域 */}
          <div className="flex flex-wrap justify-center gap-4">
            {game?.players.filter((p) => !p.isSpectator).map((p) => (
              <PlayerSeat
                key={p.userId}
                player={p}
                isMe={p.userId === user?.id}
                isCurrent={game.currentTurn === p.userId}
                dealerHidden={game.dealer.hasHidden}
              />
            ))}
          </div>

          {/* 操作面板 */}
          <div className="mt-6 flex flex-col items-center gap-3">
            {game?.phase === 'idle' && !isSpectator && (
              <button onClick={async () => { const r = await startBetting(); if (!r.ok) alert(r.error || '开始失败'); }} className="px-8 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
                开始游戏
              </button>
            )}

            {game?.phase === 'idle' && isSpectator && (
              <div className="text-white/60">观战中，等待下一局加入</div>
            )}

            {/* 下注 */}
            {game?.phase === 'betting' && !isSpectator && !myHand && (
              <div className="flex flex-col items-center gap-3">
                <div className="flex flex-wrap justify-center gap-2">
                  {CHIP_OPTIONS.filter((c) => c <= (me?.chips ?? 0)).map((c) => (
                    <button key={c} onClick={() => setBetAmount(c)} className={`px-4 py-2 rounded-full font-bold transition ${betAmount === c ? 'bg-yellow-400 text-green-900' : 'bg-white/10 hover:bg-white/20'}`}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <input type="number" value={betAmount} onChange={(e) => setBetAmount(Number(e.target.value))} className="input w-32 text-center" min={game.minBet} max={game.maxBet} />
                  <button onClick={() => handleBet(betAmount)} className="px-6 py-3 rounded-xl bg-red-500 hover:bg-red-400 font-bold transition">
                    下注 {betAmount}
                  </button>
                </div>
              </div>
            )}

            {/* 已下注等待 */}
            {game?.phase === 'betting' && !isSpectator && myHand && (
              <div className="text-yellow-300 font-semibold">已下注 {myHand.bet}，等待其他玩家...</div>
            )}

            {/* 保险 */}
            {game?.phase === 'insurance' && isMyTurn && myHand && myHand.insuranceBet === 0 && !isBlackjack(myHand.cards) && (
              <div className="flex gap-3">
                <button onClick={() => handleInsurance(true)} className="px-6 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold">买保险（{Math.floor(myHand.bet / 2)}）</button>
                <button onClick={() => handleInsurance(false)} className="px-6 py-3 rounded-xl bg-white/10 font-bold">不买</button>
              </div>
            )}

            {/* 行动按钮 */}
            {isMyTurn && myHand && (
              <div className="flex flex-wrap justify-center gap-2">
                <button onClick={() => handleAction('hit')} className="px-5 py-3 rounded-xl bg-green-500 hover:bg-green-400 font-bold transition">要牌</button>
                <button onClick={() => handleAction('stand')} className="px-5 py-3 rounded-xl bg-blue-500 hover:bg-blue-400 font-bold transition">停牌</button>
                {canDouble && <button onClick={() => handleAction('double')} className="px-5 py-3 rounded-xl bg-purple-500 hover:bg-purple-400 font-bold transition">加倍</button>}
                {canSplit && <button onClick={() => handleAction('split')} className="px-5 py-3 rounded-xl bg-orange-500 hover:bg-orange-400 font-bold transition">分牌</button>}
                {canSurrender && <button onClick={() => handleAction('surrender')} className="px-5 py-3 rounded-xl bg-red-500 hover:bg-red-400 font-bold transition">投降</button>}
              </div>
            )}
          </div>
        </div>

        {/* 聊天侧栏 */}
        <div className="w-full lg:w-72 border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col bg-black/20 lg:h-[calc(100vh-56px)]">
          <div className="p-3 border-b border-white/10 font-semibold text-sm">聊天</div>
          <div ref={chatRef} className="flex-1 overflow-y-auto p-3 space-y-2 min-h-[150px] max-h-[300px] lg:max-h-none">
            {systemMessages.map((m, i) => (
              <div key={i} className="text-center text-xs text-white/40 py-1">{m.content}</div>
            ))}
            {chat.map((m) => (
              <div key={m.id} className="text-sm">
                <span className="text-yellow-300">{m.nickname}: </span>
                <span className="text-white/90">{m.content}</span>
              </div>
            ))}
          </div>
          <div className="p-2 border-t border-white/10">
            <div className="flex flex-wrap gap-1 mb-2">
              {QUICK_PHRASES.map((p) => (
                <button key={p} onClick={() => sendChat(p)} className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-xs">{p}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendChat()}
                placeholder="说点什么..."
                className="flex-1 px-3 py-2 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none text-sm"
              />
              <button onClick={handleSendChat} className="px-3 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold text-sm">发送</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayerSeat({ player, isMe, isCurrent, dealerHidden }: { player: PublicPlayer; isMe: boolean; isCurrent: boolean; dealerHidden: boolean }) {
  return (
    <div className={`relative rounded-xl p-3 min-w-[140px] ${isCurrent ? 'bg-yellow-400/20 ring-2 ring-yellow-400' : 'bg-black/30'}`}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1">
          <span>{player.avatar || '🙂'}</span>
          <span className="font-semibold text-sm truncate max-w-[80px]">{player.nickname}{isMe ? '（我）' : ''}</span>
        </div>
        {!player.connected && <span className="text-red-400 text-xs">离线</span>}
      </div>
      <div className="text-yellow-300 text-sm mb-1">筹码 {player.chips.toLocaleString()}</div>

      {/* 多手牌（分牌） */}
      {player.hands.length > 0 && player.hands[0].bet > 0 && (
        <div className="space-y-2">
          {player.hands.map((hand, hi) => (
            <div key={hi} className={`${hi === player.activeHandIndex && player.hands.length > 1 ? 'ring-1 ring-yellow-400 rounded' : ''}`}>
              <div className="flex gap-0.5 mb-1">
                {hand.cards.map((c, ci) => <PlayingCard key={ci} card={c} small anim />)}
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-white/80">{handValue(hand.cards)} 点</span>
                <span className="text-white/60">注 {hand.bet}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// 通用顶栏（21点/德州/斗地主共用）
function GameHeader({ roomName, roomCode, connected, chips, onLeave, onlineUsers, onlineCount, currentUserId, currentRoomId }: { roomName: string | null; roomCode: string | null; connected: boolean; chips?: number; onLeave: () => void; onlineUsers?: any[]; onlineCount?: number; currentUserId?: string; currentRoomId?: string | null }) {
  const [showOnline, setShowOnline] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const socket = getSocket();

  const sendInvite = (targetId: string) => {
    socket.emit('invite:send', { inviteeId: targetId }, (res: any) => {
      if (res?.ok) setInviteMsg('✅ 邀请已发送');
      else setInviteMsg(res?.error || '邀请失败');
      setTimeout(() => setInviteMsg(''), 3000);
    });
  };

  return (
    <>
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-3 py-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={onLeave} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 退出</button>
            <span className="font-semibold truncate max-w-[120px] sm:max-w-none">{roomName}</span>
            <span className="text-yellow-300 font-mono font-bold bg-black/30 px-2 py-0.5 rounded">房间码 {roomCode}</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className={`px-2 py-0.5 rounded ${connected ? 'bg-green-500/30 text-green-200' : 'bg-red-500/30 text-red-200'}`}>
              {connected ? '已连接' : '重连中...'}
            </span>
            {onlineCount !== undefined && (
              <button onClick={() => setShowOnline(!showOnline)} className="text-white/60 hover:text-white text-sm">在线 {onlineCount}</button>
            )}
            {chips !== undefined && <span className="text-yellow-300 font-semibold">💰 {chips.toLocaleString()}</span>}
          </div>
        </div>
      </header>
      {showOnline && (
        <div className="bg-black/40 backdrop-blur border-b border-white/10">
          <div className="max-w-7xl mx-auto px-3 py-2">
            <div className="text-white/60 text-xs mb-1">在线玩家（{onlineCount}）</div>
            {inviteMsg && <div className="text-yellow-300 text-xs mb-1">{inviteMsg}</div>}
            {onlineUsers && onlineUsers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {onlineUsers.map((u, i) => {
                  const isSelf = u.userId === currentUserId;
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
    </>
  );
}

// 通用聊天侧栏
function ChatSidebar({ chatRef, systemMessages, chat, chatInput, setChatInput, onSend, sendChat }: any) {
  return (
    <div className="w-full lg:w-72 border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col bg-black/20 lg:h-[calc(100vh-56px)]">
      <div className="p-3 border-b border-white/10 font-semibold text-sm">聊天</div>
      <div ref={chatRef} className="flex-1 overflow-y-auto p-3 space-y-2 min-h-[150px] max-h-[300px] lg:max-h-none">
        {systemMessages.map((m: any, i: number) => (
          <div key={i} className="text-center text-xs text-white/40 py-1">{m.content}</div>
        ))}
        {chat.map((m: any) => (
          <div key={m.id} className="text-sm">
            <span className="text-yellow-300">{m.nickname}: </span>
            <span className="text-white/90">{m.content}</span>
          </div>
        ))}
      </div>
      <div className="p-2 border-t border-white/10">
        <div className="flex gap-2">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSend()}
            placeholder="说点什么..."
            className="flex-1 px-3 py-2 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none text-sm"
          />
          <button onClick={onSend} className="px-3 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold text-sm">发送</button>
        </div>
      </div>
    </div>
  );
}
