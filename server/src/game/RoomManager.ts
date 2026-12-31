import { Room } from './Room.js';
import { TexasRoom } from './TexasRoom.js';
import { DoudizhuRoom } from './DoudizhuRoom.js';
import { BoardGameRoom } from './BoardGameRoom.js';
import { EmbalmingRoom } from './EmbalmingRoom.js';
import { xiangqiPlugin } from './rules/xiangqi.js';
import { GameType } from './base.js';
import { get, all, run, newId, genRoomCode } from '../db/db.js';
import { Server } from 'socket.io';

export class RoomManager {
  private rooms = new Map<string, any>(); // roomId -> Room
  private io: Server | null = null;

  setIO(io: Server) {
    this.io = io;
    (globalThis as any).__io = io;
  }

  async createRoom(opts: {
    hostId: string;
    name: string;
    minBet: number;
    maxBet: number;
    maxPlayers: number;
    isPrivate: boolean;
    password: string;
    gameType?: GameType;
    isFreeMode?: boolean;
    allowSpectate?: boolean;
    chipThreshold?: number;
  }): Promise<any> {
    const id = newId('room_');
    let code = genRoomCode();
    while (await this.getRoomByCode(code)) code = genRoomCode();

    const gameType: GameType = opts.gameType || 'blackjack';
    let room: any;
    if (gameType === 'texas') {
      room = new TexasRoom({ id, code, ...opts });
    } else if (gameType === 'doudizhu') {
      room = new DoudizhuRoom({ id, code, ...opts });
    } else if (gameType === 'xiangqi') {
      room = new BoardGameRoom({ id, code, ...opts, rule: xiangqiPlugin });
    } else if (gameType === 'embalming') {
      room = new EmbalmingRoom({ id, code, ...opts });
    } else {
      room = new Room({ id, code, ...opts });
    }
    this.rooms.set(id, room);

    await run(
      'INSERT INTO rooms (id, code, name, host_id, status, min_bet, max_bet, max_players, is_private, password) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [id, code, opts.name, opts.hostId, 'waiting', opts.minBet, opts.maxBet, opts.maxPlayers, opts.isPrivate ? 1 : 0, opts.password]
    );

    return room;
  }

  getRoom(roomId: string): any | undefined {
    return this.rooms.get(roomId);
  }

  async getRoomByCode(code: string): Promise<any | undefined> {
    for (const room of this.rooms.values()) {
      if (room.code === code.toUpperCase()) return room;
    }
    return undefined;
  }

  // 查询某用户当前所在的房间（用于跟房功能）
  getRoomByUserId(userId: string): any | undefined {
    for (const room of this.rooms.values()) {
      const players = room.getPlayers();
      if (players.some((p: any) => p.userId === userId && p.connected !== false)) {
        return room;
      }
    }
    return undefined;
  }

  async listRooms(): Promise<any[]> {
    const list: any[] = [];
    for (const room of this.rooms.values()) {
      // 只统计真正在线的玩家（connected 为 true），避免"幽灵玩家"导致显示有人实际没人
      const players = room.getPlayers().filter((p: any) => !p.isSpectator && p.connected !== false).length;
      list.push({
        id: room.id,
        code: room.code,
        name: room.name,
        status: room.status,
        gameType: room.gameType || 'blackjack',
        isFreeMode: !!room.isFreeMode,
        minBet: room.minBet,
        maxBet: room.maxBet,
        maxPlayers: room.maxPlayers,
        isPrivate: room.isPrivate,
        playerCount: players,
        hasPassword: !!room.password,
        roundNo: room.game?.roundNo || 0,
      });
    }
    return list;
  }

  deleteRoom(roomId: string) {
    const room = this.rooms.get(roomId);
    if (room) {
      if (room.__pendingDestroy) { clearTimeout(room.__pendingDestroy); room.__pendingDestroy = null; }
      room.destroy();
      this.rooms.delete(roomId);
      run('DELETE FROM rooms WHERE id = ?', [roomId]);
    }
  }

  // 取消房间的延迟销毁（玩家重连成功时调用）
  cancelPendingDestroy(roomId: string) {
    const room = this.rooms.get(roomId);
    if (room && room.__pendingDestroy) {
      clearTimeout(room.__pendingDestroy);
      room.__pendingDestroy = null;
    }
  }

  // 若房间内已无在线玩家，销毁房间。
  // 游戏进行中（status=playing）的房间延迟销毁，给断线玩家重连的时间窗口；
  // 空闲房间立即销毁（最后一人退出即解散）。
  cleanupIfEmpty(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const onlinePlayers = room.getPlayers().filter((p: any) => !p.isSpectator && p.connected !== false);
    if (onlinePlayers.length > 0) return;

    // 游戏进行中：延迟 30 秒再销毁，给重连机会
    if (room.status === 'playing') {
      if (room.__pendingDestroy) return; // 已安排延迟销毁
      room.__pendingDestroy = setTimeout(() => {
        const r = this.rooms.get(roomId);
        if (r) {
          const online = r.getPlayers().filter((p: any) => !p.isSpectator && p.connected !== false);
          if (online.length === 0) this.deleteRoom(roomId);
        }
      }, 30000);
      return;
    }

    // 空闲房间：立即销毁
    this.deleteRoom(roomId);
  }

  // 移除空闲房间
  cleanupIdle() {
    for (const [id, room] of this.rooms) {
      const players = room.getPlayers().filter((p: any) => !p.isSpectator);
      if (players.length === 0 && room.status !== 'playing') {
        this.deleteRoom(id);
      }
    }
  }

  count(): number {
    return this.rooms.size;
  }

  allRooms(): any[] {
    return [...this.rooms.values()];
  }
}

export const roomManager = new RoomManager();
