// 《冰冷的她醒来之前》(Embalming Girl) 房间引擎
// 规则逻辑与渲染严格分离；本类只负责状态机与判定，不含任何渲染。
// 复用原服务器 socket/数据库体系，不另建账号。

import { Server } from 'socket.io';
import { newId, run } from '../db/db.js';
import {
  RoleId, RoleDef, ROLES, getRoleDef, getPlayerConfig, buildDeck,
  judgeEndgame, suspicionScore, canPlayActively, Faction,
} from './rules/embalming.js';

interface UserInfo {
  id: string;
  nickname: string;
  avatar: string;
  chips: number;
}

// 一张牌（在玩家手牌/调和区/怀疑区/已使用区）
interface Card {
  uid: string;          // 唯一 id（同一角色可能有多张）
  role: RoleId;
  faceUp: boolean;      // 是否正面朝上（已发动/已使用）
}

// 玩家座位
interface Seat {
  userId: string;
  nickname: string;
  avatar: string;
  chips: number;
  connected: boolean;
  hand: Card[];             // 手牌
  locked: boolean;          // 手牌剩1张即锁定
  faceUpInfected?: boolean; // 感染者牌正面朝上摆在自己面前（特殊状态）
}

export class EmbalmingRoom {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished' = 'waiting';
  gameType: string = 'embalming';
  minBet: number;
  maxBet: number;
  maxPlayers: number;
  isPrivate: boolean;
  password: string;
  allowSpectate: boolean = true;

  seats: Seat[] = [];
  reconcileZone: Card[] = [];     // 调和区（背面调和的牌）
  usedZone: Card[] = [];          // 已使用区（正面发动的牌）
  suspicion: Map<string, Card[]> = new Map(); // userId -> 该玩家面前的怀疑牌
  currentTurn: number = -1;       // 当前行动玩家索引
  turnOrder: string[] = [];       // 行动顺序（userId）
  result: string = '';            // 对局结果
  winnerFaction: string = '';

  private socketIds = new Map<string, string>();
  private spectators = new Map<string, UserInfo>();
  private userCache = new Map<string, UserInfo>();
  private nextCardUid = 0;

  constructor(opts: {
    id: string; code: string; name: string; hostId: string;
    minBet: number; maxBet: number; maxPlayers: number;
    isPrivate: boolean; password: string; allowSpectate?: boolean;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name;
    this.hostId = opts.hostId;
    this.minBet = opts.minBet;
    this.maxBet = opts.maxBet;
    this.maxPlayers = Math.min(6, Math.max(3, opts.maxPlayers));
    this.isPrivate = opts.isPrivate;
    this.password = opts.password;
    this.allowSpectate = opts.allowSpectate ?? true;
  }

  get io(): Server { return (globalThis as any).__io as Server; }

  setUserCache(user: UserInfo) { this.userCache.set(user.id, user); }

  getPlayers(): any[] {
    const list = this.seats.map((s) => ({
      userId: s.userId, nickname: s.nickname, avatar: s.avatar,
      chips: s.chips, connected: s.connected, isSpectator: false,
      handCount: s.hand.length, locked: s.locked,
    }));
    for (const [userId, u] of this.spectators) {
      list.push({ userId, nickname: u.nickname, avatar: u.avatar, chips: u.chips, connected: true, isSpectator: true, handCount: 0, locked: false });
    }
    return list;
  }

  // 加入房间/入座/观战
  addPlayer(user: UserInfo, socketId: string, asSpectator = false): { ok: boolean; reason?: string } {
    this.userCache.set(user.id, user);
    this.socketIds.set(user.id, socketId);

    const seat = this.seats.find((s) => s.userId === user.id);
    if (seat) { seat.connected = true; return { ok: true }; }
    if (this.spectators.has(user.id)) this.spectators.delete(user.id);

    if (asSpectator) {
      if (!this.allowSpectate) return { ok: false, reason: '该房间不允许观战' };
      this.spectators.set(user.id, user);
      return { ok: true };
    }

    if (this.status === 'playing') {
      if (this.allowSpectate) { this.spectators.set(user.id, user); return { ok: true }; }
      return { ok: false, reason: '对局已开始，不能加入' };
    }

    if (this.seats.length >= this.maxPlayers) {
      return { ok: false, reason: '房间已满' };
    }

    this.seats.push({
      userId: user.id, nickname: user.nickname, avatar: user.avatar,
      chips: user.chips, connected: true, hand: [], locked: false,
    });
    return { ok: true };
  }

  removePlayer(userId: string) {
    this.socketIds.delete(userId);
    this.spectators.delete(userId);
    const seat = this.seats.find((s) => s.userId === userId);
    if (seat) {
      seat.connected = false;
      if (this.status === 'waiting') {
        this.seats = this.seats.filter((s) => s.userId !== userId);
      }
    }
  }

  reconnect(userId: string, socketId: string): boolean {
    this.socketIds.set(userId, socketId);
    const seat = this.seats.find((s) => s.userId === userId);
    if (seat) { seat.connected = true; return true; }
    if (this.spectators.has(userId)) return true;
    return false;
  }

  // ===== 开始游戏 =====
  startGame(): { ok: boolean; reason?: string } {
    if (this.status !== 'waiting') return { ok: false, reason: '对局已开始' };
    const playerCount = this.seats.length;
    if (playerCount < 3 || playerCount > 6) return { ok: false, reason: '需要 3-6 名玩家' };

    // 构建并洗牌
    const deck = buildDeck(playerCount);
    const shuffled = shuffleCards(deck);

    // 均分手牌
    const perPlayer = Math.floor(shuffled.length / playerCount);
    const handCards = shuffled.map((role) => ({ uid: this.genUid(), role, faceUp: false }));

    this.seats.forEach((seat, i) => {
      seat.hand = handCards.slice(i * perPlayer, (i + 1) * perPlayer);
      seat.locked = false;
    });

    // 剩余牌（均分后可能有余数）丢弃或忽略——按规则均分，余数不放
    this.reconcileZone = [];
    this.usedZone = [];
    this.suspicion.clear();

    // 持学生会长者先手
    const presidentIdx = this.seats.findIndex((s) => s.hand.some((c) => c.role === 'president'));
    this.currentTurn = presidentIdx >= 0 ? presidentIdx : 0;

    this.status = 'playing';
    this.result = '';
    this.winnerFaction = '';
    this.turnOrder = this.seats.map((s) => s.userId);

    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `对局开始，${playerCount} 人，目标值 ${getPlayerConfig(playerCount).target}` });
    return { ok: true };
  }

  private genUid(): string { return `c${++this.nextCardUid}`; }

  // ===== 玩家行动（三选一） =====
  // action: 'activate'(正面发动能力) | 'reconcile'(背面防腐调和) | 'suspect'(背面怀疑他人)
  doAction(userId: string, action: 'activate' | 'reconcile' | 'suspect', params: any): { ok: boolean; reason?: string } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    const idx = this.seats.findIndex((s) => s.userId === userId);
    if (idx < 0) return { ok: false, reason: '你未入座' };
    if (this.currentTurn !== idx) return { ok: false, reason: '还没轮到你' };
    const seat = this.seats[idx];
    if (seat.locked) return { ok: false, reason: '你已锁定身份，不能行动' };

    const cardUid = params?.cardUid;
    const card = seat.hand.find((c) => c.uid === cardUid);
    if (!card) return { ok: false, reason: '手牌不存在' };

    if (action === 'activate') {
      // 铁律：犯人不能主动打出
      if (!canPlayActively(card.role)) {
        return { ok: false, reason: '犯人牌不能主动打出' };
      }
      return this.handleActivate(seat, card, params);
    } else if (action === 'reconcile') {
      return this.handleReconcile(seat, card);
    } else if (action === 'suspect') {
      const targetId = params?.targetId;
      if (!targetId || targetId === userId) return { ok: false, reason: '请选择怀疑目标' };
      return this.handleSuspect(seat, card, targetId);
    }
    return { ok: false, reason: '无效操作' };
  }

  // 正面发动能力（不同角色不同效果）
  private handleActivate(seat: Seat, card: Card, params: any): { ok: boolean; reason?: string } {
    const role = card.role;
    // 特殊：学生会长无主动技能，正面打出等于普通调和？按规则"无主动技能"，正面打出发动的是其调和效果
    switch (role) {
      case 'monitor': { // 班长：互换手牌
        const targetId = params?.targetId;
        const target = this.seats.find((s) => s.userId === targetId);
        if (!target) return { ok: false, reason: '目标玩家不存在' };
        const myCardUid = params?.myCardUid;
        const targetCardUid = params?.targetCardUid;
        const mc = seat.hand.find((c) => c.uid === myCardUid);
        const tc = target.hand.find((c) => c.uid === targetCardUid);
        if (!mc || !tc) return { ok: false, reason: '交换的牌不存在' };
        // 已锁定玩家不能参与换牌
        if (seat.locked || target.locked) return { ok: false, reason: '锁定玩家不能换牌' };
        // 交换
        const mi = seat.hand.indexOf(mc); const ti = target.hand.indexOf(tc);
        seat.hand[mi] = tc; target.hand[ti] = mc;
        this.moveToUsed(card, seat);
        this.checkLock(seat); this.checkLock(target);
        this.advanceTurn();
        return { ok: true };
      }
      case 'honor': { // 优等生：查看犯人（伸舌）
        // 前端提示所有其他玩家闭眼，犯人伸舌。这里只记录，实际交互由前端处理。
        this.moveToUsed(card, seat);
        this.advanceTurn();
        return { ok: true, reason: '优等生发动：请犯人伸舌' };
      }
      case 'discipline': { // 风纪委员：查看某人全部手牌
        const targetId = params?.targetId;
        const target = this.seats.find((s) => s.userId === targetId);
        if (!target) return { ok: false, reason: '目标玩家不存在' };
        // 前端展示 target.hand（只给发动者看），这里广播一个私有事件
        this.emitToUser(seat.userId, 'embalming:peek', { targetId, cards: target.hand.map((c) => c.role) });
        this.moveToUsed(card, seat);
        this.advanceTurn();
        return { ok: true };
      }
      case 'health': { // 保健委员：夺走1张已使用的牌
        const targetUid = params?.targetUid;
        const uc = this.usedZone.find((c) => c.uid === targetUid);
        if (!uc) return { ok: false, reason: '没有可夺走的牌' };
        this.usedZone = this.usedZone.filter((c) => c.uid !== targetUid);
        seat.hand.push(uc); // 夺走的牌加入手牌（正面状态保持）
        this.moveToUsed(card, seat);
        this.checkLock(seat);
        this.advanceTurn();
        return { ok: true };
      }
      case 'librarian': { // 图书委员：查看调和区
        this.emitToUser(seat.userId, 'embalming:peekReconcile', { cards: this.reconcileZone.map((c) => c.role) });
        this.moveToUsed(card, seat);
        this.advanceTurn();
        return { ok: true };
      }
      case 'lady': { // 大小姐：随机抽1玩家1张手牌，返还自己1张
        const targetId = params?.targetId;
        const target = this.seats.find((s) => s.userId === targetId);
        if (!target) return { ok: false, reason: '目标玩家不存在' };
        if (target.hand.length === 0) return { ok: false, reason: '目标没有手牌' };
        if (target.locked) return { ok: false, reason: '锁定玩家不能被抽牌' };
        // 随机抽一张
        const ri = Math.floor(Math.random() * target.hand.length);
        const drawn = target.hand.splice(ri, 1)[0];
        seat.hand.push(drawn);
        // 返还自己一张（随机选）
        const gi = Math.floor(Math.random() * seat.hand.length);
        const give = seat.hand.splice(gi, 1)[0];
        target.hand.push(give);
        this.moveToUsed(card, seat);
        this.checkLock(seat); this.checkLock(target);
        this.advanceTurn();
        return { ok: true };
      }
      case 'newspaper': { // 新闻部：所有人传1张手牌给左手（剩1张者跳过）
        this.transferAllLeft(seat, card);
        this.advanceTurn();
        return { ok: true };
      }
      case 'goHome': { // 归宅部：交换手牌与调和区
        const reconcileUid = params?.reconcileUid;
        const rc = this.reconcileZone.find((c) => c.uid === reconcileUid);
        if (!rc) return { ok: false, reason: '调和区没有该牌' };
        const handUid = params?.handUid;
        const hc = seat.hand.find((c) => c.uid === handUid);
        if (!hc) return { ok: false, reason: '手牌不存在' };
        // 交换
        const ri = this.reconcileZone.indexOf(rc);
        const hi = seat.hand.indexOf(hc);
        this.reconcileZone[ri] = hc;
        seat.hand[hi] = rc;
        this.moveToUsed(card, seat);
        this.checkLock(seat);
        this.advanceTurn();
        return { ok: true };
      }
      case 'accomplice': { // 共犯：移动1张怀疑牌到另一玩家面前
        const fromId = params?.fromId;
        const toId = params?.toId;
        const susUid = params?.susUid;
        const fromSus = this.suspicion.get(fromId) || [];
        const sc = fromSus.find((c) => c.uid === susUid);
        if (!sc) return { ok: false, reason: '怀疑牌不存在' };
        this.suspicion.set(fromId, fromSus.filter((c) => c.uid !== susUid));
        const toSus = this.suspicion.get(toId) || [];
        toSus.push(sc);
        this.suspicion.set(toId, toSus);
        this.moveToUsed(card, seat);
        this.advanceTurn();
        return { ok: true };
      }
      default: {
        // 其他角色（学生会长/外星人/感染者/犯人正面打出无特殊能力）
        // 学生会长/外星人/感染者 正面打出：按规则无主动技能，正面打出视为加入调和区（防腐调和）
        // 但注意：外星人/感染者/犯人正面打出的语义需按规则书。这里保守处理：加入已使用区，不做调和。
        this.moveToUsed(card, seat);
        this.advanceTurn();
        return { ok: true };
      }
    }
  }

  // 背面防腐调和
  private handleReconcile(seat: Seat, card: Card): { ok: boolean; reason?: string } {
    this.removeFromHand(seat, card);
    this.reconcileZone.push({ ...card, faceUp: false });
    this.checkLock(seat);
    // 调和后检查终局
    this.advanceTurn();
    return { ok: true };
  }

  // 背面怀疑他人
  private handleSuspect(seat: Seat, card: Card, targetId: string): { ok: boolean; reason?: string } {
    this.removeFromHand(seat, card);
    const sus = this.suspicion.get(targetId) || [];
    sus.push({ ...card, faceUp: false });
    this.suspicion.set(targetId, sus);
    this.checkLock(seat);
    this.advanceTurn();
    return { ok: true };
  }

  // 新闻部：所有人传1张手牌给左手（剩1张者跳过）
  private transferAllLeft(seat: Seat, card: Card) {
    const order = this.seats;
    // 每个未锁定玩家（手牌>1）选1张传给左手（下一个玩家）
    // 简化：每人均传最右边（或随机）一张
    const giveMap = new Map<string, Card>();
    for (const s of order) {
      if (s.locked || s.hand.length <= 1) continue; // 锁定/剩1张跳过
      const gi = Math.floor(Math.random() * s.hand.length);
      const g = s.hand.splice(gi, 1)[0];
      giveMap.set(s.userId, g);
    }
    // 传给左手（index+1）
    const arr = order.map((s) => s.userId);
    for (let i = 0; i < arr.length; i++) {
      const giver = arr[i];
      const g = giveMap.get(giver);
      if (!g) continue;
      const receiverId = arr[(i + 1) % arr.length];
      const receiver = this.seats.find((s) => s.userId === receiverId);
      if (receiver) receiver.hand.push(g);
    }
    this.moveToUsed(card, seat);
    for (const s of order) this.checkLock(s);
  }

  private moveToUsed(card: Card, seat: Seat) {
    this.removeFromHand(seat, card);
    this.usedZone.push({ ...card, faceUp: true });
    this.checkLock(seat);
  }

  private removeFromHand(seat: Seat, card: Card) {
    seat.hand = seat.hand.filter((c) => c.uid !== card.uid);
  }

  private checkLock(seat: Seat) {
    if (seat.hand.length <= 1) seat.locked = true;
  }

  private advanceTurn() {
    // 检查终局
    const end = this.judge();
    if (end.over) {
      this.finishGame(end.winner!);
      return;
    }
    // 下一位未锁定玩家
    const n = this.seats.length;
    let next = this.currentTurn;
    for (let i = 0; i < n; i++) {
      next = (next + 1) % n;
      const s = this.seats[next];
      if (!s.locked && s.hand.length > 0) { this.currentTurn = next; break; }
    }
    // 若无人可行动，检查终局
    const cur = this.seats[this.currentTurn];
    if (!cur || cur.locked || cur.hand.length === 0) {
      const end2 = this.judge();
      if (end2.over) { this.finishGame(end2.winner!); return; }
    }
    this.broadcastState();
  }

  // ===== 终局判定（严格按优先级） =====
  private judge(): { over: boolean; winner: string | null } {
    const cfg = getPlayerConfig(this.seats.length);
    const target = cfg.target;

    // A. 调和值 = 调和区所有牌 MP 之和
    let reconcileValue = 0;
    for (const c of this.reconcileZone) reconcileValue += getRoleDef(c.role).mp;

    // B. 每人怀疑值（负分归0）
    let alienImprisoned = false;
    let criminalImprisoned = false;
    let maxSuspicion = -1;
    let suspicionTie = false;
    let imprisonedUserId = '';
    for (const s of this.seats) {
      const susCards = this.suspicion.get(s.userId) || [];
      let sum = 0;
      for (const c of susCards) sum += getRoleDef(c.role).mp;
      const score = suspicionScore(sum);
      if (score > maxSuspicion) { maxSuspicion = score; suspicionTie = false; imprisonedUserId = s.userId; }
      else if (score === maxSuspicion && score > 0) { suspicionTie = true; }
    }
    // 全员同分则无人监禁
    if (suspicionTie) imprisonedUserId = '';

    // 判断外星人/犯人是否被监禁
    if (imprisonedUserId) {
      const imp = this.seats.find((s) => s.userId === imprisonedUserId);
      if (imp) {
        const hasAlien = imp.hand.some((c) => c.role === 'alien') || this.hasFaceUpRole(imp, 'alien');
        const hasCriminal = imp.hand.some((c) => c.role === 'criminal') || this.hasFaceUpRole(imp, 'criminal');
        if (hasAlien) alienImprisoned = true;
        if (hasCriminal) criminalImprisoned = true;
      }
    } else {
      // 无人被监禁 → 犯人未被监禁
      criminalImprisoned = false;
    }

    // 感染者调和失败？
    let infectedFailed = false;
    const hasInfected = this.seats.some((s) => s.hand.some((c) => c.role === 'infected'));
    if (hasInfected && reconcileValue < target) infectedFailed = true;

    // 调和成功？
    const reconcileSuccess = reconcileValue >= target;

    // 归宅部是否存在
    const goHomePresent = this.seats.some((s) => s.hand.some((c) => c.role === 'goHome'));

    return judgeEndgame({
      alienImprisoned,
      infectedFailed,
      criminalImprisoned,
      reconcileSuccess,
      goHomePresent,
    });
  }

  private hasFaceUpRole(seat: Seat, role: RoleId): boolean {
    return seat.hand.some((c) => c.role === role && c.faceUp);
  }

  private finishGame(winner: string) {
    this.status = 'finished';
    this.winnerFaction = winner;
    this.result = winner;
    // 筹码结算：这里简化，胜者获得奖池（后续可扩展）
    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `对局结束：${this.formatWinner(winner)}` });
  }

  private formatWinner(winner: string): string {
    const map: Record<string, string> = {
      alien: '外星人', infected: '感染者', criminal: '犯人/共犯',
      student: '学生阵营', goHome: '归宅部', draw: '同归于尽',
    };
    return map[winner] || winner;
  }

  // ===== 状态广播 =====
  getPublicState(): any {
    const mySeats = this.seats.map((s) => ({
      userId: s.userId, nickname: s.nickname, avatar: s.avatar, chips: s.chips,
      connected: s.connected, handCount: s.hand.length, locked: s.locked,
      // 手牌只返回自己的（隐私），前端按 userId 过滤
      hand: s.hand,
    }));
    return {
      roomId: this.id, hostId: this.hostId, gameType: this.gameType,
      gameName: '冰冷的她醒来之前',
      status: this.status,
      players: mySeats,
      reconcileZone: this.reconcileZone.map((c) => c.role),
      reconcileCount: this.reconcileZone.length,
      usedZoneCount: this.usedZone.length,
      suspicion: Object.fromEntries([...this.suspicion.entries()].map(([k, v]) => [k, v.length])),
      currentTurn: this.currentTurn >= 0 ? this.seats[this.currentTurn]?.userId : null,
      result: this.result,
      winnerFaction: this.winnerFaction,
      target: this.seats.length >= 3 ? getPlayerConfig(this.seats.length).target : null,
    };
  }

  // 给指定玩家看的完整状态（含自己的手牌、可看的目标牌）
  getPrivateState(userId: string): any {
    const pub = this.getPublicState();
    return pub;
  }

  broadcastState() {
    this.io.to(this.id).emit('embalming:state', this.getPublicState());
    // 也广播私有状态（每个玩家看自己的手牌）
    for (const s of this.seats) {
      if (!s.connected) continue;
      const sid = this.socketIds.get(s.userId);
      if (sid) {
        this.io.to(sid).emit('embalming:private', {
          userId: s.userId,
          hand: s.hand, // 自己的手牌（含角色）
          locked: s.locked,
        });
      }
    }
  }

  broadcast(event: string, data: any) {
    this.io.to(this.id).emit(event, data);
  }

  private emitToUser(userId: string, event: string, data: any) {
    const sid = this.socketIds.get(userId);
    if (sid) this.io.to(sid).emit(event, data);
  }

  async sendChat(userId: string, content: string, type = 'text') {
    const seat = this.seats.find((s) => s.userId === userId);
    const spec = this.spectators.get(userId);
    const user = this.userCache.get(userId);
    const nickname = seat?.nickname || spec?.nickname || user?.nickname || '未知';
    const msg = { id: newId('m_'), roomId: this.id, userId, nickname, avatar: seat?.avatar || '', content, type, createdAt: new Date().toISOString() };
    await run('INSERT INTO chat_messages (id, room_id, user_id, nickname, avatar, content, type) VALUES (?,?,?,?,?,?,?)',
      [msg.id, msg.roomId, msg.userId, msg.nickname, msg.avatar, msg.content, msg.type]);
    this.broadcast('chat:message', msg);
  }

  destroy() {}
}

function shuffleCards<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
