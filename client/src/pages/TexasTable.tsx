import { useState, useMemo } from 'react';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import PlayingCard from '../components/PlayingCard';
import { playFold, playCheckTap, playChipBet, playRaise, playAllIn } from '../lib/sound';

const SUITS = ['♠', '♥', '♦', '♣'];

export default function TexasTable({ game, me }: { game: any; me: any }) {
  const user = useAuth((s) => s.user);
  const { action, startGame } = useGame();
  const [raiseAmount, setRaiseAmount] = useState(0);
  const isMyTurn = game?.currentTurn === user?.id;
  // toCall = 本轮最高下注 - 本轮已投入（与服务端一致，用 betThisRound 而非本局累计 currentBet）
  const toCall = me ? (game.currentBet || 0) - (me.betThisRound || 0) : 0;
  const isHost = game?.hostId === user?.id;

  const myHole = me?.hole || [];

  const handleAction = async (a: string, amount?: number) => {
    if (a === 'fold') playFold();
    else if (a === 'check') playCheckTap();
    else if (a === 'call') playChipBet();
    else if (a === 'raise') playRaise();
    else if (a === 'allin') playAllIn();
    const res = await action(a, amount);
    if (!res.ok) alert(res.error);
  };

  return (
    <div className="flex-1 p-4">
      {/* 公共牌 */}
      <div className="text-center mb-4">
        <div className="text-white/70 text-sm mb-2">公共牌 · 底池 {game?.pot?.toLocaleString()}</div>
        <div className="flex justify-center gap-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <PlayingCard key={i} card={game?.board?.[i]} hidden={!game?.board?.[i]} anim />
          ))}
        </div>
      </div>

      {/* 我的底牌（观战者无底牌，显示观战提示） */}
      <div className="text-center mb-4">
        <div className="text-white/70 text-sm mb-1">{me?.isSpectator ? '观战中' : '我的底牌'}</div>
        <div className="flex justify-center gap-2">
          {me?.isSpectator ? (
            <div className="text-white/50 text-sm">你正在观战，等待下一局加入</div>
          ) : (
            myHole.map((c: any, i: number) => <PlayingCard key={i} card={c} anim />)
          )}
        </div>
        {me && <div className="text-yellow-300 mt-1">筹码 {me.chips?.toLocaleString()}</div>}
      </div>

      {/* 其他玩家 */}
      <div className="flex flex-wrap justify-center gap-3 mb-4">
        {game?.players?.filter((p: any) => p.userId !== user?.id && !p.isSpectator).map((p: any) => (
          <div key={p.userId} className={`rounded-xl p-3 min-w-[120px] ${game.currentTurn === p.userId ? 'bg-yellow-400/20 ring-2 ring-yellow-400' : 'bg-black/30'}`}>
            <div className="text-sm font-semibold">{p.nickname}{p.folded ? '（已弃牌）' : p.allIn ? '（全下）' : ''}</div>
            <div className="text-white/60 text-xs">筹码 {p.chips?.toLocaleString()} · 已下 {p.currentBet}</div>
            <div className="text-xs text-white/40">{p.lastAction}</div>
          </div>
        ))}
        {/* 观战者 */}
        {game?.spectators?.filter((s: any) => s.userId !== user?.id).map((s: any) => (
          <div key={s.userId} className="rounded-xl p-3 min-w-[120px] bg-black/20 border border-dashed border-white/20">
            <div className="text-sm font-semibold text-white/60">{s.nickname}（观战）</div>
            <div className="text-white/40 text-xs">观战中</div>
          </div>
        ))}
      </div>

      {/* 操作区 */}
      <div className="text-center">
        {game?.phase === 'idle' && isHost && (
          <button onClick={startGame} className="px-8 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold">开始游戏</button>
        )}
        {game?.phase === 'idle' && !isHost && <div className="text-white/60">等待房主开始</div>}

        {isMyTurn && game?.phase !== 'idle' && game?.phase !== 'settlement' && (
          <div className="flex flex-wrap justify-center gap-2">
            <button onClick={() => handleAction('fold')} className="px-4 py-2 rounded-lg bg-red-500 font-bold">弃牌</button>
            {toCall <= 0 ? (
              <button onClick={() => handleAction('check')} className="px-4 py-2 rounded-lg bg-green-500 font-bold">过牌</button>
            ) : (
              <button onClick={() => handleAction('call')} className="px-4 py-2 rounded-lg bg-blue-500 font-bold">跟注 {toCall}</button>
            )}
            <div className="flex items-center gap-2">
              <input type="number" value={raiseAmount} onChange={(e) => setRaiseAmount(Number(e.target.value))} className="input w-24 text-center" placeholder="加注到" />
              <button onClick={() => handleAction('raise', raiseAmount)} className="px-4 py-2 rounded-lg bg-purple-500 font-bold">加注</button>
            </div>
            <button onClick={() => handleAction('allin')} className="px-4 py-2 rounded-lg bg-orange-500 font-bold">全下</button>
          </div>
        )}

        {/* 结算 */}
        {game?.phase === 'showdown' && game.results && (
          <div className="bg-black/40 rounded-xl p-4 max-w-lg mx-auto">
            <h3 className="font-bold mb-2 text-center">本局结果</h3>
            {game.handHistory?.map((h: any) => (
              <div key={h.userId} className="flex items-center gap-2 text-sm py-1">
                <span>{h.nickname}:</span>
                <div className="flex gap-1">
                  {h.hole?.map((c: any, i: number) => <PlayingCard key={i} card={c} small />)}
                </div>
                <span className="text-yellow-300">{h.hand?.rankName}</span>
              </div>
            ))}
            {game.results.map((r: any) => (
              <div key={r.userId} className="flex justify-between text-sm py-1">
                <span>{r.nickname}</span>
                <span className={r.payout > 0 ? 'text-yellow-300' : 'text-red-400'}>{r.payout > 0 ? `+${r.payout}` : r.payout}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
