// 德州扑克核心引擎：牌型判定 + 比牌
// 独立于 21 点，纯函数，服务端权威调用

export interface PokeCard {
  suit: '♠' | '♥' | '♦' | '♣';
  rank: string; // '2'..'10','J','Q','K','A'
}

export const RANK_ORDER: Record<string, number> = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14,
};

// 牌型等级（越大越强）
export enum HandRank {
  HighCard = 0,
  OnePair = 1,
  TwoPair = 2,
  ThreeOfAKind = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  FourOfAKind = 7,
  StraightFlush = 8,
  RoyalFlush = 9,
}

export interface EvaluatedHand {
  rank: HandRank;
  rankName: string;
  // 用于同牌型比较的决胜序列（从主到次），数值越大越强
  tiebreak: number[];
}

const RANK_NAMES: Record<HandRank, string> = {
  [HandRank.HighCard]: '高牌',
  [HandRank.OnePair]: '一对',
  [HandRank.TwoPair]: '两对',
  [HandRank.ThreeOfAKind]: '三条',
  [HandRank.Straight]: '顺子',
  [HandRank.Flush]: '同花',
  [HandRank.FullHouse]: '葫芦',
  [HandRank.FourOfAKind]: '四条',
  [HandRank.StraightFlush]: '同花顺',
  [HandRank.RoyalFlush]: '皇家同花顺',
};

function cardValue(rank: string): number {
  return RANK_ORDER[rank] ?? 0;
}

// 从 7 张牌（2 底牌 + 5 公共牌）中选出最佳 5 张并评估
export function evaluateBestHand(cards: PokeCard[]): EvaluatedHand {
  if (cards.length < 5) {
    return evaluateHand(cards);
  }
  // 枚举所有 5 张组合，取最大
  const combos = combinations(cards, 5);
  let best: EvaluatedHand = evaluateHand(combos[0]);
  for (let i = 1; i < combos.length; i++) {
    const ev = evaluateHand(combos[i]);
    if (compareEvaluated(ev, best) > 0) best = ev;
  }
  return best;
}

function evaluateHand(cards: PokeCard[]): EvaluatedHand {
  const values = cards.map((c) => cardValue(c.rank)).sort((a, b) => b - a);
  const suits = cards.map((c) => c.suit);
  const isFlush = suits.every((s) => s === suits[0]);

  // 顺子判定（含 A-2-3-4-5 小顺）
  const straightHigh = getStraightHigh(values);
  const isStraight = straightHigh > 0;

  // 点数计数
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const countEntries = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  // 皇家同花顺 / 同花顺
  if (isFlush && isStraight) {
    if (straightHigh === 14) {
      return { rank: HandRank.RoyalFlush, rankName: RANK_NAMES[HandRank.RoyalFlush], tiebreak: [14] };
    }
    return { rank: HandRank.StraightFlush, rankName: RANK_NAMES[HandRank.StraightFlush], tiebreak: [straightHigh] };
  }

  // 四条
  if (countEntries[0][1] === 4) {
    const quad = countEntries[0][0];
    const kicker = countEntries[1][0];
    return { rank: HandRank.FourOfAKind, rankName: RANK_NAMES[HandRank.FourOfAKind], tiebreak: [quad, kicker] };
  }

  // 葫芦
  if (countEntries[0][1] === 3 && countEntries[1] && countEntries[1][1] >= 2) {
    const trips = countEntries[0][0];
    const pair = countEntries[1][0];
    return { rank: HandRank.FullHouse, rankName: RANK_NAMES[HandRank.FullHouse], tiebreak: [trips, pair] };
  }

  // 同花
  if (isFlush) {
    return { rank: HandRank.Flush, rankName: RANK_NAMES[HandRank.Flush], tiebreak: values };
  }

  // 顺子
  if (isStraight) {
    return { rank: HandRank.Straight, rankName: RANK_NAMES[HandRank.Straight], tiebreak: [straightHigh] };
  }

  // 三条
  if (countEntries[0][1] === 3) {
    const trips = countEntries[0][0];
    const kickers = countEntries.filter((e) => e[1] === 1).map((e) => e[0]).sort((a, b) => b - a);
    return { rank: HandRank.ThreeOfAKind, rankName: RANK_NAMES[HandRank.ThreeOfAKind], tiebreak: [trips, ...kickers] };
  }

  // 两对
  if (countEntries[0][1] === 2 && countEntries[1] && countEntries[1][1] === 2) {
    const highPair = Math.max(countEntries[0][0], countEntries[1][0]);
    const lowPair = Math.min(countEntries[0][0], countEntries[1][0]);
    const kicker = countEntries.find((e) => e[1] === 1)?.[0] ?? 0;
    return { rank: HandRank.TwoPair, rankName: RANK_NAMES[HandRank.TwoPair], tiebreak: [highPair, lowPair, kicker] };
  }

  // 一对
  if (countEntries[0][1] === 2) {
    const pair = countEntries[0][0];
    const kickers = countEntries.filter((e) => e[1] === 1).map((e) => e[0]).sort((a, b) => b - a);
    return { rank: HandRank.OnePair, rankName: RANK_NAMES[HandRank.OnePair], tiebreak: [pair, ...kickers] };
  }

  // 高牌
  return { rank: HandRank.HighCard, rankName: RANK_NAMES[HandRank.HighCard], tiebreak: values };
}

// 返回顺子的最大点数；非顺子返回 0。支持 A 作低（A-2-3-4-5 → 高牌为 5）
function getStraightHigh(values: number[]): number {
  const uniq = [...new Set(values)].sort((a, b) => b - a);
  // 常规顺子
  for (let i = 0; i <= uniq.length - 5; i++) {
    if (uniq[i] - uniq[i + 4] === 4) return uniq[i];
  }
  // A-2-3-4-5（A=14 特殊处理，高牌为 5）
  if (uniq.includes(14) && uniq.includes(2) && uniq.includes(3) && uniq.includes(4) && uniq.includes(5)) {
    return 5;
  }
  return 0;
}

// 比较两手牌，返回 >0 表示 a 胜，<0 表示 b 胜，0 平局
export function compareEvaluated(a: EvaluatedHand, b: EvaluatedHand): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < Math.min(a.tiebreak.length, b.tiebreak.length); i++) {
    if (a.tiebreak[i] !== b.tiebreak[i]) return a.tiebreak[i] - b.tiebreak[i];
  }
  return 0;
}

// 生成 n 张牌的全部组合
function combinations<T>(arr: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (arr.length < k) return [];
  const result: T[][] = [];
  for (let i = 0; i <= arr.length - k; i++) {
    const head = arr[i];
    const rest = combinations(arr.slice(i + 1), k - 1);
    for (const r of rest) result.push([head, ...r]);
  }
  return result;
}
