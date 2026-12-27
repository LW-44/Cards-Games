export interface Card {
  suit: string;
  rank: string;
}

export interface Hand {
  cards: Card[];
  bet: number;
  doubled: boolean;
  surrendered: boolean;
  isSplit: boolean;
  insuranceBet: number;
}

export interface PublicPlayer {
  userId: string;
  nickname: string;
  avatar: string;
  seatIndex: number;
  hands: Hand[];
  activeHandIndex: number;
  chips: number;
  connected: boolean;
  isSpectator: boolean;
  totalBet: number;
  lastAction: string;
}

export interface PublicDealer {
  cards: Card[];
  hasHidden: boolean;
  value: number;
}

export interface RoundResult {
  userId: string;
  nickname: string;
  result: string;
  payout: number;
  bet: number;
  handCards: Card[];
  handValue: number;
  dealerValue: number;
  insurancePayout: number;
}

export interface GameState {
  roomId: string;
  hostId?: string;
  roundNo: number;
  phase: 'idle' | 'betting' | 'dealing' | 'insurance' | 'acting' | 'dealer' | 'settlement';
  players: PublicPlayer[];
  dealer: PublicDealer;
  currentTurn: string | null;
  activeHandIndex: number;
  shoeCount: number;
  results: RoundResult[] | null;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  turnDeadline: number;
}

export interface User {
  id: string;
  username: string;
  nickname: string;
  avatar: string;
  role: string;
  chips: number;
  diamonds?: number;
  isGuest: boolean;
  totalGames: number;
  totalWins: number;
  totalLosses: number;
  totalPushes: number;
  totalBet: number;
  reliefCount?: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  nickname: string;
  avatar: string;
  content: string;
  type: string;
  createdAt: string;
}

export interface RoomInfo {
  id: string;
  code: string;
  name: string;
  status: string;
  gameType?: string;
  isFreeMode?: boolean;
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  playerCount: number;
  hasPassword: boolean;
  roundNo: number;
}
