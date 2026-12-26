import { Card, Suit } from './types.js';
import { config } from '../config/index.js';

const SUITS: Suit[] = ['♠', '♥', '♦', '♣'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

// 牌的点数值（A 先按 11 计，后续在 handValue 中动态调整）
export function cardValue(card: Card): number {
  if (card.rank === 'A') return 11;
  if (['K', 'Q', 'J'].includes(card.rank)) return 10;
  return parseInt(card.rank, 10);
}

// 生成单副牌
export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank });
    }
  }
  return deck;
}

// 生成并洗牌多副牌堆
export function buildShoe(): Card[] {
  const shoe: Card[] = [];
  for (let i = 0; i < config.deckCount; i++) {
    shoe.push(...buildDeck());
  }
  return shuffle(shoe);
}

// Fisher-Yates 洗牌
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 计算一手牌的最佳点数（A 自动取 1 或 11）
export function handValue(cards: Card[]): number {
  let value = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      aces++;
      value += 11;
    } else {
      value += cardValue(c);
    }
  }
  while (value > 21 && aces > 0) {
    value -= 10;
    aces--;
  }
  return value;
}

// 是否爆牌
export function isBust(cards: Card[]): boolean {
  return handValue(cards) > 21;
}

// 是否 Blackjack（两张牌且 21 点）
export function isBlackjack(cards: Card[]): boolean {
  return cards.length === 2 && handValue(cards) === 21;
}

// 是否软牌（含 A 且按 11 计不爆）
export function isSoft(cards: Card[]): boolean {
  let value = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') aces++;
    value += cardValue(c);
  }
  return aces > 0 && value <= 21;
}

// 庄家是否应继续要牌（标准规则：17 点软/硬都停）
export function dealerShouldHit(cards: Card[]): boolean {
  return handValue(cards) < 17;
}
