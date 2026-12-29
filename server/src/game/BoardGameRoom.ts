// 通用棋类房间引擎
// 抽象座位管理、观战、回合状态机、落子校验、胜负判定、断线重连、棋谱记录、下注结算。
// 具体规则由 IRulePlugin 插件实现（中国象棋/国际象棋/五子棋），本类不写死任何棋种规则。

import { Server } from 'socket.io';
import { newId, get, all, run, transaction } from '../db/db.js';
import { IRulePlugin, BoardState, Move } from './rules/IRulePlugin.js';

interface UserInfo {
  id: string;
  nickname: string;
  avatar: string;
  chips: number;
}

interface Seat {
  side: string;              // 'red' | 'black'（规则插件 sides 的第一/第二方）
  userId: string;
  nickname: string;
  avatar: string;
  chips: number;
  connected: boolean;
  betAgreed: boolean;        // 是否已确认下注金额
  ready: boolean;            // 是否已就绪
}

interface BetProposal {
  amount: number;            // 当前提议的底注
  proposedBy: string;        // 谁提议的
}

export class BoardGameRoom {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished' = 'waiting';
  gameType: string = 'xiangqi';
  minBet: number;
  maxBet: number;
  maxPlayers: number = 2;
  isPrivate: boolean;
  password: string;
  allowSpectate: boolean = true;
  chipThreshold: number = 0;   // 入座筹码门槛（低于不能入座，不实际扣费）

  rule: IRulePlugin;
  board: BoardState = [];
  turn: string = '';           // 当前轮到哪方（'red'/'black'）
  moveHistory: Move[] = [];
  seats: Seat[] = [];          // 两个座位
  private socketIds = new Map<string, string>();       // userId -> socketId
  private spectators = new Map<string, UserInfo>();     // userId -> 观战者信息
  private userCache = new Map<string, UserInfo>();
  private betProposal: BetProposal | null = null;
  private betAmount = 0;       // 已锁定的底注
  private result: string = ''; // 对局结果
  // 断线座位延迟清理：等待阶段断线不立即清空座位，给瞬断重连留时间
  private pendingSeatClear = new Map<string, NodeJS.Timeout>();
  // 对局中断线宽限期：30 秒内重连取消惩罚，超时才执行断线补偿
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private static readonly DISCONNECT_GRACE_MS = 30000;

  constructor(opts: {
    id: string; code: string; name: string; hostId: string;
    minBet: number; maxBet: number; maxPlayers: number;
    isPrivate: boolean; password: string;
    rule: IRulePlugin; allowSpectate?: boolean; chipThreshold?: number;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name;
    this.hostId = opts.hostId;
    this.minBet = opts.minBet;
    this.maxBet = opts.maxBet;
    this.maxPlayers = 2;
    this.isPrivate = opts.isPrivate;
    this.password = opts.password;
    this.rule = opts.rule;
    this.gameType = opts.rule.type;
    this.allowSpectate = opts.allowSpectate ?? true;
    this.chipThreshold = opts.chipThreshold ?? 0;
    this.board = this.rule.initialBoard();
    // 初始化两个座位（空）
    this.seats = this.rule.sides.map((side) => ({
      side, userId: '', nickname: '', avatar: '', chips: 0, connected: false, betAgreed: false, ready: false,
    }));
  }

  get io(): Server {
    return (globalThis as any).__io as Server;
  }

  private get onlineSeatCount(): number {
    return this.seats.filter((s) => s.userId && s.connected !== false).length;
  }

  // ===== 房间管理 =====

  setUserCache(user: UserInfo) {
    this.userCache.set(user.id, user);
  }

  getPlayers(): any[] {
    const list: any[] = [];
    for (const s of this.seats) {
      if (s.userId) {
        list.push({ userId: s.userId, nickname: s.nickname, avatar: s.avatar, side: s.side, chips: s.chips, connected: s.connected, isSpectator: false });
      }
    }
    for (const [userId, u] of this.spectators) {
      list.push({ userId, nickname: u.nickname, avatar: u.avatar, side: '', chips: u.chips, connected: true, isSpectator: true });
    }
    return list;
  }

  // 加入房间/入座/观战
  addPlayer(user: UserInfo, socketId: string, asSpectator = false): { ok: boolean; reason?: string } {
    this.userCache.set(user.id, user);
    this.socketIds.set(user.id, socketId);

    // 已在对战座位？
    const seat = this.seats.find((s) => s.userId === user.id);
    if (seat) {
      seat.connected = true;
      this.spectators.delete(user.id);
      return { ok: true };
    }
    // 已在观战？
    if (this.spectators.has(user.id)) {
      this.spectators.delete(user.id);
    }

    if (!asSpectator) {
      // 检查筹码门槛
      if (this.chipThreshold > 0 && user.chips < this.chipThreshold) {
        return { ok: false, reason: `筹码不足，入座需至少 ${this.chipThreshold} 筹码` };
      }
      // 找空座位
      const emptySeat = this.seats.find((s) => !s.userId);
      if (!emptySeat) {
        // 满员：转观战
        if (this.allowSpectate) {
          this.spectators.set(user.id, user);
          return { ok: true };
        }
        return { ok: false, reason: '房间已满' };
      }
      emptySeat.userId = user.id;
      emptySeat.nickname = user.nickname;
      emptySeat.avatar = user.avatar;
      emptySeat.chips = user.chips;
      emptySeat.connected = true;
      emptySeat.betAgreed = false;
      emptySeat.ready = true;
      return { ok: true };
    } else {
      // 观战
      if (!this.allowSpectate) return { ok: false, reason: '该房间不允许观战' };
      this.spectators.set(user.id, user);
      return { ok: true };
    }
  }

  removePlayer(userId: string) {
    this.socketIds.delete(userId);
    this.spectators.delete(userId);
    const seat = this.seats.find((s) => s.userId === userId);
    if (seat) {
      seat.connected = false;
      if (this.status === 'playing' && this.turn === seat.side) {
        // 对局中断线：进入 30 秒宽限期，重连则继续，超时才扣 1000 赔偿对手 + 判负
        this.scheduleDisconnectPenalty(seat);
      } else if (this.status === 'waiting') {
        // 等待阶段断线：保留座位，延迟 30 秒再清空，给瞬断重连留时间
        // （避免网络抖动导致玩家被立即踢出座位）
        const existing = this.pendingSeatClear.get(userId);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          const s = this.seats.find((x) => x.userId === userId);
          // 若该座位仍处于断线状态，才清空
          if (s && s.connected === false && this.status === 'waiting') {
            this.clearSeat(s);
            this.broadcastState();
            this.broadcast('system:message', { type: 'info', content: `${s.nickname || '玩家'} 离开房间` });
          }
          this.pendingSeatClear.delete(userId);
        }, 30000);
        this.pendingSeatClear.set(userId, timer);
      }
    }
  }

  // 对局中断线宽限期：30 秒内重连则取消惩罚，超时才执行断线补偿
  private scheduleDisconnectPenalty(seat: Seat) {
    const userId = seat.userId;
    const existing = this.disconnectTimers.get(userId);
    if (existing) clearTimeout(existing);
    this.broadcast('system:message', { type: 'warning', content: `${seat.nickname || '玩家'} 断线，30 秒内可重连…` });
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(userId);
      const s = this.seats.find((x) => x.userId === userId);
      // 仍处于断线状态且对局进行中，才执行补偿
      if (s && s.connected === false && this.status === 'playing') {
        this.handleDisconnectPenalty(s);
      }
    }, BoardGameRoom.DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(userId, timer);
  }

  private clearSeat(seat: Seat) {
    seat.userId = '';
    seat.nickname = '';
    seat.avatar = '';
    seat.chips = 0;
    seat.connected = false;
    seat.betAgreed = false;
    seat.ready = false;
  }

  reconnect(userId: string, socketId: string): boolean {
    this.socketIds.set(userId, socketId);
    // 取消该用户的延迟清座位定时器（重连成功）
    const pending = this.pendingSeatClear.get(userId);
    if (pending) {
      clearTimeout(pending);
      this.pendingSeatClear.delete(userId);
    }
    // 取消对局中断线宽限定时器（重连成功）
    const dt = this.disconnectTimers.get(userId);
    if (dt) {
      clearTimeout(dt);
      this.disconnectTimers.delete(userId);
    }
    const seat = this.seats.find((s) => s.userId === userId);
    if (seat) {
      seat.connected = true;
      return true;
    }
    if (this.spectators.has(userId)) return true;
    return false;
  }

  // ===== 下注协商 =====

  proposeBet(userId: string, amount: number): { ok: boolean; reason?: string } {
    if (this.status !== 'waiting') return { ok: false, reason: '对局已开始，不能改下注' };
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, reason: '你未入座' };
    const n = Math.floor(amount);
    if (n < 0) return { ok: false, reason: '下注不能为负' };
    this.betProposal = { amount: n, proposedBy: userId };
    // 清空双方确认状态，提议者默认同意自己的提议
    for (const s of this.seats) s.betAgreed = (s.userId === userId);
    this.broadcastState();
    return { ok: true };
  }

  async agreeBet(userId: string): Promise<{ ok: boolean; reason?: string }> {
    if (!this.betProposal) return { ok: false, reason: '尚未提出下注' };
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, reason: '你未入座' };
    seat.betAgreed = true;
    // 双方都同意且两个座位都有人 → 开局（await 等待扣费/开局完成，保证状态一致）
    if (this.seats.every((s) => s.userId && s.betAgreed)) {
      await this.startGame();
      return { ok: true };
    }
    this.broadcastState();
    return { ok: true };
  }

  // 开始对局：扣双方底注
  private async startGame() {
    if (this.status !== 'waiting') return;
    const amount = this.betProposal?.amount ?? 0;
    this.betAmount = amount;
    // 扣费（事务）
    if (amount > 0) {
      try {
        await transaction(async () => {
          for (const s of this.seats) {
            if (!s.userId) continue;
            const user = await get<any>('SELECT chips FROM users WHERE id = ?', [s.userId]);
            if (user.chips < amount) {
              const err: any = new Error('筹码不足'); err.code = 'INSUFFICIENT'; throw err;
            }
            const upd = await run('UPDATE users SET chips = chips - ? WHERE id = ? AND chips >= ?', [amount, s.userId, amount]);
            if (!upd || upd.changes === 0) { const err: any = new Error('筹码不足'); err.code = 'INSUFFICIENT'; throw err; }
          }
        });
      } catch (e: any) {
        if (e.code === 'INSUFFICIENT') {
          this.broadcast('system:message', { type: 'error', content: '有玩家筹码不足，无法开局' });
          for (const s of this.seats) s.betAgreed = false;
          this.broadcastState();
          return;
        }
      }
    }
    this.status = 'playing';
    this.turn = this.rule.sides[0]; // 红方先行
    this.board = this.rule.initialBoard();
    this.moveHistory = [];
    this.result = '';
    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `对局开始，底注 ${amount} 筹码，${this.turn === 'red' ? '红方' : '黑方'}先行` });
  }

  // ===== 落子 =====

  // 获取某棋子的合法落点（供前端显示绿点提示）
  getLegalMoves(userId: string, from: { row: number; col: number }): { ok: boolean; reason?: string; moves?: { row: number; col: number }[] } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, reason: '观战者或未入座，不能查看' };
    if (seat.side !== this.turn) return { ok: false, reason: '还没轮到你走' };
    const piece = this.board[from.row]?.[from.col];
    if (!piece || piece.side !== this.turn) return { ok: false, reason: '不是你的棋子' };
    if (this.rule.legalMoves) {
      const moves = this.rule.legalMoves(this.board, from, this.turn);
      return { ok: true, moves };
    }
    // 兜底：全盘暴力计算
    const moves: { row: number; col: number }[] = [];
    for (let r = 0; r < this.rule.rows; r++) {
      for (let c = 0; c < this.rule.cols; c++) {
        const move: Move = { from, to: { row: r, col: c }, side: this.turn };
        if (this.rule.validateMove(this.board, move, this.turn).ok) moves.push({ row: r, col: c });
      }
    }
    return { ok: true, moves };
  }

  makeMove(userId: string, from: { row: number; col: number }, to: { row: number; col: number }): { ok: boolean; reason?: string; captured?: boolean; isCheck?: boolean; over?: boolean } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, reason: '观战者或未入座，不能落子' };
    if (seat.side !== this.turn) return { ok: false, reason: '还没轮到你走' };

    const move: Move = { from, to, side: this.turn };
    const check = this.rule.validateMove(this.board, move, this.turn);
    if (!check.ok) return { ok: false, reason: check.reason || '非法走子' };

    // 应用走子
    this.board = this.rule.applyMove(this.board, move);
    this.moveHistory.push(move);

    // 记录棋谱（异步持久化）
    this.persistMove(move).catch(() => {});

    // 判断终局
    const nextTurn = this.turn === 'red' ? 'black' : 'red';
    const over = this.rule.checkGameOver(this.board, this.moveHistory, nextTurn);
    const captured = !!move.captured;
    const isCheck = !over.over && this.rule.isInCheck ? this.rule.isInCheck(this.board, nextTurn) : false;
    if (over.over) {
      this.finishGame(over.result || 'draw');
    } else {
      this.turn = nextTurn;
      this.broadcastState();
    }
    return { ok: true, captured, isCheck, over: over.over };
  }

  private async persistMove(move: Move) {
    await run(
      'INSERT INTO board_game_moves (id, room_id, round_no, player_id, side, from_row, from_col, to_row, to_col, captured, move_time) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [newId('bm_'), this.id, 1, '', move.side, move.from.row, move.from.col, move.to.row, move.to.col, move.captured || '', new Date().toISOString()]
    );
  }

  // ===== 认输/求和/超时/终止 =====

  resign(userId: string): { ok: boolean; reason?: string } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    const seat = this.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, reason: '观战者不能认输' };
    const winner = seat.side === 'red' ? 'black' : 'red';
    this.finishGame(`${winner}_win`, '认输');
    return { ok: true };
  }

  offerDraw(userId: string): { ok: boolean; reason?: string } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    // 简化：单方求和即判和（更严格应需双方同意，这里先做单方求和）
    this.finishGame('draw', '求和');
    return { ok: true };
  }

  // 管理员终止/判负/重置
  adminTerminate(adminId: string, action: string): { ok: boolean; reason?: string } {
    if (this.status !== 'playing') return { ok: false, reason: '对局未开始' };
    if (action === 'reset') {
      this.finishGame('draw', '管理员重置');
      this.resetRoom();
    } else {
      this.finishGame('draw', '管理员终止');
    }
    this.logAudit(adminId, 'board_admin_terminate', 'room', this.id, `管理员执行 ${action}`);
    return { ok: true };
  }

  // 断线惩罚：扣 1000 赔偿对手 + 判负
  private handleDisconnectPenalty(seat: Seat) {
    const opponent = this.seats.find((s) => s.side !== seat.side);
    const loserId = seat.userId;
    const winnerId = opponent?.userId || '';
    const winnerSide = seat.side === 'red' ? 'black' : 'red';
    (async () => {
      try {
        await transaction(async () => {
          // 断线者扣 1000
          const loser = await get<any>('SELECT chips FROM users WHERE id = ?', [loserId]);
          if (loser) {
            const penalty = Math.min(1000, loser.chips); // 不足 1000 扣到 0
            if (penalty > 0) {
              await run('UPDATE users SET chips = chips - ? WHERE id = ?', [penalty, loserId]);
              if (winnerId) await run('UPDATE users SET chips = chips + ? WHERE id = ?', [penalty, winnerId]);
              await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
                [newId('cl_'), loserId, -penalty, 'board_disconnect', this.id, loser.chips - penalty]);
              if (winnerId) {
                const w = await get<any>('SELECT chips FROM users WHERE id = ?', [winnerId]);
                await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
                  [newId('cl_'), winnerId, penalty, 'board_disconnect_comp', this.id, w.chips]);
              }
            }
          }
        });
        // 下注结算交给 finishGame 统一处理（settleBet 会根据 result 正确结算）
        this.finishGame(`${winnerSide}_win`, '对方断线');
      } catch (e) {
        console.error('断线惩罚失败:', e);
      }
    })();
  }

  // ===== 结算 =====

  private async finishGame(result: string, reason?: string) {
    if (this.status === 'finished') return;
    this.status = 'finished';
    this.result = result;

    // 下注结算（只有下注额 > 0 才结算）
    if (this.betAmount > 0) {
      await this.settleBet(result);
    }

    // 记录对局结果
    const red = this.seats.find((s) => s.side === 'red');
    const black = this.seats.find((s) => s.side === 'black');
    await run(
      'INSERT INTO board_game_records (id, room_id, game_type, red_id, black_id, winner, result, bet, started_at, ended_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [newId('br_'), this.id, this.gameType, red?.userId || '', black?.userId || '', result, reason || '', this.betAmount, new Date().toISOString(), new Date().toISOString()]
    );

    this.broadcastState();
    this.broadcast('system:message', { type: 'info', content: `对局结束：${this.formatResult(result)}${reason ? '（' + reason + '）' : ''}` });
  }

  private async settleBet(result: string) {
    const red = this.seats.find((s) => s.side === 'red');
    const black = this.seats.find((s) => s.side === 'black');
    const pool = this.betAmount * 2;
    if (result === 'red_win' && red?.userId) {
      await this.grantChips(red.userId, pool, 'board_win');
    } else if (result === 'black_win' && black?.userId) {
      await this.grantChips(black.userId, pool, 'board_win');
    } else if (result === 'draw') {
      // 和棋退回各自底注
      if (red?.userId) await this.grantChips(red.userId, this.betAmount, 'board_draw_refund');
      if (black?.userId) await this.grantChips(black.userId, this.betAmount, 'board_draw_refund');
    }
  }

  private async grantChips(userId: string, amount: number, reason: string) {
    if (!userId || amount <= 0) return;
    await transaction(async () => {
      const u = await get<any>('SELECT chips FROM users WHERE id = ?', [userId]);
      await run('UPDATE users SET chips = chips + ? WHERE id = ?', [amount, userId]);
      await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('cl_'), userId, amount, reason, this.id, (u?.chips || 0) + amount]);
    });
  }

  private formatResult(result: string): string {
    if (result === 'red_win') return '红方胜';
    if (result === 'black_win') return '黑方胜';
    if (result === 'draw') return '和棋';
    return result;
  }

  // 重置房间（回到等待）
  resetRoom() {
    this.status = 'waiting';
    this.board = this.rule.initialBoard();
    this.turn = '';
    this.moveHistory = [];
    this.betProposal = null;
    this.betAmount = 0;
    this.result = '';
    for (const s of this.seats) {
      s.betAgreed = false;
      s.ready = s.userId ? true : false;
    }
    this.broadcastState();
  }

  // 踢观战者
  kickSpectator(adminId: string, targetId: string): { ok: boolean; reason?: string } {
    if (!this.spectators.has(targetId)) return { ok: false, reason: '该用户不在观战' };
    this.spectators.delete(targetId);
    this.socketIds.delete(targetId);
    this.logAudit(adminId, 'board_kick_spectator', 'user', targetId, '踢出观战者');
    this.broadcastState();
    return { ok: true };
  }

  // ===== 状态广播 =====

  getPublicState(): any {
    return {
      roomId: this.id,
      hostId: this.hostId,
      gameType: this.gameType,
      gameName: this.rule.name,
      status: this.status,
      board: this.board,
      turn: this.turn,
      moveHistory: this.moveHistory,
      seats: this.seats.map((s) => ({
        side: s.side, userId: s.userId, nickname: s.nickname, avatar: s.avatar, chips: s.chips,
        connected: s.connected, betAgreed: s.betAgreed, ready: s.ready,
      })),
      spectators: [...this.spectators.values()].map((u) => ({ userId: u.id, nickname: u.nickname, avatar: u.avatar })),
      betProposal: this.betProposal,
      betAmount: this.betAmount,
      result: this.result,
      allowSpectate: this.allowSpectate,
      chipThreshold: this.chipThreshold,
    };
  }

  broadcastState() {
    this.io.to(this.id).emit('board:state', this.getPublicState());
  }

  broadcast(event: string, data: any) {
    this.io.to(this.id).emit(event, data);
  }

  async sendChat(userId: string, content: string, type = 'text') {
    const seat = this.seats.find((s) => s.userId === userId);
    const spec = this.spectators.get(userId);
    const user = this.userCache.get(userId);
    const nickname = seat?.nickname || spec?.nickname || user?.nickname || '未知';
    const avatar = seat?.avatar || spec?.avatar || user?.avatar || '';
    const msg = {
      id: newId('m_'), roomId: this.id, userId, nickname, avatar, content, type, createdAt: new Date().toISOString(),
    };
    await run('INSERT INTO chat_messages (id, room_id, user_id, nickname, avatar, content, type) VALUES (?,?,?,?,?,?,?)',
      [msg.id, msg.roomId, msg.userId, msg.nickname, msg.avatar, msg.content, msg.type]);
    this.broadcast('chat:message', msg);
  }

  private async logAudit(userId: string, action: string, targetType: string, targetId: string, detail: string) {
    await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
      [newId('a_'), userId, action, targetType, targetId, detail]);
  }

  destroy() {
    for (const t of this.pendingSeatClear.values()) clearTimeout(t);
    for (const t of this.disconnectTimers.values()) clearTimeout(t);
    this.pendingSeatClear.clear();
    this.disconnectTimers.clear();
  }
}
