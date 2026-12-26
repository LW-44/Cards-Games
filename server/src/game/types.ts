// 游戏类型定义

export type Suit = '♠' | '♥' | '♦' | '♣';

export interface Card {
  suit: Suit;
  rank: string; // '2'..'10','J','Q','K','A'
}

export interface Hand {
  cards: Card[];
  bet: number; // 当前手牌的投注
  doubled: boolean;
  surrendered: boolean;
  isSplit: boolean;
  insuranceBet: number; // 该手牌的保险下注
}

export type PlayerAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender' | 'insurance';

export interface PlayerState {
  userId: string;
  nickname: string;
  avatar: string;
  seatIndex: number;
  hands: Hand[]; // 支持分牌后的多手牌
  activeHandIndex: number; // 当前正在行动的手牌索引
  chips: number;
  connected: boolean; // 是否在线
  isSpectator: boolean;
  totalBet: number; // 本局总下注
  lastAction: string;
  actionDone: boolean; // 当前手牌是否已完成行动
}

export type RoundPhase =
  | 'betting' // 下注阶段
  | 'dealing' // 发牌阶段
  | 'insurance' // 保险询问阶段
  | 'acting' // 玩家行动阶段
  | 'dealer' // 庄家行动阶段
  | 'settlement' // 结算阶段
  | 'idle'; // 空闲

export interface DealerState {
  cards: Card[];
  hasHidden: boolean; // 是否有暗牌
}

export interface RoundResult {
  userId: string;
  nickname: string;
  result: string; // win | lose | push | blackjack | surrender | bust
  payout: number; // 净盈亏（正为赢，负为输）
  bet: number;
  handCards: Card[];
  handValue: number;
  dealerValue: number;
  insurancePayout: number;
}

export interface GameState {
  roomId: string;
  roundNo: number;
  phase: RoundPhase;
  players: PlayerState[];
  dealer: DealerState;
  currentTurn: string | null; // 当前行动用户 id（+手牌索引由 activeHandIndex 决定）
  shoe: Card[]; // 牌堆（服务端权威，不发送给客户端完整内容）
  shoeCount: number; // 剩余牌数（发送给客户端）
  results: RoundResult[] | null;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  startedAt: number;
  turnDeadline: number; // 行动截止时间戳
}

// 发送给客户端的公开状态（隐藏庄家暗牌、隐藏牌堆内部顺序）
export interface PublicGameState {
  roomId: string;
  hostId: string;
  roundNo: number;
  phase: RoundPhase;
  players: PublicPlayerState[];
  dealer: PublicDealerState;
  currentTurn: string | null;
  activeHandIndex: number;
  shoeCount: number;
  results: RoundResult[] | null;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  turnDeadline: number;
  spectators?: { userId: string; nickname: string; avatar: string; chips: number; connected: boolean; isSpectator: boolean }[];
}

export interface PublicPlayerState {
  userId: string;
  nickname: string;
  avatar: string;
  seatIndex: number;
  hands: { cards: Card[]; bet: number; doubled: boolean; surrendered: boolean; isSplit: boolean; insuranceBet: number }[];
  activeHandIndex: number;
  chips: number;
  connected: boolean;
  isSpectator: boolean;
  totalBet: number;
  lastAction: string;
}

export interface PublicDealerState {
  cards: Card[]; // 若 hasHidden 为 true，第二张牌被替换为背面
  hasHidden: boolean;
  value: number; // 明牌点数（暗牌阶段）
}

export type SocketEvent =
  | 'room:state'
  | 'room:list'
  | 'chat:message'
  | 'game:roundStart'
  | 'game:actionResult'
  | 'game:settlement'
  | 'error'
  | 'system:message';
