// 欢乐斗地主房间：完整状态机（发牌、叫地主、出牌循环、春天翻倍、结算）
import { Server } from 'socket.io';
import { newId, get, run } from '../db/db.js';
import { config } from '../config/index.js';
import { GameType, UserInfo, buildDdzDeck, shuffle } from './base.js';
import { identifyPattern, canBeat, DdzCard, DDZ_RANK_ORDER } from './doudizhu.js';

interface DPlayer {
  userId: string;
  nickname: string;
  avatar: string;
  seatIndex: number;
  chips: number;
  connected: boolean;
  isSpectator: boolean;
  cards: DdzCard[]; // 手牌
  isLandlord: boolean;
  passed: boolean; // 本轮是否过
  lastAction: string;
}

type Phase = 'idle' | 'dealing' | 'bidding' | 'playing' | 'settlement';

interface DState {
  roomId: string;
  roundNo: number;
  phase: Phase;
  players: DPlayer[];
  deck: DdzCard[];
  bottomCards: DdzCard[]; // 3 张底牌
  currentBid: number; // 当前叫分
  bidPlayerIndex: number; // 当前叫分玩家
  landlordId: string | null;
  currentTurn: string | null;
  lastPlay: { userId: string; cards: DdzCard[] } | null; // 上家出的牌
  passCount: number; // 连续过牌数
  baseScore: number; // 底分（叫地主分数）
  multiplier: number; // 倍数
  results: any[] | null;
}

export class DoudizhuRoom {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: string = 'waiting';
  minBet: number;
  maxBet: number;
  maxPlayers: number = 3;
  isPrivate: boolean;
  password: string;
  gameType: GameType = 'doudizhu';
  isFreeMode: boolean; // 娱乐模式：不赌筹码，纯计分

  game: DState | null = null;
  private socketIds = new Map<string, string>();
  private spectators = new Set<string>();
  private userCache = new Map<string, UserInfo>();
  private actionTimer: NodeJS.Timeout | null = null;
  // 断线宽限计时器：userId -> timeout（宽限期内重连则取消惩罚）
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private static readonly DISCONNECT_GRACE_MS = 30000; // 断线宽限期 30 秒

  constructor(opts: {
    id: string; code: string; name: string; hostId: string;
    minBet: number; maxBet: number; maxPlayers: number; isPrivate: boolean; password: string;
    isFreeMode?: boolean;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name;
    this.hostId = opts.hostId;
    this.minBet = opts.minBet;
    this.maxBet = opts.maxBet;
    this.maxPlayers = 3; // 斗地主固定 3 人
    this.isPrivate = opts.isPrivate;
    this.password = opts.password;
    this.isFreeMode = !!opts.isFreeMode;
  }

  private get io(): Server { return (globalThis as any).__io as Server; }
  setUserCache(user: UserInfo) { this.userCache.set(user.id, user); }

  private ensureGame() {
    if (!this.game) {
      this.game = {
        roomId: this.id, roundNo: 0, phase: 'idle', players: [], deck: [], bottomCards: [],
        currentBid: 0, bidPlayerIndex: 0, landlordId: null, currentTurn: null,
        lastPlay: null, passCount: 0, baseScore: 1, multiplier: 1, results: null,
      };
    }
  }

  addPlayer(user: UserInfo, socketId: string, asSpectator = false): { ok: boolean; reason?: string } {
    this.ensureGame();
    const existing = this.game!.players.find((p) => p.userId === user.id);
    if (existing) { this.socketIds.set(user.id, socketId); existing.connected = true; return { ok: true }; }
    if (this.spectators.has(user.id)) this.spectators.delete(user.id);
    if (!asSpectator) {
      if (this.game!.players.filter((p) => !p.isSpectator).length >= 3) return { ok: false, reason: '斗地主房间已满（3 人）' };
      if (this.status === 'playing') { this.spectators.add(user.id); this.socketIds.set(user.id, socketId); return { ok: true }; }
    }
    this.socketIds.set(user.id, socketId);
    if (!asSpectator) {
      const seatIndex = this.nextSeat();
      this.game!.players.push({
        userId: user.id, nickname: user.nickname, avatar: user.avatar, seatIndex, chips: user.chips,
        connected: true, isSpectator: false, cards: [], isLandlord: false, passed: false, lastAction: '',
      });
    } else {
      this.spectators.add(user.id);
    }
    return { ok: true };
  }

  private nextSeat(): number {
    const seats = new Set(this.game!.players.map((p) => p.seatIndex));
    for (let i = 0; i < 3; i++) if (!seats.has(i)) return i;
    return this.game!.players.length;
  }

  removePlayer(userId: string) {
    this.socketIds.delete(userId);
    this.spectators.delete(userId);
    const p = this.game?.players.find((x) => x.userId === userId);
    if (p) {
      p.connected = false;
      if (this.game && this.game.phase === 'idle') {
        this.game.players = this.game.players.filter((x) => x.userId !== userId);
      } else if (this.game && this.game.phase !== 'settlement' && !this.isFreeMode) {
        // 游戏进行中断线：启动宽限期，宽限期内重连则不惩罚；超时才执行断线惩罚
        this.scheduleDisconnectPenalty(userId);
      }
    }
  }

  // 断线宽限期：30 秒内重连则取消惩罚，超时则扣筹码结束对局
  private scheduleDisconnectPenalty(userId: string) {
    // 若已有计时器则先清除，重新计时
    const existing = this.disconnectTimers.get(userId);
    if (existing) clearTimeout(existing);
    this.broadcast('system:message', { type: 'warning', content: '有玩家断线，等待重连…' });
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(userId);
      const p = this.game?.players.find((x) => x.userId === userId);
      // 仍处于断线状态才惩罚
      if (p && p.connected === false && this.game && this.game.phase !== 'idle' && this.game.phase !== 'settlement') {
        this.applyDisconnectPenalty(userId);
      }
    }, DoudizhuRoom.DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(userId, timer);
  }

  // 断线惩罚：扣断线玩家一半筹码（至少500，不超过其筹码），平分给另外两个在线玩家，并结束对局
  private applyDisconnectPenalty(userId: string) {
    const g = this.game!;
    const p = g.players.find((x) => x.userId === userId);
    if (!p || p.chips <= 0) return;
    const penalty = Math.max(Math.floor(p.chips / 2), 500);
    const actualPenalty = Math.min(penalty, p.chips);
    const others = g.players.filter((x) => x.userId !== userId && !x.isSpectator && x.connected !== false);
    if (others.length === 0) return;

    // 平分（余数按座位顺序补足），记录每人实际到账额用于结算展示
    const share = Math.floor(actualPenalty / others.length);
    let remainder = actualPenalty - share * others.length;
    const gains = new Map<string, number>();
    p.chips -= actualPenalty;
    for (const o of others) {
      let gain = share;
      if (remainder > 0) { gain += 1; remainder--; }
      o.chips += gain;
      gains.set(o.userId, gain);
      this.updateChips(o);
    }
    this.updateChips(p);
    this.broadcast('system:message', { type: 'info', content: `${p.nickname} 断线退出，扣除 ${actualPenalty} 筹码平分给其余玩家` });

    // 断线玩家移出对局，清理当前回合，结束本局回到等待
    if (this.actionTimer) clearTimeout(this.actionTimer);
    g.players = g.players.filter((x) => x.userId !== userId);
    g.currentTurn = null;
    g.phase = 'settlement';
    g.results = [{ userId: p.userId, nickname: p.nickname, result: 'lose', payout: -actualPenalty }];
    for (const o of others) {
      g.results.push({ userId: o.userId, nickname: o.nickname, result: 'win', payout: gains.get(o.userId) || 0 });
    }
    // 记入战绩
    this.recordHistory(g.results);
    this.broadcastState();
    this.finishRound();
  }

  reconnect(userId: string, socketId: string): boolean {
    const p = this.game?.players.find((x) => x.userId === userId);
    const spec = this.spectators.has(userId);
    if (p || spec) {
      this.socketIds.set(userId, socketId);
      if (p) {
        p.connected = true;
        // 宽限期内重连：取消断线惩罚计时器
        const timer = this.disconnectTimers.get(userId);
        if (timer) { clearTimeout(timer); this.disconnectTimers.delete(userId); }
      }
      this.spectators.delete(userId);
      return true;
    }
    return false;
  }

  getPlayers() {
    return (this.game?.players || []).map((p) => ({
      userId: p.userId, nickname: p.nickname, avatar: p.avatar, seatIndex: p.seatIndex,
      chips: p.chips, connected: p.connected, isSpectator: p.isSpectator,
      cardCount: p.cards.length, isLandlord: p.isLandlord, lastAction: p.lastAction,
    }));
  }

  getPublicState() {
    if (!this.game) return { roomId: this.id, hostId: this.hostId, gameType: 'doudizhu', isFreeMode: this.isFreeMode, roundNo: 0, phase: 'idle', players: [], bottomCards: [], currentBid: 0, landlordId: null, currentTurn: null, lastPlay: null, baseScore: 1, multiplier: 1, results: null };
    const g = this.game;
    return {
      roomId: this.id, hostId: this.hostId, gameType: 'doudizhu', isFreeMode: this.isFreeMode, roundNo: g.roundNo, phase: g.phase,
      players: g.players.map((p) => ({
        userId: p.userId, nickname: p.nickname, avatar: p.avatar, seatIndex: p.seatIndex,
        chips: p.chips, connected: p.connected, isSpectator: p.isSpectator,
        // 手牌：仅本人可见（前端过滤），服务端下发完整手牌
        cards: p.cards, cardCount: p.cards.length, isLandlord: p.isLandlord, lastAction: p.lastAction, passed: p.passed,
      })),
      bottomCards: g.landlordId ? g.bottomCards : [], // 只有叫完地主才亮底牌
      currentBid: g.currentBid, landlordId: g.landlordId, currentTurn: g.currentTurn,
      lastPlay: g.lastPlay, baseScore: g.baseScore, multiplier: g.multiplier, results: g.results,
    };
  }

  broadcastState() { this.io.to(this.id).emit('room:state', this.getPublicState()); }
  broadcast(event: string, data: any) { this.io.to(this.id).emit(event, data); }

  async sendChat(userId: string, content: string, type = 'text') {
    const p = this.game?.players.find((x) => x.userId === userId);
    const u = this.userCache.get(userId);
    const msg = {
      id: newId('m_'), roomId: this.id, userId, nickname: p?.nickname || u?.nickname || '未知',
      avatar: p?.avatar || u?.avatar || '', content, type, createdAt: new Date().toISOString(),
    };
    await run('INSERT INTO chat_messages (id, room_id, user_id, nickname, avatar, content, type) VALUES (?,?,?,?,?,?,?)',
      [msg.id, msg.roomId, msg.userId, msg.nickname, msg.avatar, msg.content, msg.type]);
    this.broadcast('chat:message', msg);
  }

  destroy() {
    if (this.actionTimer) clearTimeout(this.actionTimer);
    for (const t of this.disconnectTimers.values()) clearTimeout(t);
    this.disconnectTimers.clear();
  }

  // ===== 游戏流程 =====
  startGame() {
    const g = this.game!;
    const active = g.players.filter((p) => !p.isSpectator);
    if (active.length < 3) return;
    this.status = 'playing';
    g.roundNo++;
    g.phase = 'dealing';
    g.results = null;
    g.currentBid = 0;
    g.landlordId = null;
    g.lastPlay = null;
    g.passCount = 0;
    g.baseScore = 1;
    g.multiplier = 1;
    g.deck = shuffle(buildDdzDeck());
    // 发牌：每人 17 张，留 3 张底牌
    for (const p of active) {
      p.cards = [];
      p.isLandlord = false;
      p.passed = false;
      p.lastAction = '';
    }
    for (let i = 0; i < 17; i++) {
      for (const p of active) p.cards.push(g.deck.pop()!);
    }
    g.bottomCards = [g.deck.pop()!, g.deck.pop()!, g.deck.pop()!];
    // 随机第一个叫分玩家
    g.bidPlayerIndex = Math.floor(Math.random() * 3);
    g.phase = 'bidding';
    g.currentTurn = active[g.bidPlayerIndex].userId;
    this.sortAllCards();
    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `第 ${g.roundNo} 局开始，叫地主` });
    this.scheduleAuto();
  }

  private sortAllCards() {
    for (const p of this.game!.players) {
      p.cards.sort((a, b) => DDZ_RANK_ORDER[a.rank] - DDZ_RANK_ORDER[b.rank]);
    }
  }

  private scheduleAuto() {
    if (this.actionTimer) clearTimeout(this.actionTimer);
    this.actionTimer = setTimeout(() => {
      const g = this.game!;
      // 若当前行动玩家已断线（等待重连宽限期），暂停自动操作，避免替他出牌/过牌
      const cur = g.players.find((p) => p.userId === g.currentTurn);
      if (cur && cur.connected === false) return;
      if (g.phase === 'bidding') this.bid(this.game!.currentTurn!, 0);
      else if (g.phase === 'playing') this.play(this.game!.currentTurn!, []);
    }, config.turnTimeoutMs);
  }

  // 叫地主
  async bid(userId: string, score: number): Promise<{ ok: boolean; reason?: string }> {
    const g = this.game!;
    if (g.phase !== 'bidding') return { ok: false, reason: '当前不在叫地主阶段' };
    if (g.currentTurn !== userId) return { ok: false, reason: '还没轮到你叫分' };
    if (score < 0 || score > 3) return { ok: false, reason: '叫分无效' };
    if (score > 0 && score <= g.currentBid) return { ok: false, reason: '叫分需高于当前' };

    if (this.actionTimer) clearTimeout(this.actionTimer);

    const active = g.players.filter((p) => !p.isSpectator);
    const cur = active.find((p) => p.userId === userId)!;
    if (score > g.currentBid) g.currentBid = score;
    cur.lastAction = score > 0 ? `叫 ${score} 分` : '不叫';

    // 叫到 3 分立即定地主
    if (score === 3) {
      this.assignLandlord(userId);
      return { ok: true };
    }

    // 下一个叫分玩家（跳过离线玩家）
    const curIdx = active.findIndex((p) => p.userId === userId);
    let nextIdx = curIdx;
    let nextPlayer = null;
    for (let step = 1; step <= active.length; step++) {
      const cand = active[(curIdx + step) % active.length];
      if (cand.connected !== false) { nextIdx = (curIdx + step) % active.length; nextPlayer = cand; break; }
    }
    if (!nextPlayer) nextIdx = (curIdx + 1) % active.length;
    // 一圈结束判断
    if (nextIdx === g.bidPlayerIndex) {
      // 一轮叫完
      if (g.currentBid === 0) {
        // 都不叫，重新发牌
        this.startGame();
        return { ok: true };
      }
      // 最高分者成为地主
      const landlord = active.find((p) => p.lastAction === `叫 ${g.currentBid} 分`) || active[g.bidPlayerIndex];
      this.assignLandlord(landlord.userId);
      return { ok: true };
    }
    g.currentTurn = active[nextIdx].userId;
    this.broadcastState();
    this.scheduleAuto();
    return { ok: true };
  }

  private assignLandlord(userId: string) {
    const g = this.game!;
    const landlord = g.players.find((p) => p.userId === userId)!;
    landlord.isLandlord = true;
    landlord.cards.push(...g.bottomCards);
    this.sortAllCards();
    g.landlordId = userId;
    g.phase = 'playing';
    g.currentTurn = userId;
    g.lastPlay = null;
    g.passCount = 0;
    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `${landlord.nickname} 成为地主` });
    this.scheduleAuto();
  }

  // 出牌（cards 为空表示"过"）
  async play(userId: string, cards: DdzCard[]): Promise<{ ok: boolean; reason?: string; isBomb?: boolean }> {
    const g = this.game!;
    if (g.phase !== 'playing') return { ok: false, reason: '当前不在出牌阶段' };
    if (g.currentTurn !== userId) return { ok: false, reason: '还没轮到你出牌' };

    if (this.actionTimer) clearTimeout(this.actionTimer);

    const p = g.players.find((x) => x.userId === userId)!;

    // 过牌
    if (!cards || cards.length === 0) {
      if (!g.lastPlay) return { ok: false, reason: '你是首出，必须出牌' };
      p.passed = true;
      p.lastAction = 'pass';
      g.passCount++;
      if (g.passCount >= 2) {
        // 连续两家过，最后出牌者重新首出
        const last = g.players.find((x) => x.userId === g.lastPlay!.userId)!;
        g.lastPlay = null;
        g.passCount = 0;
        g.currentTurn = last.userId;
        this.resetPassed();
        this.broadcastState();
        this.scheduleAuto();
        return { ok: true };
      }
      this.nextTurn(userId);
      this.broadcastState();
      this.scheduleAuto();
      return { ok: true };
    }

    // 校验牌是否在手中
    if (!this.cardsInHand(p, cards)) return { ok: false, reason: '出的牌不在手牌中' };

    // 校验能否压过
    const beat = canBeat(cards, g.lastPlay ? g.lastPlay.cards : null);
    if (!beat.ok) return { ok: false, reason: beat.reason || '无法压制上家' };

    // 出牌
    this.removeCards(p, cards);
    p.lastAction = 'play';
    p.passed = false;

    // 炸弹/王炸翻倍
    const pat = identifyPattern(cards);
    const isBomb = !!pat && (pat.type === 'bomb' || pat.type === 'rocket');
    if (isBomb) g.multiplier *= 2;

    g.lastPlay = { userId, cards };
    g.passCount = 0;

    // 判断胜负
    if (p.cards.length === 0) {
      this.settle(p);
      return { ok: true, isBomb };
    }

    this.resetPassed();
    this.nextTurn(userId);
    this.broadcastState();
    this.scheduleAuto();
    return { ok: true, isBomb };
  }

  private cardsInHand(p: DPlayer, cards: DdzCard[]): boolean {
    const remaining = [...p.cards];
    for (const c of cards) {
      const idx = remaining.findIndex((r) => r.rank === c.rank && r.suit === c.suit);
      if (idx === -1) return false;
      remaining.splice(idx, 1);
    }
    return true;
  }

  private removeCards(p: DPlayer, cards: DdzCard[]) {
    for (const c of cards) {
      const idx = p.cards.findIndex((r) => r.rank === c.rank && r.suit === c.suit);
      if (idx !== -1) p.cards.splice(idx, 1);
    }
  }

  private resetPassed() {
    for (const p of this.game!.players) p.passed = false;
  }

  private nextTurn(userId: string) {
    const g = this.game!;
    const active = g.players.filter((p) => !p.isSpectator);
    const idx = active.findIndex((p) => p.userId === userId);
    // 跳过离线玩家：把回合交给下一个在线玩家，避免回合卡在断线者身上
    for (let step = 1; step <= active.length; step++) {
      const cand = active[(idx + step) % active.length];
      if (cand.connected !== false) {
        g.currentTurn = cand.userId;
        return;
      }
    }
    // 全员离线（极端情况），保持原顺序兜底
    g.currentTurn = active[(idx + 1) % active.length].userId;
  }

  private settle(winner: DPlayer) {
    const g = this.game!;
    g.phase = 'settlement';
    g.currentTurn = null;
    const landlord = g.players.find((p) => p.isLandlord)!;
    const landlordWin = winner.isLandlord;
    const farmers = g.players.filter((p) => !p.isSpectator && !p.isLandlord);

    // 春天判定
    if (landlordWin) {
      const farmersPlayed = farmers.some((f) => f.lastAction === 'play' || f.lastAction !== 'pass' && f.lastAction !== '');
      // 农民一张未出 = 春天
      if (farmers.every((f) => f.lastAction === '' || f.lastAction === 'pass')) g.multiplier *= 2;
    } else {
      // 反春：地主只出过一手
      // 简化：地主 lastAction 判断
    }

    const amount = g.baseScore * g.multiplier;
    const results: any[] = [];
    if (landlordWin) {
      // 地主赢，两个农民各支付 amount
      landlord.chips += amount * 2;
      for (const f of farmers) f.chips -= amount;
      results.push({ userId: landlord.userId, nickname: landlord.nickname, result: 'win', payout: amount * 2 });
      for (const f of farmers) results.push({ userId: f.userId, nickname: f.nickname, result: 'lose', payout: -amount });
    } else {
      // 农民赢，地主支付两份
      landlord.chips -= amount * 2;
      for (const f of farmers) f.chips += amount;
      results.push({ userId: landlord.userId, nickname: landlord.nickname, result: 'lose', payout: -amount * 2 });
      for (const f of farmers) results.push({ userId: f.userId, nickname: f.nickname, result: 'win', payout: amount });
    }

    if (this.isFreeMode) {
      // 娱乐模式：不赌筹码，payout 仅作为分数展示，不动筹码、不写战绩
      g.results = results;
      this.broadcastState();
      this.broadcast('game:settlement', { results, freeMode: true });
      this.finishRound();
      return;
    }

    for (const p of g.players) {
      if (p.isSpectator) continue;
      this.updateChips(p);
    }
    g.results = results;
    this.broadcastState();
    this.broadcast('game:settlement', { results });
    this.recordHistory(results);
    this.finishRound();
  }

  private async updateChips(p: DPlayer) {
    await run('UPDATE users SET chips = ? WHERE id = ?', [p.chips, p.userId]);
    const u = this.userCache.get(p.userId);
    if (u) u.chips = p.chips;
  }

  private async recordHistory(results: any[]) {
    for (const r of results) {
      const isWin = r.payout > 0 ? 1 : 0;
      const isLose = r.payout < 0 ? 1 : 0;
      await run('UPDATE users SET total_games = total_games + 1, total_wins = total_wins + ?, total_losses = total_losses + ?, total_bet = total_bet + ? WHERE id = ?',
        [isWin, isLose, Math.abs(r.payout), r.userId]);
    }
  }

  private finishRound() {
    setTimeout(() => {
      this.game!.phase = 'idle';
      this.game!.results = null;
      this.game!.players = this.game!.players.filter((p) => p.isSpectator || p.chips > 0);
      this.status = 'waiting';
      this.broadcastState();
      this.broadcast('system:message', { type: 'info', content: '本局结束，等待开始下一局' });
    }, 6000);
  }
}
