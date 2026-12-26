import { Card } from '../types';

// 计算手牌点数（客户端显示用）
export function handValue(cards: Card[]): number {
  let value = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      aces++;
      value += 11;
    } else if (['K', 'Q', 'J'].includes(c.rank)) {
      value += 10;
    } else {
      value += parseInt(c.rank, 10);
    }
  }
  while (value > 21 && aces > 0) {
    value -= 10;
    aces--;
  }
  return value;
}

export function isBlackjack(cards: Card[]): boolean {
  return cards.length === 2 && handValue(cards) === 21;
}

export function resultText(result: string): string {
  const map: Record<string, string> = {
    win: '胜',
    lose: '负',
    push: '平局',
    blackjack: 'Blackjack!',
    surrender: '投降',
    bust: '爆牌',
  };
  return map[result] || result;
}

export function resultColor(result: string): string {
  if (result === 'win' || result === 'blackjack') return 'text-yellow-300';
  if (result === 'lose' || result === 'bust') return 'text-red-400';
  return 'text-slate-300';
}
