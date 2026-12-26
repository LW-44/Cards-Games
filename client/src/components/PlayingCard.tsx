import { Card as CardType } from '../types';

interface Props {
  card?: CardType;
  hidden?: boolean;
  small?: boolean;
  anim?: boolean;
}

export default function PlayingCard({ card, hidden, small, anim }: Props) {
  // 无牌、暗牌、或后端下发的占位假牌（rank 为 '?'）都渲染成牌背
  const isFaceDown = hidden || !card || !card.rank || card.rank === '?';

  if (isFaceDown) {
    return (
      <div
        className={`${small ? 'w-10 h-14 md:w-12 md:h-16' : 'w-14 h-20 md:w-16 md:h-24'} ${anim ? 'card-anim' : ''} rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-800 border-2 border-white/50 shadow-lg flex items-center justify-center`}
      >
        <div className="w-full h-full m-1 rounded-md bg-white/15 border border-white/30 flex items-center justify-center">
          <span className="text-2xl text-white/70">🂠</span>
        </div>
      </div>
    );
  }

  const isRed = card.suit === '♥' || card.suit === '♦';
  const color = isRed ? 'text-red-600' : 'text-slate-900';

  return (
    <div
      className={`${small ? 'w-10 h-14 md:w-12 md:h-16' : 'w-14 h-20 md:w-16 md:h-24'} ${anim ? 'card-anim' : ''} relative bg-white rounded-lg border border-slate-300 shadow-lg flex items-center justify-center select-none`}
    >
      {/* 左上角：点数 + 花色 */}
      <span className={`absolute ${small ? 'top-0.5 left-1' : 'top-1 left-1.5'} ${color} font-bold leading-none flex flex-col items-center`}>
        <span className={small ? 'text-xs' : 'text-base'}>{card.rank}</span>
        <span className={small ? 'text-[10px]' : 'text-xs'}>{card.suit}</span>
      </span>
      {/* 中央大花色 */}
      <span className={`${color} ${small ? 'text-lg' : 'text-3xl'} leading-none`}>{card.suit}</span>
      {/* 右下角：倒置点数 + 花色 */}
      <span className={`absolute ${small ? 'bottom-0.5 right-1' : 'bottom-1 right-1.5'} ${color} font-bold leading-none flex flex-col items-center rotate-180`}>
        <span className={small ? 'text-xs' : 'text-base'}>{card.rank}</span>
        <span className={small ? 'text-[10px]' : 'text-xs'}>{card.suit}</span>
      </span>
    </div>
  );
}
