// 德州扑克房间：完整状态机（盲注、下注轮、边池、全下、摊牌、发池）
import { Server } from 'socket.io';
import { newId, get, run } from '../db/db.js';
import { config } from '../config/index.js';
import { GameType, UserInfo, buildDeck, shuffle } from './base.js';
import { evaluateBestHand, compareEvaluated, HandRank, PokeCard } from './texas.js';

interface TPlayer {
  userId: string;
  nickname: string;
  avatar: string;
  seatIndex: number;
  chips: number;
  connected: boolean;
  isSpectator: boolean;
  hole: PokeCard[]; // 2 张底牌
  folded: boolean;
  allIn: boolean;
  currentBet: number; // 本局累计投入（用于边池）
  betThisRound: number; // 本轮投入
  acted: boolean; // 本轮是否已行动
  lastAction: string;
}

type Phase = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'settlement';

interface TState {
  roomId: string;
  roundNo: number;
  phase: Phase;
  players: TPlayer[];
  board: PokeCard[]; // 公共牌
  deck: PokeCard[];
  pot: number;
  dealerIndex: number; // 庄家按钮座位
  currentTurn: string | null;
  currentBet: number; // 本轮当前最高下注
  minRaise: number; // 当前最小加注额
  smallBlind: number;
  bigBlind: number;
  results: any[] | null;
  handHistory: any[]; // 摊牌时的手牌揭示
}

export class TexasRoom {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: string = 'waiting';
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  password: string;
  gameType: GameType = 'texas';

  game: TState | null = null;
  private socketIds = new Map<string, string>();
  private spectators = new Set<string>();
  private userCache = new Map<string, UserInfo>();
  private actionTimer: NodeJS.Timeout | null = null;
  // 断线宽限期：30 秒内重连取消惩罚，超时自动弃牌判负
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private static readonly DISCONNECT_GRACE_MS = 30000;

  constructor(opts: {
    id: string; code: string; name: string; hostId: string;
    minBet: number; maxBet: number; maxPlayers: number; isPrivate: boolean; password: string;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name;
    this.hostId = opts.hostId;
    this.minBet = opts.minBet;
    this.maxBet = opts.maxBet;
    this.maxPlayers = Math.min(6, opts.maxPlayers);
    this.isPrivate = opts.isPrivate;
    this.password = opts.password;
  }

  private get io(): Server { return (globalThis as any).__io as Server; }

  setUserCache(user: UserInfo) { this.userCache.set(user.id, user); }

  private ensureGame() {
    if (!this.game) {
      this.game = {
        roomId: this.id, roundNo: 0, phase: 'idle', players: [], board: [], deck: [],
        pot: 0, dealerIndex: 0, currentTurn: null, currentBet: 0, minRaise: 0,
        smallBlind: Math.max(5, Math.floor(this.minBet / 2)), bigBlind: Math.max(10, this.minBet),
        results: null, handHistory: [],
      };
    }
  }

  addPlayer(user: UserInfo, socketId: string, asSpectator = false): { ok: boolean; reason?: string } {
    this.ensureGame();
    const existing = this.game!.players.find((p) => p.userId === user.id);
    if (existing) { this.socketIds.set(user.id, socketId); existing.connected = true; return { ok: true }; }
    if (this.spectators.has(user.id)) this.spectators.delete(user.id);
    if (!asSpectator) {
      if (this.game!.players.filter((p) => !p.isSpectator).length >= this.maxPlayers) return { ok: false, reason: '房间已满' };
      if (this.status === 'playing') { this.spectators.add(user.id); this.socketIds.set(user.id, socketId); return { ok: true }; }
    }
    this.socketIds.set(user.id, socketId);
    if (!asSpectator) {
      const seatIndex = this.nextSeat();
      this.game!.players.push({
        userId: user.id, nickname: user.nickname, avatar: user.avatar, seatIndex, chips: user.chips,
        connected: true, isSpectator: false, hole: [], folded: false, allIn: false,
        currentBet: 0, betThisRound: 0, acted: false, lastAction: '',
      });
    } else {
      this.spectators.add(user.id);
    }
    return { ok: true };
  }

  private nextSeat(): number {
    const seats = new Set(this.game!.players.map((p) => p.seatIndex));
    for (let i = 0; i < this.maxPlayers; i++) if (!seats.has(i)) return i;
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
      } else if (this.game && this.game.phase !== 'settlement') {
        // 对局中断线：30 秒宽限期，重连则继续，超时自动弃牌判负
        this.scheduleDisconnectFold(userId);
      }
    }
  }

  // 断线宽限期：30 秒内重连取消，超时自动弃牌
  private scheduleDisconnectFold(userId: string) {
    const existing = this.disconnectTimers.get(userId);
    if (existing) clearTimeout(existing);
    this.broadcast('system:message', { type: 'warning', content: '有玩家断线，30 秒内可重连…' });
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(userId);
      const g = this.game;
      const p = g?.players.find((x) => x.userId === userId);
      if (p && p.connected === false && g && g.phase !== 'idle' && g.phase !== 'settlement' && !p.folded && !p.allIn) {
        // 轮到该玩家则走 fold 流程；否则直接标记弃牌（回合推进时会自动跳过）
        if (g.currentTurn === userId) {
          this.playerAction(userId, 'fold');
        } else {
          p.folded = true;
          p.lastAction = 'fold';
          this.broadcastState();
        }
      }
    }, TexasRoom.DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(userId, timer);
  }

  reconnect(userId: string, socketId: string): boolean {
    const p = this.game?.players.find((x) => x.userId === userId);
    const spec = this.spectators.has(userId);
    if (p || spec) {
      this.socketIds.set(userId, socketId);
      if (p) p.connected = true;
      this.spectators.delete(userId);
      // 取消断线宽限定时器
      const dt = this.disconnectTimers.get(userId);
      if (dt) { clearTimeout(dt); this.disconnectTimers.delete(userId); }
      return true;
    }
    return false;
  }

  getPlayers() {
    return (this.game?.players || []).map((p) => ({
      userId: p.userId, nickname: p.nickname, avatar: p.avatar, seatIndex: p.seatIndex,
      chips: p.chips, connected: p.connected, isSpectator: p.isSpectator,
      hole: p.hole, folded: p.folded, allIn: p.allIn, currentBet: p.currentBet, lastAction: p.lastAction,
    }));
  }

  getPublicState() {
    if (!this.game) return { roomId: this.id, hostId: this.hostId, gameType: 'texas', roundNo: 0, phase: 'idle', players: [], board: [], pot: 0, currentTurn: null, currentBet: 0, smallBlind: 0, bigBlind: 0, dealerIndex: 0, results: null, spectators: [] };
    const g = this.game;
    return {
      roomId: this.id, hostId: this.hostId, gameType: 'texas', roundNo: g.roundNo, phase: g.phase,
      players: g.players.map((p) => ({
        userId: p.userId, nickname: p.nickname, avatar: p.avatar, seatIndex: p.seatIndex,
        chips: p.chips, connected: p.connected, isSpectator: p.isSpectator,
        // 底牌：只向本人亮出（前端本地渲染时再过滤），服务端下发完整底牌由前端按 userId 判断
        hole: p.hole, folded: p.folded, allIn: p.allIn, currentBet: p.currentBet, betThisRound: p.betThisRound, lastAction: p.lastAction,
      })),
      board: g.board, pot: g.pot, currentTurn: g.currentTurn, currentBet: g.currentBet,
      smallBlind: g.smallBlind, bigBlind: g.bigBlind, dealerIndex: g.dealerIndex,
      results: g.results, handHistory: g.handHistory,
      // 观战者：单独下发，让前端能看到"自己正在观战"（与 21 点一致）
      spectators: [...this.spectators].map((sid) => {
        const u = this.userCache.get(sid);
        return { userId: sid, nickname: u?.nickname || '观战者', avatar: u?.avatar || '', chips: u?.chips || 0, connected: true, isSpectator: true };
      }),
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

  destroy() { if (this.actionTimer) clearTimeout(this.actionTimer); for (const t of this.disconnectTimers.values()) clearTimeout(t); this.disconnectTimers.clear(); }

  // ===== 游戏流程 =====
  startGame() {
    if (!this.game) return;
    const active = this.game.players.filter((p) => !p.isSpectator);
    if (active.length < 2) return;
    this.status = 'playing';
    this.game.roundNo++;
    this.game.phase = 'preflop';
    this.game.board = [];
    this.game.pot = 0;
    this.game.results = null;
    this.game.handHistory = [];
    this.game.deck = shuffle(buildDeck());
    // 庄家按钮移动到下一个活跃玩家
    this.game.dealerIndex = (this.game.dealerIndex + 1) % active.length;
    // 重置
    for (const p of this.game.players) {
      if (p.isSpectator) continue;
      p.hole = [];
      p.folded = false;
      p.allIn = false;
      p.currentBet = 0;
      p.betThisRound = 0;
      p.acted = false;
      p.lastAction = '';
    }
    // 发 2 张底牌
    for (const p of this.game.players) {
      if (p.isSpectator) continue;
      p.hole = [this.game.deck.pop()!, this.game.deck.pop()!];
    }
    // 盲注
    const activePlayers = this.activePlayers();
    const sbPlayer = activePlayers[(this.game.dealerIndex + 1) % activePlayers.length];
    const bbPlayer = activePlayers[(this.game.dealerIndex + 2) % activePlayers.length];
    if (sbPlayer) this.forceBet(sbPlayer, Math.min(this.game.smallBlind, sbPlayer.chips));
    if (bbPlayer) this.forceBet(bbPlayer, Math.min(this.game.bigBlind, bbPlayer.chips));
    this.game.currentBet = this.game.bigBlind;
    this.game.minRaise = this.game.bigBlind;
    // 第一个行动者 = 大盲下一位
    this.game.currentTurn = this.firstActor();
    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `第 ${this.game.roundNo} 局开始` });
    this.scheduleAuto();
  }

  private activePlayers(): TPlayer[] {
    return (this.game?.players || []).filter((p) => !p.isSpectator && !p.folded).sort((a, b) => a.seatIndex - b.seatIndex);
  }

  private forceBet(p: TPlayer, amount: number) {
    const pay = Math.min(amount, p.chips);
    p.chips -= pay;
    p.currentBet += pay;
    p.betThisRound += pay;
    this.game!.pot += pay;
    if (p.chips === 0) p.allIn = true;
  }

  private firstActor(): string | null {
    const active = this.activePlayers();
    if (active.length === 0) return null;
    if (this.game!.phase === 'preflop') {
      // 大盲下一位（枪口位）
      return active[(this.game!.dealerIndex + 3) % active.length]?.userId || active[0].userId;
    }
    // 翻牌后：庄家左侧第一位未弃牌
    return active[(this.game!.dealerIndex + 1) % active.length]?.userId || active[0].userId;
  }

  private scheduleAuto() {
    if (this.actionTimer) clearTimeout(this.actionTimer);
    this.actionTimer = setTimeout(() => {
      const cur = this.game!.currentTurn;
      if (cur && this.game!.phase !== 'idle' && this.game!.phase !== 'settlement') {
        this.playerAction(cur, 'check');
      }
    }, config.turnTimeoutMs);
  }

  async playerAction(userId: string, action: string, amount?: number): Promise<{ ok: boolean; reason?: string }> {
    const g = this.game!;
    if (!g || g.currentTurn !== userId) return { ok: false, reason: '还没轮到你' };
    const p = g.players.find((x) => x.userId === userId)!;
    if (!p || p.folded || p.allIn) return { ok: false, reason: '已无法行动' };
    const toCall = g.currentBet - p.betThisRound;

    if (this.actionTimer) clearTimeout(this.actionTimer);

    switch (action) {
      case 'fold':
        p.folded = true;
        p.lastAction = 'fold';
        break;
      case 'check':
        if (toCall > 0) return { ok: false, reason: '需跟注，不能过牌' };
        p.lastAction = 'check';
        p.acted = true;
        break;
      case 'call': {
        if (toCall <= 0) return { ok: false, reason: '无可跟注，请过牌' };
        const pay = Math.min(toCall, p.chips);
        p.chips -= pay;
        p.betThisRound += pay;
        p.currentBet += pay;
        g.pot += pay;
        if (p.chips === 0) p.allIn = true;
        p.lastAction = 'call';
        p.acted = true;
        break;
      }
      case 'raise': {
        const raiseTo = Number(amount);
        if (!Number.isFinite(raiseTo) || raiseTo <= g.currentBet) return { ok: false, reason: '加注额需大于当前注' };
        if (raiseTo - g.currentBet < g.minRaise && p.chips > raiseTo) return { ok: false, reason: '未达到最小加注额' };
        const need = raiseTo - p.betThisRound;
        if (need > p.chips) return { ok: false, reason: '筹码不足' };
        const minRaiseDiff = raiseTo - g.currentBet;
        p.chips -= need;
        p.betThisRound += need;
        p.currentBet += need;
        g.pot += need;
        g.minRaise = Math.max(g.minRaise, minRaiseDiff);
        g.currentBet = raiseTo;
        // 重置其他玩家 acted
        for (const q of g.players) if (!q.isSpectator && !q.folded && !q.allIn && q.userId !== userId) q.acted = false;
        if (p.chips === 0) p.allIn = true;
        p.lastAction = 'raise';
        p.acted = true;
        break;
      }
      case 'allin': {
        const all = p.chips;
        if (all <= 0) return { ok: false, reason: '无筹码可全下' };
        p.chips = 0;
        p.betThisRound += all;
        p.currentBet += all;
        g.pot += all;
        p.allIn = true;
        p.lastAction = 'allin';
        p.acted = true;
        if (p.betThisRound > g.currentBet) {
          const diff = p.betThisRound - g.currentBet;
          if (diff >= g.minRaise) g.minRaise = diff;
          g.currentBet = p.betThisRound;
          for (const q of g.players) if (!q.isSpectator && !q.folded && !q.allIn && q.userId !== userId) q.acted = false;
        }
        break;
      }
      default:
        return { ok: false, reason: '无效操作' };
    }

    await this.updateChips(p);

    // 检查本轮是否结束
    if (this.isRoundComplete()) {
      this.advanceStreet();
    } else {
      g.currentTurn = this.nextActor(userId);
      this.broadcastState();
      this.scheduleAuto();
    }
    return { ok: true };
  }

  private async updateChips(p: TPlayer) {
    await run('UPDATE users SET chips = ? WHERE id = ?', [p.chips, p.userId]);
    const u = this.userCache.get(p.userId);
    if (u) u.chips = p.chips;
  }

  private nextActor(afterUserId: string): string | null {
    const active = this.activePlayers();
    if (active.length === 0) return null;
    const canAct = active.filter((p) => !p.allIn);
    if (canAct.length === 0) return null;
    const idx = canAct.findIndex((p) => p.userId === afterUserId);
    const next = canAct[(idx + 1) % canAct.length];
    return next.userId;
  }

  // 本轮是否结束：所有未弃牌玩家都 acted 且下注一致，或只剩 1 人未弃牌
  private isRoundComplete(): boolean {
    const g = this.game!;
    const alive = this.activePlayers();
    if (alive.length <= 1) return true;
    const canAct = alive.filter((p) => !p.allIn);
    if (canAct.length === 0) return true; // 全下，直接跑牌
    const allActed = canAct.every((p) => p.acted);
    const allMatch = canAct.every((p) => p.betThisRound === g.currentBet);
    return allActed && allMatch;
  }

  private advanceStreet() {
    const g = this.game!;
    const alive = this.activePlayers();
    if (alive.length <= 1) { this.goShowdown(true); return; }

    // 重置本轮下注
    for (const p of g.players) { p.betThisRound = 0; p.acted = false; }
    g.currentBet = 0;
    g.minRaise = g.bigBlind;

    if (g.phase === 'preflop') {
      g.phase = 'flop';
      this.burnAndDeal(3);
    } else if (g.phase === 'flop') {
      g.phase = 'turn';
      this.burnAndDeal(1);
    } else if (g.phase === 'turn') {
      g.phase = 'river';
      this.burnAndDeal(1);
    } else if (g.phase === 'river') {
      this.goShowdown(false);
      return;
    }

    const canAct = alive.filter((p) => !p.allIn);
    if (canAct.length <= 1) {
      // 都全下，直接发完牌
      this.runout();
      return;
    }
    g.currentTurn = this.firstActor();
    this.broadcastState();
    this.scheduleAuto();
  }

  private burnAndDeal(n: number) {
    this.game!.deck.pop(); // 烧牌
    for (let i = 0; i < n; i++) this.game!.board.push(this.game!.deck.pop()!);
  }

  private runout() {
    // 全下后发完所有公共牌
    while (this.game!.board.length < 5) this.game!.board.push(this.game!.deck.pop()!);
    this.goShowdown(false);
  }

  private goShowdown(earlyWin: boolean) {
    const g = this.game!;
    g.phase = 'showdown';
    const alive = this.activePlayers();
    if (earlyWin && alive.length === 1) {
      // 直接赢池
      const winner = alive[0];
      const win = g.pot;
      winner.chips += win;
      this.updateChips(winner);
      g.results = [{ userId: winner.userId, nickname: winner.nickname, result: 'win', payout: win }];
      g.handHistory = [];
      g.currentTurn = null;
      this.broadcastState();
      this.broadcast('game:settlement', { results: g.results });
      this.finishRound();
      return;
    }
    // 摊牌比牌 + 边池分配
    this.settleWithSidePots();
  }

  private settleWithSidePots() {
    const g = this.game!;
    const alive = this.activePlayers();
    // 计算每个玩家的牌型
    const evals = new Map<string, { rank: number; rankName: string; tiebreak: number[] }>();
    for (const p of alive) {
      evals.set(p.userId, evaluateBestHand([...p.hole, ...g.board]));
    }
    g.handHistory = alive.map((p) => ({ userId: p.userId, nickname: p.nickname, hole: p.hole, hand: evals.get(p.userId)! }));

    // 边池分配：按投入额分层
    const contributions = alive.map((p) => ({ p, amount: p.currentBet })).sort((a, b) => a.amount - b.amount);
    const pots: { amount: number; eligible: TPlayer[] }[] = [];
    let prev = 0;
    for (const { p, amount } of contributions) {
      if (amount > prev) {
        const layerAmount = (amount - prev) * contributions.filter((c) => c.amount >= amount).length;
        const eligible = alive.filter((x) => x.currentBet >= amount);
        pots.push({ amount: layerAmount, eligible });
        prev = amount;
      }
    }

    const results: any[] = [];
    const payoutMap = new Map<string, number>();
    for (const pot of pots) {
      // 找出该池最大牌型
      let best: { rank: number; tiebreak: number[] } | null = null;
      const winners: TPlayer[] = [];
      for (const p of pot.eligible) {
        const ev = evals.get(p.userId)!;
        if (!best || compareEvaluated(ev as any, best as any) > 0) {
          best = ev as any;
          winners.length = 0;
          winners.push(p);
        } else if (compareEvaluated(ev as any, best as any) === 0) {
          winners.push(p);
        }
      }
      // 平分（余数按座位顺时针）
      const share = Math.floor(pot.amount / winners.length);
      let remainder = pot.amount - share * winners.length;
      const sortedWinners = [...winners].sort((a, b) => a.seatIndex - b.seatIndex);
      for (const w of sortedWinners) {
        let win = share;
        if (remainder > 0) { win += 1; remainder--; }
        w.chips += win;
        payoutMap.set(w.userId, (payoutMap.get(w.userId) || 0) + win);
        this.updateChips(w);
      }
    }

    for (const p of alive) {
      const won = payoutMap.get(p.userId) || 0;
      const net = won - p.currentBet;
      results.push({ userId: p.userId, nickname: p.nickname, result: net > 0 ? 'win' : net < 0 ? 'lose' : 'push', payout: net, hand: evals.get(p.userId) });
    }
    g.results = results;
    g.currentTurn = null;
    this.broadcastState();
    this.broadcast('game:settlement', { results, handHistory: g.handHistory });

    // 记录战绩
    this.recordHistory(results);
    this.finishRound();
  }

  private async recordHistory(results: any[]) {
    for (const r of results) {
      const isWin = r.payout > 0 ? 1 : 0;
      const isLose = r.payout < 0 ? 1 : 0;
      await run(
        'UPDATE users SET total_games = total_games + 1, total_wins = total_wins + ?, total_losses = total_losses + ?, total_bet = total_bet + ? WHERE id = ?',
        [isWin, isLose, Math.abs(r.payout), r.userId]
      );
    }
  }

  private finishRound() {
    setTimeout(() => {
      // 回到等待，房主可开始下一局
      this.game!.phase = 'idle';
      this.game!.results = null;
      // 移除破产玩家（筹码为 0）
      this.game!.players = this.game!.players.filter((p) => p.isSpectator || p.chips > 0);
      this.status = 'waiting';
      this.broadcastState();
      this.broadcast('system:message', { type: 'info', content: '本局结束，等待开始下一局' });
    }, 6000);
  }
}
