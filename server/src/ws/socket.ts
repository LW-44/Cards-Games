import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { get, run, newId } from '../db/db.js';
import { roomManager } from '../game/RoomManager.js';
import { filterChat } from '../middleware/filter.js';
import { validateBet, validateChat } from '../middleware/validate.js';
import { PlayerAction } from '../game/types.js';

// 每个 socket 关联的用户信息
interface SocketMeta {
  userId?: string;
  nickname?: string;
  avatar?: string;
  roomId?: string;
}

const socketMeta = new Map<string, SocketMeta>();

// 全局在线用户列表：userId -> { userId, nickname, avatar, roomId }（用于大厅显示在线昵称 + 跟房）
const onlineUsers = new Map<string, { userId: string; nickname: string; avatar: string; roomId?: string }>();

function broadcastOnline(io: Server) {
  const list = [...onlineUsers.values()];
  (globalThis as any).__onlineCount = onlineUsers.size;
  (globalThis as any).__onlineUsers = list;
  io.to('lobby').emit('lobby:online', list);
}

// 更新某在线用户的房间信息并广播
function setOnlineRoom(io: Server, userId: string, roomId?: string) {
  const u = onlineUsers.get(userId);
  if (u) {
    u.roomId = roomId;
    onlineUsers.set(userId, u);
    broadcastOnline(io);
  }
}

export function setupSocket(io: Server) {
  roomManager.setIO(io);

  // 认证中间件
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string;
    if (!token) return next(new Error('未认证'));
    try {
      const payload = jwt.verify(token, config.jwtSecret) as any;
      (socket as any).userId = payload.id;
      next();
    } catch {
      next(new Error('认证失败'));
    }
  });

  io.on('connection', async (socket: Socket) => {
    const userId = (socket as any).userId as string;
    socketMeta.set(socket.id, { userId });
    socket.join('lobby');

    // 查昵称并加入在线列表
    try {
      const u = await get<any>('SELECT nickname, avatar FROM users WHERE id = ?', [userId]);
      const nickname = u?.nickname || '玩家';
      const avatar = u?.avatar || '';
      socketMeta.set(socket.id, { userId, nickname, avatar });
      onlineUsers.set(userId, { userId, nickname, avatar });
    } catch {
      // 忽略查询失败
    }
    broadcastOnline(io);

    socket.on('disconnect', () => {
      const meta = socketMeta.get(socket.id);
      if (meta?.roomId) {
        const room = roomManager.getRoom(meta.roomId);
        if (room) {
          room.removePlayer(meta.userId!);
          room.broadcastState();
          room.broadcast('system:message', { type: 'info', content: `${meta.nickname || '玩家'} 已断开连接` });
          // 最后一人断开即解散房间
          roomManager.cleanupIfEmpty(meta.roomId);
        }
      }
      if (meta?.userId) onlineUsers.delete(meta.userId);
      broadcastOnline(io);
      socketMeta.delete(socket.id);
    });

    // ===== 大厅 =====
    socket.on('lobby:listRooms', async () => {
      socket.emit('room:list', await roomManager.listRooms());
    });

    // ===== 加入房间 =====
    socket.on('room:join', async (payload, ack) => {
      try {
        const { roomId, code, password, asSpectator } = payload || {};
        let room = roomId ? roomManager.getRoom(roomId) : undefined;
        if (!room && code) room = await roomManager.getRoomByCode(code);
        if (!room) return ack?.({ ok: false, error: '房间不存在' });
        if (room.password && room.password !== password) {
          return ack?.({ ok: false, error: '房间密码错误' });
        }
        const user = await get<any>('SELECT * FROM users WHERE id = ?', [userId]);
        if (!user) return ack?.({ ok: false, error: '用户不存在' });
        if (user.is_banned) return ack?.({ ok: false, error: '账号已被封禁' });

        room.setUserCache({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips });
        const res = room.addPlayer({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips }, socket.id, !!asSpectator);
        if (!res.ok) return ack?.({ ok: false, error: res.reason });

        socket.join(room.id);
        socketMeta.set(socket.id, { userId, nickname: user.nickname, avatar: user.avatar, roomId: room.id });

        room.broadcastState();
        room.broadcast('system:message', { type: 'info', content: `${user.nickname} ${asSpectator ? '进入观战' : '加入房间'}` });
        setOnlineRoom(io, userId, room.id);
        ack?.({ ok: true, room: { id: room.id, code: room.code, name: room.name } });
      } catch (e: any) {
        ack?.({ ok: false, error: e.message });
      }
    });

    // 跟房：跟随某个在线玩家进入他所在的房间
    socket.on('room:follow', async (payload, ack) => {
      try {
        const targetUserId = payload?.userId;
        if (!targetUserId) return ack?.({ ok: false, error: '缺少目标玩家' });
        if (targetUserId === userId) return ack?.({ ok: false, error: '不能跟随自己' });
        const room = roomManager.getRoomByUserId(targetUserId);
        if (!room) return ack?.({ ok: false, error: '该玩家不在任何房间' });
        if (room.password) return ack?.({ ok: false, error: '该房间需要密码，请用房间码加入' });

        const user = await get<any>('SELECT * FROM users WHERE id = ?', [userId]);
        if (!user) return ack?.({ ok: false, error: '用户不存在' });
        if (user.is_banned) return ack?.({ ok: false, error: '账号已被封禁' });

        room.setUserCache({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips });
        const res = room.addPlayer({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips }, socket.id, false);
        if (!res.ok) return ack?.({ ok: false, error: res.reason });

        socket.join(room.id);
        socketMeta.set(socket.id, { userId, nickname: user.nickname, avatar: user.avatar, roomId: room.id });
        room.broadcastState();
        room.broadcast('system:message', { type: 'info', content: `${user.nickname} 跟随加入房间` });
        setOnlineRoom(io, userId, room.id);
        ack?.({ ok: true, room: { id: room.id, code: room.code, name: room.name } });
      } catch (e: any) {
        ack?.({ ok: false, error: e.message });
      }
    });

    // 离开房间
    socket.on('room:leave', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (meta?.roomId) {
        const room = roomManager.getRoom(meta.roomId);
        if (room) {
          room.removePlayer(meta.userId!);
          room.broadcastState();
          room.broadcast('system:message', { type: 'info', content: `${meta.nickname} 离开房间` });
          socket.leave(meta.roomId);
          // 最后一人退出即解散房间
          roomManager.cleanupIfEmpty(meta.roomId);
        }
        meta.roomId = undefined;
        setOnlineRoom(io, userId, undefined);
      }
      ack?.({ ok: true });
    });

    // 断线重连恢复
    socket.on('room:reconnect', async (payload, ack) => {
      try {
        const { roomId } = payload || {};
        const room = roomManager.getRoom(roomId);
        if (!room) return ack?.({ ok: false, error: '房间不存在' });
        const ok = room.reconnect(userId, socket.id);
        if (!ok) return ack?.({ ok: false, error: '无法恢复' });
        socket.join(room.id);
        const user = await get<any>('SELECT nickname FROM users WHERE id = ?', [userId]);
        socketMeta.set(socket.id, { userId, nickname: user?.nickname, avatar: '', roomId: room.id });
        room.broadcastState();
        room.broadcast('system:message', { type: 'info', content: `${user?.nickname} 重新连接` });
        // 玩家重连成功，取消房间的延迟销毁
        roomManager.cancelPendingDestroy(room.id);
        ack?.({ ok: true });
      } catch (e: any) {
        ack?.({ ok: false, error: e.message });
      }
    });

    // ===== 游戏事件 =====
    // 统一开始游戏（21点=下注阶段，德州/斗地主=直接开始）
    socket.on('game:startBetting', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (room.hostId !== userId) return ack?.({ ok: false, error: '只有房主才能开始游戏' });
      if (room.gameType === 'texas' || room.gameType === 'doudizhu') {
        room.startGame();
      } else {
        room.startBetting();
      }
      ack?.({ ok: true });
    });

    socket.on('game:start', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (room.hostId !== userId) return ack?.({ ok: false, error: '只有房主才能开始游戏' });
      if (room.gameType === 'texas' || room.gameType === 'doudizhu') {
        room.startGame();
      } else {
        room.startBetting();
      }
      ack?.({ ok: true });
    });

    socket.on('game:bet', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const amount = Number(payload?.amount);
      const err = validateBet(amount);
      if (err) return ack?.({ ok: false, error: err });
      const res = await room.placeBet(userId, amount);
      ack?.(res);
    });

    socket.on('game:action', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const action = payload?.action as string;
      if (room.gameType === 'texas') {
        const valid = ['fold', 'check', 'call', 'raise', 'allin'];
        if (!valid.includes(action)) return ack?.({ ok: false, error: '无效操作' });
        const res = await room.playerAction(userId, action, payload?.amount);
        return ack?.(res);
      }
      // 21 点
      const valid: string[] = ['hit', 'stand', 'double', 'split', 'surrender', 'insurance'];
      if (!valid.includes(action)) return ack?.({ ok: false, error: '无效操作' });
      const res = await room.playerAction(userId, action as any);
      ack?.(res);
    });

    socket.on('game:insurance', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const res = await room.takeInsurance(userId, !!payload?.take);
      ack?.(res);
    });

    // 斗地主：叫地主
    socket.on('game:bid', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const res = await room.bid(userId, Number(payload?.score) || 0);
      ack?.(res);
    });

    // 斗地主：出牌
    socket.on('game:play', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const res = await room.play(userId, payload?.cards || []);
      ack?.(res);
    });

    // ===== 聊天 =====
    socket.on('chat:send', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });

      const content = payload?.content;
      const type = payload?.type || 'text';
      const err = validateChat(content);
      if (err) return ack?.({ ok: false, error: err });

      const { filtered, blocked } = filterChat(content);
      await room.sendChat(userId, filtered, blocked ? 'text' : type);
      if (blocked) {
        await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), userId, 'chat_filtered', 'room', meta.roomId, '违规消息被过滤']);
      }
      ack?.({ ok: true });
    });
  });
}
