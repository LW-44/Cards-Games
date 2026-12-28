import { useState, useMemo, useEffect } from 'react';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import PlayingCard from '../components/PlayingCard';
import { playCardPlay, playBomb, playDoubled, playClick } from '../lib/sound';

// 斗地主的牌用通用 PlayingCard 渲染（rank 可能是小王/大王）
function DdzCard({ card, selected, onClick }: { card: any; selected?: boolean; onClick?: () => void }) {
  const isRed = card?.suit === '♥' || card?.suit === '♦' || card?.rank === '大王';
  const isJoker = card?.rank === '小王' || card?.rank === '大王';
  return (
    <button
      onClick={onClick}
      className={`relative w-10 h-14 md:w-12 md:h-16 rounded-lg border shadow flex flex-col items-center justify-center transition ${selected ? 'translate-y-[-8px] ring-2 ring-yellow-400' : ''} ${isJoker ? 'bg-gradient-to-br from-yellow-100 to-red-200 border-red-400' : 'bg-white border-slate-300'}`}
    >
      <span className={`font-bold ${isRed ? 'text-red-600' : 'text-slate-900'} ${isJoker ? 'text-xs' : 'text-sm'}`}>{card?.rank}</span>
      {card?.suit && <span className={`${isRed ? 'text-red-600' : 'text-slate-900'} text-xs`}>{card.suit}</span>}
    </button>
  );
}

export default function DoudizhuTable({ game, me }: { game: any; me: any }) {
  const user = useAuth((s) => s.user);
  const { bid, play, startGame } = useGame();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const isMyTurn = game?.currentTurn === user?.id;
  const isHost = game?.hostId === user?.id;
  const myCards = me?.cards || [];
  const isLandlord = me?.isLandlord;

  // 手牌变化时清空选中状态，避免 idx 错位导致选中错误或报错
  useEffect(() => {
    setSelected(new Set());
  }, [myCards.length]);

  const toggleCard = (idx: number) => {
    const next = new Set(selected);
    const key = `${idx}-${myCards[idx]?.rank}`;
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  };

  const selectedCards = useMemo(() => {
    return myCards.filter((_: any, i: number) => selected.has(`${i}-${myCards[i]?.rank}`));
  }, [myCards, selected]);

  const handleBid = async (score: number) => {
    playClick();
    const res = await bid(score);
    if (!res.ok) alert(res.error);
    else if (score > 0) playDoubled();
  };

  const handlePlay = async () => {
    if (selectedCards.length === 0) {
      alert('请先选中要出的牌');
      return;
    }
    const res = await play(selectedCards.map((c: any) => ({ suit: c.suit, rank: c.rank })));
    if (!res.ok) alert(res.error);
    else {
      setSelected(new Set());
      if ((res as any).isBomb) playBomb();
      else playCardPlay();
    }
  };

  const handlePass = async () => {
    playClick();
    const res = await play([]);
    if (!res.ok) alert(res.error);
    else setSelected(new Set());
  };

  return (
    <div className="flex-1 p-4 flex flex-col">
      {/* 其他玩家 */}
      <div className="flex justify-center gap-4 mb-3">
        {game?.players?.filter((p: any) => p.userId !== user?.id && !p.isSpectator).map((p: any) => (
          <div key={p.userId} className={`rounded-xl p-3 min-w-[110px] text-center ${game.currentTurn === p.userId ? 'bg-yellow-400/20 ring-2 ring-yellow-400' : 'bg-black/30'}`}>
            <div className="text-sm font-semibold">{p.nickname}{p.isLandlord ? ' 👑' : ''}</div>
            <div className="text-white/60 text-xs">剩 {p.cardCount} 张</div>
            <div className="text-white/60 text-xs">筹码 {p.chips}</div>
          </div>
        ))}
      </div>

      {/* 上家出的牌 */}
      <div className="text-center mb-3">
        {game?.lastPlay && (
          <div>
            <div className="text-white/60 text-xs mb-1">{game.players?.find((p: any) => p.userId === game.lastPlay.userId)?.nickname} 出牌</div>
            <div className="flex justify-center gap-1">
              {game.lastPlay.cards?.map((c: any, i: number) => <DdzCard key={i} card={c} />)}
            </div>
          </div>
        )}
        <div className="text-yellow-300 text-sm mt-1">
          {game?.isFreeMode ? '🎮 娱乐模式（不计筹码）' : `倍数 ×${game?.multiplier}`}
        </div>
      </div>

      {/* 底牌 */}
      {game?.bottomCards?.length > 0 && (
        <div className="text-center mb-3">
          <div className="text-white/60 text-xs mb-1">底牌</div>
          <div className="flex justify-center gap-1">
            {game.bottomCards.map((c: any, i: number) => <DdzCard key={i} card={c} />)}
          </div>
        </div>
      )}

      {/* 我的手牌 */}
      <div className="mt-auto">
        <div className="text-center text-white/70 text-sm mb-1">
          {me?.nickname}{isLandlord ? '（地主）' : '（农民）'} · 我的牌
        </div>
        <div className="flex flex-wrap justify-center gap-1 max-w-3xl mx-auto">
          {myCards.map((c: any, i: number) => {
            const key = `${i}-${c?.rank}`;
            return <DdzCard key={key} card={c} selected={selected.has(key)} onClick={() => toggleCard(i)} />;
          })}
        </div>

        {/* 操作区 */}
        <div className="text-center mt-4">
          {game?.phase === 'idle' && isHost && (
            <button onClick={startGame} className="px-8 py-3 rounded-xl bg-yellow-400 text-green-900 font-bold">开始游戏（需 3 人）</button>
          )}
          {game?.phase === 'idle' && !isHost && <div className="text-white/60">等待房主开始（需 3 人）</div>}

          {game?.phase === 'bidding' && isMyTurn && (
            <div className="flex justify-center gap-2">
              <button onClick={() => handleBid(0)} className="px-4 py-2 rounded-lg bg-white/10 font-bold">不叫</button>
              {[1, 2, 3].map((s) => (
                <button key={s} onClick={() => handleBid(s)} className="px-4 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold" disabled={s <= game.currentBid}>{s} 分</button>
              ))}
            </div>
          )}

          {game?.phase === 'playing' && isMyTurn && (
            <div className="flex justify-center gap-2">
              <button onClick={handlePlay} className="px-6 py-2 rounded-lg bg-green-500 font-bold disabled:opacity-40" disabled={selectedCards.length === 0}>出牌</button>
              <button onClick={handlePass} className="px-6 py-2 rounded-lg bg-white/10 font-bold disabled:opacity-40" disabled={!game.lastPlay}>过</button>
            </div>
          )}

          {/* 结算 */}
          {game?.phase === 'settlement' && game.results && (
            <div className="bg-black/40 rounded-xl p-3 max-w-sm mx-auto">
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
    </div>
  );
}
