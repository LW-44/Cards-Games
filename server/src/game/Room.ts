import {
  GameState,
  PlayerState,
  PublicGameState,
  PublicPlayerState,
  PublicDealerState,
  Card,
  Hand,
  RoundResult,
  RoundPhase,
  PlayerAction,
} from './types.js';
import { buildShoe, handValue, isBust, isBlackjack, isSoft, dealerShouldHit, cardValue } from './cards.js';
import { config } from '../config/index.js';
import { Server } from 'socket.io';
import { newId, get, all, run } from '../db/db.js';

interface UserInfo {
  id: string;
  nickname: string;
  avatar: string;
  chips: number;
}

interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  nickname: string;
  avatar: string;
  content: string;
  type: string;
  createdAt: string;
}

export class Room {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished' = 'waiting';
  gameType: string = 'blackjack';
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  password: string;

  game: GameState | null = null;
  private socketIds: Map<string, string> = new Map(); // userId -> socketId
  private spectators: Set<string> = new Set(); // userId
  private turnTimer: NodeJS.Timeout | null = null;
  private betTimer: NodeJS.Timeout | null = null;
  // 断线宽限期：30 秒内重连取消托管，超时才自动托管
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private static readonly DISCONNECT_GRACE_MS = 30000;

  constructor(opts: {
    id: string;
    code: string;
    name: string;
    hostId: string;
    minBet: number;
    maxBet: number;
    maxPlayers: number;
    isPrivate: boolean;
    password: string;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name;
    this.hostId = opts.hostId;
    this.minBet = opts.minBet;
    this.maxBet = opts.maxBet;
    this.maxPlayers = opts.maxPlayers;
    this.isPrivate = opts.isPrivate;
    this.password = opts.password;
  }

  get io(): Server {
    return (globalThis as any).__io as Server;
  }

  // 房间内所有人（含观战）socket
  private get socketIdsAll(): Set<string> {
    const s = new Set<string>();
    for (const sid of this.socketIds.values()) s.add(sid);
    return s;
  }

  addPlayer(user: UserInfo, socketId: string, asSpectator = false): { ok: boolean; reason?: string } {
    // 已在房间则更新 socket
    const existing = this.game?.players.find((p) => p.userId === user.id);
    if (existing) {
      this.socketIds.set(user.id, socketId);
      this.spectators.delete(user.id);
      existing.connected = true;
      return { ok: true };
    }
    if (this.spectators.has(user.id)) {
      this.spectators.delete(user.id);
    }
    if (!asSpectator) {
      if (this.game && this.game.players.filter((p) => !p.isSpectator).length >= this.maxPlayers) {
        return { ok: false, reason: '房间已满' };
      }
      // 用 phase 判断是否在对局中（status 会一直保持 playing，不可靠）
      const inRound = this.game && this.game.phase !== 'idle';
      if (inRound) {
        // 对局中加入：作为观战者，下一局自动转玩家
        this.spectators.add(user.id);
        this.socketIds.set(user.id, socketId);
        return { ok: true };
      }
    }
    this.socketIds.set(user.id, socketId);
    if (!asSpectator) {
      this.ensurePlayer(user, socketId);
    } else {
      this.spectators.add(user.id);
    }
    return { ok: true };
  }

  private ensurePlayer(user: UserInfo, socketId: string) {
    if (!this.game) this.resetGame();
    const existing = this.game!.players.find((p) => p.userId === user.id);
    if (existing) return;
    const seatIndex = this.nextSeat();
    const player: PlayerState = {
      userId: user.id,
      nickname: user.nickname,
      avatar: user.avatar,
      seatIndex,
      hands: [],
      activeHandIndex: 0,
      chips: user.chips,
      connected: true,
      isSpectator: false,
      totalBet: 0,
      lastAction: '',
      actionDone: true,
    };
    this.game!.players.push(player);
  }

  private nextSeat(): number {
    const seats = new Set(this.game!.players.map((p) => p.seatIndex));
    for (let i = 0; i < this.maxPlayers; i++) if (!seats.has(i)) return i;
    return this.game!.players.length;
  }

  removePlayer(userId: string) {
    this.socketIds.delete(userId);
    this.spectators.delete(userId);
    const player = this.game?.players.find((p) => p.userId === userId);
    if (player) {
      player.connected = false;
      // 若游戏未开始，直接移除；游戏中则保留（断线重连）
      if (this.game && this.game.phase === 'idle') {
        this.game.players = this.game.players.filter((p) => p.userId !== userId);
      } else if (this.game && this.game.phase !== 'settlement') {
        // 对局中断线：启动 30 秒宽限期，超时才自动托管
        this.scheduleDisconnectAutoPlay(userId);
      }
    }
  }

  // 断线宽限期：30 秒内重连取消，超时自动托管（按基本策略）
  private scheduleDisconnectAutoPlay(userId: string) {
    const existing = this.disconnectTimers.get(userId);
    if (existing) clearTimeout(existing);
    this.broadcast('system:message', { type: 'warning', content: '有玩家断线，30 秒内可重连…' });
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(userId);
      const p = this.game?.players.find((x) => x.userId === userId);
      // 仍断线且轮到该玩家行动 → 托管
      if (p && p.connected === false && this.game && this.game.phase === 'acting' && this.game.currentTurn === userId) {
        this.autoPlayDisconnected(p);
        this.nextTurn();
      } else if (p && p.connected === false && this.game && this.game.phase === 'acting') {
        // 宽限结束但未轮到：标记，等 nextTurn 遇到时托管（nextTurn 会跳过宽限检查）
        this.broadcastState();
      }
    }, Room.DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(userId, timer);
  }

  reconnect(userId: string, socketId: string): boolean {
    const player = this.game?.players.find((p) => p.userId === userId);
    const isSpectator = this.spectators.has(userId);
    if (player || isSpectator) {
      this.socketIds.set(userId, socketId);
      if (player) player.connected = true;
      this.spectators.delete(userId);
      // 取消断线宽限定时器（重连成功）
      const dt = this.disconnectTimers.get(userId);
      if (dt) { clearTimeout(dt); this.disconnectTimers.delete(userId); }
      return true;
    }
    return false;
  }

  getPlayers(): PublicPlayerState[] {
    if (!this.game) return [];
    return this.game.players.map((p) => this.toPublicPlayer(p));
  }

  private toPublicPlayer(p: PlayerState): PublicPlayerState {
    return {
      userId: p.userId,
      nickname: p.nickname,
      avatar: p.avatar,
      seatIndex: p.seatIndex,
      hands: p.hands.map((h) => ({
        cards: h.cards,
        bet: h.bet,
        doubled: h.doubled,
        surrendered: h.surrendered,
        isSplit: h.isSplit,
        insuranceBet: h.insuranceBet,
      })),
      activeHandIndex: p.activeHandIndex,
      chips: p.chips,
      connected: p.connected,
      isSpectator: p.isSpectator,
      totalBet: p.totalBet,
      lastAction: p.lastAction,
    };
  }

  private toPublicDealer(): PublicDealerState {
    if (!this.game) return { cards: [], hasHidden: false, value: 0 };
    const dealer = this.game.dealer;
    if (dealer.hasHidden && dealer.cards.length >= 2) {
      // 隐藏第二张牌
      const visible = [dealer.cards[0]];
      return {
        cards: [dealer.cards[0], { suit: '♠', rank: '?' } as Card],
        hasHidden: true,
        value: handValue(visible),
      };
    }
    return { cards: dealer.cards, hasHidden: false, value: handValue(dealer.cards) };
  }

  getPublicState(): PublicGameState {
    if (!this.game) {
      return {
        roomId: this.id,
        hostId: this.hostId,
        roundNo: 0,
        phase: 'idle',
        players: [],
        dealer: { cards: [], hasHidden: false, value: 0 },
        currentTurn: null,
        activeHandIndex: -1,
        shoeCount: 0,
        results: null,
        minBet: this.minBet,
        maxBet: this.maxBet,
        maxPlayers: this.maxPlayers,
        turnDeadline: 0,
      };
    }
    return {
      roomId: this.id,
      hostId: this.hostId,
      roundNo: this.game.roundNo,
      phase: this.game.phase,
      players: this.game.players.map((p) => this.toPublicPlayer(p)),
      dealer: this.toPublicDealer(),
      currentTurn: this.game.currentTurn,
      activeHandIndex: this.game.currentTurn ? this.getPlayer(this.game.currentTurn)?.activeHandIndex ?? -1 : -1,
      shoeCount: this.game.shoe.length,
      results: this.game.results,
      minBet: this.minBet,
      maxBet: this.maxBet,
      maxPlayers: this.maxPlayers,
      turnDeadline: this.game.turnDeadline,
      // 观战者：单独下发，让前端能看到"自己正在观战"
      spectators: [...this.spectators].map((sid) => {
        const u = this.userCache.get(sid);
        return { userId: sid, nickname: u?.nickname || '观战者', avatar: u?.avatar || '', chips: u?.chips || 0, connected: true, isSpectator: true };
      }),
    };
  }

  private getPlayer(userId: string): PlayerState | undefined {
    return this.game?.players.find((p) => p.userId === userId);
  }

  resetGame() {
    this.game = {
      roomId: this.id,
      roundNo: 0,
      phase: 'idle',
      players: [],
      dealer: { cards: [], hasHidden: false },
      currentTurn: null,
      shoe: [],
      shoeCount: 0,
      results: null,
      minBet: this.minBet,
      maxBet: this.maxBet,
      maxPlayers: this.maxPlayers,
      startedAt: 0,
      turnDeadline: 0,
    };
    this.status = 'waiting';
  }

  // 广播房间状态
  broadcastState() {
    this.io.to(this.id).emit('room:state', this.getPublicState());
  }

  broadcast(event: string, data: any) {
    this.io.to(this.id).emit(event, data);
  }

  private emitToUser(userId: string, event: string, data: any) {
    const sid = this.socketIds.get(userId);
    if (sid) this.io.to(sid).emit(event, data);
  }

  // ===== 下注阶段 =====
  startBetting() {
    if (!this.game) this.resetGame();
    const activePlayers = this.game!.players.filter((p) => !p.isSpectator);
    if (activePlayers.length === 0) {
      this.game!.phase = 'idle';
      return;
    }
    this.status = 'playing';
    this.game!.roundNo++;
    this.game!.phase = 'betting';
    this.game!.results = null;
    this.game!.dealer = { cards: [], hasHidden: false };
    this.game!.currentTurn = null;
    // 清理上一局残留的保险定时器
    if (this.insuranceTimer) clearTimeout(this.insuranceTimer);
    this.insuranceDecided.clear();

    // 检查是否需要重新洗牌
    if (this.game!.shoe.length < config.deckCount * 52 * config.penetration) {
      this.game!.shoe = buildShoe();
    }

    // 重置玩家手牌
    for (const p of this.game!.players) {
      p.hands = [];
      p.activeHandIndex = 0;
      p.totalBet = 0;
      p.lastAction = '';
      p.actionDone = false;
      if (p.connected === false) {
        // 断线玩家不参与本局（保留座位，但不发牌）
        p.actionDone = true;
      }
    }

    // 重新加入观战者（上一局观战的变为玩家）
    this.promoteSpectators();

    // 下注超时定时器
    if (this.betTimer) clearTimeout(this.betTimer);
    this.betTimer = setTimeout(() => {
      this.autoBet();
    }, config.betTimeoutMs);

    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `第 ${this.game!.roundNo} 局开始，请下注` });
  }

  private promoteSpectators() {
    // 把观战者转为玩家（如果他们还在线且座位未满）
    const specs = [...this.spectators];
    for (const sid of specs) {
      if (this.game!.players.filter((p) => !p.isSpectator).length >= this.maxPlayers) break;
      const user = this.userCache.get(sid);
      if (user) {
        this.spectators.delete(sid);
        this.ensurePlayer(user, this.socketIds.get(sid) || '');
      }
    }
  }

  private userCache = new Map<string, UserInfo>();
  setUserCache(user: UserInfo) {
    this.userCache.set(user.id, user);
  }

  async placeBet(userId: string, amount: number, handIndex = 0): Promise<{ ok: boolean; reason?: string }> {
    if (!this.game || this.game.phase !== 'betting') return { ok: false, reason: '当前不在下注阶段' };
    const player = this.getPlayer(userId);
    if (!player) return { ok: false, reason: '玩家不存在' };
    if (player.isSpectator) return { ok: false, reason: '观战者不能下注' };
    if (amount < this.minBet) return { ok: false, reason: `最低下注 ${this.minBet}` };
    if (amount > this.maxBet) return { ok: false, reason: `最高下注 ${this.maxBet}` };
    if (amount > player.chips) return { ok: false, reason: '筹码不足' };

    // 创建手牌（尚未发牌，先记录下注）
    player.hands = [{ cards: [], bet: amount, doubled: false, surrendered: false, isSplit: false, insuranceBet: 0 }];
    player.totalBet = amount;
    player.actionDone = true; // 下注完成后等待发牌
    // 从筹码扣除（服务端权威）
    player.chips -= amount;
    await this.updateUserChips(userId, player.chips);

    this.broadcastState();
    await this.logAudit(userId, 'bet', 'room', this.id, `下注 ${amount}`);

    // 检查是否所有玩家都已下注
    this.checkAllBets();
    return { ok: true };
  }

  private async updateUserChips(userId: string, chips: number) {
    await run('UPDATE users SET chips = ? WHERE id = ?', [chips, userId]);
    const u = this.userCache.get(userId);
    if (u) u.chips = chips;
  }

  private checkAllBets() {
    const bettingPlayers = this.game!.players.filter((p) => !p.isSpectator && p.connected);
    const allBet = bettingPlayers.every((p) => p.hands.length > 0 && p.hands[0].bet > 0);
    if (allBet && bettingPlayers.length > 0) {
      if (this.betTimer) clearTimeout(this.betTimer);
      this.startDealing();
    }
  }

  private autoBet() {
    // 超时未下注的玩家自动按最小注下注（筹码不足则跳过/观战）
    for (const p of this.game!.players) {
      if (p.isSpectator || p.connected === false) continue;
      if (p.hands.length === 0 || p.hands[0].bet === 0) {
        if (p.chips >= this.minBet) {
          p.hands = [{ cards: [], bet: this.minBet, doubled: false, surrendered: false, isSplit: false, insuranceBet: 0 }];
          p.totalBet = this.minBet;
          p.chips -= this.minBet;
          this.updateUserChips(p.userId, p.chips);
          p.actionDone = true;
        } else {
          p.actionDone = true; // 筹码不足，本局跳过
        }
      }
    }
    this.broadcastState();
    this.startDealing();
  }

  // ===== 发牌阶段 =====
  private startDealing() {
    const bettingPlayers = this.game!.players.filter((p) => !p.isSpectator && p.hands.length > 0 && p.hands[0].bet > 0);
    if (bettingPlayers.length === 0) {
      this.game!.phase = 'idle';
      this.broadcastState();
      return;
    }
    this.game!.phase = 'dealing';
    this.game!.startedAt = Date.now();

    // 庄家两张牌（第二张暗牌）
    this.game!.dealer = {
      cards: [this.drawCard(), this.drawCard()],
      hasHidden: true,
    };

    // 每个玩家两张牌
    for (const p of this.game!.players) {
      if (p.isSpectator) continue;
      if (p.hands.length > 0 && p.hands[0].bet > 0) {
        p.hands[0].cards = [this.drawCard(), this.drawCard()];
        p.actionDone = false;
      } else {
        p.actionDone = true;
      }
    }

    this.broadcastState();

    // 检查庄家是否有 Blackjack（用于保险询问）
    const dealerHasBJ = isBlackjack(this.game!.dealer.cards);

    setTimeout(() => {
      // 进入保险阶段（如果庄家明牌是 A）
      if (this.game!.dealer.cards[0].rank === 'A') {
        this.startInsurance();
      } else if (dealerHasBJ) {
        // 庄家明牌为 10/J/Q/K 且暗牌为 A，构成 Blackjack：无保险询问，直接结算
        this.settleRound();
      } else {
        this.startActing();
      }
    }, 800); // 发牌动画时间
  }

  private drawCard(): Card {
    return this.game!.shoe.pop()!;
  }

  // ===== 保险阶段 =====
  private insuranceDecided = new Set<string>(); // 已做出保险决策的玩家
  private insuranceTimer: NodeJS.Timeout | null = null;

  private startInsurance() {
    this.game!.phase = 'insurance';
    this.insuranceDecided.clear();
    const playersNeedingInsurance = this.game!.players.filter(
      (p) => !p.isSpectator && p.hands.length > 0 && p.hands[0].bet > 0 && !isBlackjack(p.hands[0].cards)
    );
    if (playersNeedingInsurance.length === 0) {
      this.resolveInsurance();
      return;
    }
    // 依次询问每个玩家是否买保险（所有玩家同时决定，超时默认不买）
    this.game!.turnDeadline = Date.now() + config.insuranceTimeoutMs;
    this.broadcastState();

    if (this.insuranceTimer) clearTimeout(this.insuranceTimer);
    this.insuranceTimer = setTimeout(() => {
      this.resolveInsurance();
    }, config.insuranceTimeoutMs);
  }

  async takeInsurance(userId: string, take: boolean): Promise<{ ok: boolean; reason?: string }> {
    if (!this.game || this.game.phase !== 'insurance') return { ok: false, reason: '当前不在保险阶段' };
    const player = this.getPlayer(userId);
    if (!player) return { ok: false, reason: '玩家不存在' };
    const hand = player.hands[0];
    if (!hand || hand.bet <= 0) return { ok: false, reason: '本局未下注' };
    if (isBlackjack(hand.cards)) return { ok: false, reason: 'Blackjack 不能买保险' };
    if (hand.insuranceBet > 0) return { ok: false, reason: '已买保险' };

    if (take) {
      const insuranceCost = Math.floor(hand.bet / 2);
      if (player.chips < insuranceCost) return { ok: false, reason: '筹码不足' };
      player.chips -= insuranceCost;
      hand.insuranceBet = insuranceCost;
      await this.updateUserChips(userId, player.chips);
      await this.logAudit(userId, 'bet', 'room', this.id, `买保险 ${insuranceCost}`);
    }
    this.insuranceDecided.add(userId);
    this.broadcastState();

    // 检查是否所有需要保险决策的玩家都已决定，是则立即进入下一阶段
    const undecided = this.game!.players.filter(
      (p) => !p.isSpectator && p.hands.length > 0 && p.hands[0].bet > 0 && !isBlackjack(p.hands[0].cards) && !this.insuranceDecided.has(p.userId)
    );
    if (undecided.length === 0) {
      if (this.insuranceTimer) clearTimeout(this.insuranceTimer);
      this.resolveInsurance();
    }
    return { ok: true };
  }

  private resolveInsurance() {
    const dealerHasBJ = isBlackjack(this.game!.dealer.cards);
    this.game!.dealer.hasHidden = false; // 亮出暗牌

    for (const p of this.game!.players) {
      for (const hand of p.hands) {
        if (hand.insuranceBet > 0) {
          if (dealerHasBJ) {
            // 保险按 2:1 赔付：返还保险本金 + 支付 1 倍保险盈利 = 保险额 × 2
            p.chips += hand.insuranceBet * 2;
            this.updateUserChips(p.userId, p.chips);
          }
          // 未中保险则保险金已扣除，无返还
        }
      }
    }

    if (dealerHasBJ) {
      // 庄家 Blackjack，直接结算
      this.settleRound();
    } else {
      this.startActing();
    }
  }

  // ===== 玩家行动阶段 =====
  private startActing() {
    this.game!.phase = 'acting';
    this.nextTurn();
  }

  private nextTurn() {
    // 找到下一个需要行动的玩家
    const order = this.game!.players.filter((p) => !p.isSpectator).sort((a, b) => a.seatIndex - b.seatIndex);
    for (const p of order) {
      if (p.connected === false) {
        // 断线玩家：若仍在宽限期内，挂起等待重连；宽限结束后才托管
        if (this.disconnectTimers.has(p.userId)) {
          // 宽限期未结束：等待定时器回调推进，先广播提示并返回
          this.game!.currentTurn = p.userId;
          this.game!.turnDeadline = Date.now() + Room.DISCONNECT_GRACE_MS;
          this.broadcastState();
          return;
        }
        // 宽限期已结束：自动托管（按基本策略：值>=17停，否则要牌）
        this.autoPlayDisconnected(p);
        continue;
      }
      if (p.hands.length === 0) {
        p.actionDone = true;
        continue;
      }
      // 关键修复：自动推进已完成的手牌（21点/爆牌/投降/加倍），避免状态残留
      while (p.activeHandIndex < p.hands.length && !p.actionDone) {
        const h = p.hands[p.activeHandIndex];
        if (!h || h.bet <= 0) {
          p.activeHandIndex++;
          continue;
        }
        if (this.isHandFinished(h)) {
          // 该手牌已经完成（21点/爆牌/投降/加倍），推进到下一手
          p.activeHandIndex++;
          continue;
        }
        // 找到需要行动的手牌
        this.game!.currentTurn = p.userId;
        this.game!.turnDeadline = Date.now() + config.turnTimeoutMs;
        this.broadcastState();
        this.emitToUser(p.userId, 'system:message', { type: 'turn', content: '轮到你行动' });
        if (this.turnTimer) clearTimeout(this.turnTimer);
        this.turnTimer = setTimeout(() => this.autoAction(p.userId), config.turnTimeoutMs);
        return;
      }
      // 所有手牌都已完成
      p.actionDone = true;
    }
    // 所有玩家行动完成
    this.startDealerTurn();
  }

  private isHandFinished(hand: Hand): boolean {
    return hand.surrendered || hand.doubled || isBust(hand.cards) || handValue(hand.cards) === 21;
  }

  private autoPlayDisconnected(p: PlayerState) {
    // 托管：按基本策略
    while (p.activeHandIndex < p.hands.length) {
      const hand = p.hands[p.activeHandIndex];
      if (!hand || hand.bet <= 0 || hand.surrendered || this.isHandFinished(hand)) {
        p.activeHandIndex++;
        continue;
      }
      if (handValue(hand.cards) < 17) {
        hand.cards.push(this.drawCard());
        if (isBust(hand.cards)) {
          p.actionDone = true;
          p.activeHandIndex++;
        }
      } else {
        p.actionDone = true;
        p.activeHandIndex++;
      }
    }
    p.actionDone = true;
  }

  async playerAction(userId: string, action: PlayerAction): Promise<{ ok: boolean; reason?: string }> {
    if (!this.game) return { ok: false, reason: '游戏未开始' };
    if (this.game.phase !== 'acting') return { ok: false, reason: '当前不在行动阶段' };
    if (this.game.currentTurn !== userId) return { ok: false, reason: '还没轮到你' };

    const player = this.getPlayer(userId);
    if (!player) return { ok: false, reason: '玩家不存在' };
    const hand = player.hands[player.activeHandIndex];
    if (!hand) return { ok: false, reason: '手牌不存在' };

    if (this.turnTimer) clearTimeout(this.turnTimer);

    switch (action) {
      case 'hit': {
        hand.cards.push(this.drawCard());
        player.lastAction = 'hit';
        if (isBust(hand.cards)) {
          player.actionDone = true;
          player.activeHandIndex++;
        } else if (handValue(hand.cards) === 21) {
          player.actionDone = true;
          player.activeHandIndex++;
        }
        break;
      }
      case 'stand': {
        player.lastAction = 'stand';
        player.actionDone = true;
        player.activeHandIndex++;
        break;
      }
      case 'double': {
        if (hand.cards.length !== 2 || hand.doubled) return { ok: false, reason: '只能在首两张牌时加倍' };
        if (hand.isSplit) return { ok: false, reason: '分牌后不能加倍' };
        if (player.chips < hand.bet) return { ok: false, reason: '筹码不足，无法加倍' };
        player.chips -= hand.bet;
        hand.bet *= 2;
        player.totalBet += hand.bet / 2;
        hand.doubled = true;
        hand.cards.push(this.drawCard());
        player.lastAction = 'double';
        await this.updateUserChips(userId, player.chips);
        await this.logAudit(userId, 'bet', 'room', this.id, `加倍至 ${hand.bet}`);
        player.actionDone = true;
        player.activeHandIndex++;
        break;
      }
      case 'split': {
        if (hand.cards.length !== 2 || hand.cards[0].rank !== hand.cards[1].rank) {
          return { ok: false, reason: '只能拆分两张相同点数的牌' };
        }
        if (player.hands.length >= 4) return { ok: false, reason: '最多拆分为 4 手牌' };
        if (player.chips < hand.bet) return { ok: false, reason: '筹码不足，无法分牌' };
        // 扣除额外下注
        player.chips -= hand.bet;
        player.totalBet += hand.bet;
        await this.updateUserChips(userId, player.chips);

        const secondCard = hand.cards.pop()!;
        const newHand: Hand = {
          cards: [secondCard, this.drawCard()],
          bet: hand.bet,
          doubled: false,
          surrendered: false,
          isSplit: true,
          insuranceBet: 0,
        };
        hand.cards.push(this.drawCard());
        hand.isSplit = true;
        player.hands.push(newHand);
        player.lastAction = 'split';
        await this.logAudit(userId, 'bet', 'room', this.id, '分牌');
        // 不推进 activeHandIndex，先完成当前手牌
        break;
      }
      case 'surrender': {
        if (hand.cards.length !== 2) return { ok: false, reason: '只能在首两张牌时投降' };
        // 投降返还一半下注
        const refund = Math.floor(hand.bet / 2);
        player.chips += refund;
        hand.surrendered = true;
        player.lastAction = 'surrender';
        await this.updateUserChips(userId, player.chips);
        player.actionDone = true;
        player.activeHandIndex++;
        break;
      }
      case 'insurance':
        return { ok: false, reason: '保险在保险阶段购买' };
      default:
        return { ok: false, reason: '无效操作' };
    }

    this.broadcastState();

    // 检查是否该玩家的所有手牌都完成了
    if (player.activeHandIndex >= player.hands.length) {
      player.actionDone = true;
      this.nextTurn();
    } else {
      // 还有分牌后的手牌，继续当前玩家
      const nextHand = player.hands[player.activeHandIndex];
      if (nextHand && !this.isHandFinished(nextHand) && !nextHand.surrendered) {
        this.game!.currentTurn = userId;
        this.game!.turnDeadline = Date.now() + config.turnTimeoutMs;
        this.broadcastState();
        if (this.turnTimer) clearTimeout(this.turnTimer);
        this.turnTimer = setTimeout(() => this.autoAction(userId), config.turnTimeoutMs);
      } else {
        player.activeHandIndex++;
        this.nextTurn();
      }
    }
    return { ok: true };
  }

  private autoAction(userId: string) {
    const player = this.getPlayer(userId);
    if (!player || this.game!.currentTurn !== userId) return;
    // 若 activeHandIndex 越界，说明该玩家所有手牌已完成，推进到下一玩家
    if (player.activeHandIndex >= player.hands.length) {
      player.actionDone = true;
      this.nextTurn();
      return;
    }
    const hand = player.hands[player.activeHandIndex];
    if (!hand) return;
    // 自动托管：值 < 17 要牌，否则停牌
    if (handValue(hand.cards) < 17) {
      hand.cards.push(this.drawCard());
      player.lastAction = 'hit(auto)';
      if (isBust(hand.cards)) {
        player.actionDone = true;
        player.activeHandIndex++;
      } else if (handValue(hand.cards) === 21) {
        player.actionDone = true;
        player.activeHandIndex++;
      }
    } else {
      player.lastAction = 'stand(auto)';
      player.actionDone = true;
      player.activeHandIndex++;
    }
    this.broadcastState();
    if (player.activeHandIndex >= player.hands.length) {
      this.nextTurn();
    } else {
      this.game!.currentTurn = userId;
      this.game!.turnDeadline = Date.now() + config.turnTimeoutMs;
      this.broadcastState();
      if (this.turnTimer) clearTimeout(this.turnTimer);
      this.turnTimer = setTimeout(() => this.autoAction(userId), config.turnTimeoutMs);
    }
  }

  // ===== 庄家行动 =====
  private startDealerTurn() {
    this.game!.phase = 'dealer';
    this.game!.currentTurn = null;
    this.game!.dealer.hasHidden = false;
    this.broadcastState();

    // 庄家按规则要牌（连续要牌，用定时器模拟节奏）
    const dealerPlay = () => {
      const dealerCards = this.game!.dealer.cards;
      if (dealerShouldHit(dealerCards)) {
        dealerCards.push(this.drawCard());
        this.broadcastState();
        setTimeout(dealerPlay, 600);
      } else {
        this.settleRound();
      }
    };
    setTimeout(dealerPlay, 800);
  }

  // ===== 结算 =====
  private async settleRound() {
    this.game!.phase = 'settlement';
    const dealerCards = this.game!.dealer.cards;
    const dealerValue = handValue(dealerCards);
    const dealerHasBJ = isBlackjack(dealerCards);
    const dealerBust = isBust(dealerCards);

    const results: RoundResult[] = [];
    const betsJson: any = {};
    const resultJson: any = {};

    for (const p of this.game!.players) {
      if (p.isSpectator) continue;
      for (const hand of p.hands) {
        if (hand.bet <= 0) continue;
        const handVal = handValue(hand.cards);
        let result: string;
        let payout: number; // 净盈亏（不含本金返还，正为盈利）

        if (hand.surrendered) {
          result = 'surrender';
          payout = 0; // 投降已返还一半本金（在行动时已返还），此处不再结算
        } else if (isBust(hand.cards)) {
          result = 'bust';
          payout = -hand.bet;
        } else if (isBlackjack(hand.cards) && !hand.isSplit && !hand.doubled) {
          // 天然 Blackjack（非分牌来的）
          if (dealerHasBJ) {
            result = 'push';
            payout = 0;
          } else {
            result = 'blackjack';
            payout = Math.floor(hand.bet * 1.5); // 3:2 赔率
          }
        } else if (dealerBust) {
          result = 'win';
          payout = hand.bet;
        } else if (handVal > dealerValue) {
          result = 'win';
          payout = hand.bet;
        } else if (handVal < dealerValue) {
          result = 'lose';
          payout = -hand.bet;
        } else {
          result = 'push';
          payout = 0;
        }

        // 返还本金 + 盈亏
        const refund = hand.bet + payout;
        p.chips += refund;
        await this.updateUserChips(p.userId, p.chips);

        results.push({
          userId: p.userId,
          nickname: p.nickname,
          result,
          payout,
          bet: hand.bet,
          handCards: hand.cards,
          handValue: handVal,
          dealerValue,
          // 保险净盈利：中奖 = 保险额（到账 2 倍，净赚 1 倍），未中奖 = 0
          insurancePayout: hand.insuranceBet > 0 && dealerHasBJ ? hand.insuranceBet : 0,
        });

        // 记录个人战绩
        await this.recordHistory(p, hand, result, payout, handVal, dealerValue, dealerHasBJ);
      }
      // 汇总本玩家结果
      const playerResults = results.filter((r) => r.userId === p.userId);
      betsJson[p.userId] = playerResults.reduce((s, r) => s + r.bet, 0);
      resultJson[p.userId] = playerResults.map((r) => ({ result: r.result, payout: r.payout }));
    }

    this.game!.results = results;

    // 持久化本局记录
    await run(
      'INSERT INTO game_rounds (id, room_id, round_no, dealer_hand, result, bets, started_at, ended_at) VALUES (?,?,?,?,?,?,?,datetime(\'now\'))',
      [newId('r_'), this.id, this.game!.roundNo, JSON.stringify(dealerCards), JSON.stringify(resultJson), JSON.stringify(betsJson), this.game!.startedAt ? new Date(this.game!.startedAt).toISOString() : new Date().toISOString()]
    );

    this.broadcastState();
    this.broadcast('game:settlement', { results });

    // 更新排行榜
    await this.updateLeaderboard();

    // 检查任务与成就
    for (const p of this.game!.players) {
      if (p.isSpectator) continue;
      await this.checkAchievements(p.userId, results);
    }

    // 延迟后进入下一局下注阶段
    setTimeout(() => {
      this.startBetting();
    }, 6000);
  }

  private async recordHistory(
    p: PlayerState,
    hand: Hand,
    result: string,
    payout: number,
    handVal: number,
    dealerVal: number,
    dealerHasBJ: boolean
  ) {
    const isWin = payout > 0;
    const isLose = payout < 0;
    const isPush = payout === 0 && !hand.surrendered;
    const insurancePayout = hand.insuranceBet > 0 && dealerHasBJ ? hand.insuranceBet : 0;

    await run(
      'INSERT INTO hand_history (id, round_id, user_id, room_id, bet, payout, hand_json, dealer_json, result, is_insurance, insurance_payout) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [
        newId('h_'),
        newId('_tmp'), // 占位，实际 round_id 稍后可关联，此处用临时
        p.userId,
        this.id,
        hand.bet,
        payout,
        JSON.stringify({ cards: hand.cards, value: handVal }),
        JSON.stringify({ value: dealerVal }),
        result,
        hand.insuranceBet > 0 ? 1 : 0,
        insurancePayout,
      ]
    );

    // 更新用户统计
    const wins = isWin ? 1 : 0;
    const losses = isLose ? 1 : 0;
    const pushes = isPush ? 1 : 0;
    const isBJ = result === 'blackjack' ? 1 : 0;
    await run(
      'UPDATE users SET total_games = total_games + 1, total_wins = total_wins + ?, total_losses = total_losses + ?, total_pushes = total_pushes + ?, total_bet = total_bet + ? WHERE id = ?',
      [wins, losses, pushes, hand.bet, p.userId]
    );

    // 每日任务进度
    const today = new Date().toISOString().slice(0, 10);
    await this.incDailyTask(p.userId, today, 'play_3', 1);
    if (isWin) await this.incDailyTask(p.userId, today, 'win_1', 1);
    if (isBJ) await this.incDailyTask(p.userId, today, 'bj_1', 1);
  }

  private async incDailyTask(userId: string, date: string, code: string, inc: number) {
    const exist = await get('SELECT progress, claimed FROM user_daily_tasks WHERE user_id = ? AND task_code = ? AND task_date = ?', [userId, code, date]);
    if (exist) {
      await run('UPDATE user_daily_tasks SET progress = progress + ? WHERE user_id = ? AND task_code = ? AND task_date = ?', [inc, userId, code, date]);
    } else {
      await run('INSERT INTO user_daily_tasks (user_id, task_code, progress, claimed, task_date) VALUES (?,?,?,0,?)', [userId, code, inc, date]);
    }
  }

  private async checkAchievements(userId: string, results: RoundResult[]) {
    const user = await get<{ total_wins: number; total_games: number; chips: number; total_blackjack?: number }>(
      'SELECT total_wins, total_games, chips FROM users WHERE id = ?',
      [userId]
    );
    if (!user) return;
    const playerResults = results.filter((r) => r.userId === userId);
    const gotBJ = playerResults.some((r) => r.result === 'blackjack');

    const conditions: Record<string, number> = {
      wins: user.total_wins,
      games: user.total_games,
      chips: user.chips,
      blackjack: gotBJ ? 1 : 0,
    };

    const achievements = await all<{ code: string; condition_type: string; condition_value: number }>('SELECT code, condition_type, condition_value FROM achievements');
    for (const a of achievements) {
      const current = conditions[a.condition_type] || 0;
      if (current >= a.condition_value) {
        const has = await get('SELECT 1 FROM user_achievements WHERE user_id = ? AND achievement_code = ?', [userId, a.code]);
        if (!has) {
          await run('INSERT INTO user_achievements (user_id, achievement_code) VALUES (?,?)', [userId, a.code]);
        }
      }
    }
  }

  private async updateLeaderboard() {
    const top = await all<{ id: string; nickname: string; avatar: string; chips: number; total_wins: number; total_games: number }>(
      'SELECT id, nickname, avatar, chips, total_wins, total_games FROM users WHERE is_banned = 0 ORDER BY chips DESC LIMIT 100'
    );
    for (const u of top) {
      const winRate = u.total_games > 0 ? (u.total_wins / u.total_games) * 100 : 0;
      await run(
        'INSERT INTO leaderboard (user_id, nickname, avatar, chips, wins, games, win_rate, updated_at) VALUES (?,?,?,?,?,?,?,datetime(\'now\')) ON CONFLICT(user_id) DO UPDATE SET nickname=excluded.nickname, avatar=excluded.avatar, chips=excluded.chips, wins=excluded.wins, games=excluded.games, win_rate=excluded.win_rate, updated_at=excluded.updated_at',
        [u.id, u.nickname, u.avatar, u.chips, u.total_wins, u.total_games, winRate]
      );
    }
  }

  // ===== 聊天 =====
  async sendChat(userId: string, content: string, type = 'text') {
    const player = this.getPlayer(userId);
    const user = this.userCache.get(userId);
    const nickname = player?.nickname || user?.nickname || '未知';
    const avatar = player?.avatar || user?.avatar || '';
    const msg: ChatMessage = {
      id: newId('m_'),
      roomId: this.id,
      userId,
      nickname,
      avatar,
      content,
      type,
      createdAt: new Date().toISOString(),
    };
    await run(
      'INSERT INTO chat_messages (id, room_id, user_id, nickname, avatar, content, type) VALUES (?,?,?,?,?,?,?)',
      [msg.id, msg.roomId, msg.userId, msg.nickname, msg.avatar, msg.content, msg.type]
    );
    this.broadcast('chat:message', msg);
  }

  private async logAudit(userId: string, action: string, targetType: string, targetId: string, detail: string) {
    await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [
      newId('a_'),
      userId,
      action,
      targetType,
      targetId,
      detail,
    ]);
  }

  destroy() {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.betTimer) clearTimeout(this.betTimer);
    for (const t of this.disconnectTimers.values()) clearTimeout(t);
    this.disconnectTimers.clear();
  }
}
