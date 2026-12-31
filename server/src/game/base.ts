// 多游戏类型房间统一接口定义
// 所有房间类（21点 / 德州扑克 / 斗地主）都实现此接口，便于 RoomManager 统一管理

import { Server } from 'socket.io';

export type GameType = 'blackjack' | 'texas' | 'doudizhu' | 'xiangqi' | 'embalming';

export interface UserInfo {
  id: string;
  nickname: string;
  avatar: string;
  chips: number;
}

export interface RoomPublicInfo {
  id: string;
  code: string;
  name: string;
  status: string;
  gameType: GameType;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  password: string;
  playerCount: number;
  hasPassword: boolean;
  roundNo: number;
}

// 所有房间类必须实现的方法（RoomManager 依赖的最小接口）
export interface IRoom {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: string;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  password: string;
  gameType: GameType;

  addPlayer(user: UserInfo, socketId: string, asSpectator?: boolean): { ok: boolean; reason?: string };
  removePlayer(userId: string): void;
  reconnect(userId: string, socketId: string): boolean;
  getPlayers(): any[];
  getPublicState(): any;
  broadcastState(): void;
  broadcast(event: string, data: any): void;
  setUserCache(user: UserInfo): void;
  sendChat(userId: string, content: string, type?: string): Promise<void>;
  destroy(): void;
  // 游戏相关（不同游戏实现不同，但都提供统一入口）
  [key: string]: any;
}

export function buildDeck(): { suit: '♠' | '♥' | '♦' | '♣'; rank: string }[] {
  const suits = ['♠', '♥', '♦', '♣'] as const;
  const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const deck: { suit: '♠' | '♥' | '♦' | '♣'; rank: string }[] = [];
  for (const suit of suits) for (const rank of ranks) deck.push({ suit, rank });
  return deck;
}

export function buildDdzDeck(): { suit: string; rank: string }[] {
  const deck: { suit: string; rank: string }[] = buildDeck().map((c) => ({ suit: c.suit, rank: c.rank }));
  deck.push({ suit: '', rank: '小王' });
  deck.push({ suit: '', rank: '大王' });
  return deck;
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
