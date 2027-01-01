import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { get, run, newId } from '../db/db.js';
import { roomManager } from '../game/RoomManager.js';
import { filterChat } from '../middleware/filter.js';
import { validateBet, validateChat } from '../middleware/validate.js';
import { PlayerAction } from '../game/types.js';
import { createInvite, acceptInvite, rejectInvite } from '../routes/invite.js';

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

// 用户 -> socketId 集合（用于向指定用户的所有连接推送，如邀请超时通知）
const userSockets = new Map<string, Set<string>>();

function broadcastOnline(io: Server) {
  const list = [...onlineUsers.values()];
  (globalThis as any).__onlineCount = onlineUsers.size;
  (globalThis as any).__onlineUsers = list;
  (globalThis as any).__onlineUsersMap = onlineUsers; // Map 形式（供邀请等逻辑按 userId 快速查找）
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
    // 维护 userId -> socketId 集合
    if (!userSockets.has(userId)) userSockets.set(userId, new Set());
    userSockets.get(userId)!.add(socket.id);
    (globalThis as any).__userSockets = userSockets;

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
      const userId = meta?.userId;
      const roomId = meta?.roomId;

      // 先清理 userId -> socketId 集合，并判断该用户是否还有其它存活连接
      let hasOtherConnection = false;
      if (userId) {
        const set = userSockets.get(userId);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            userSockets.delete(userId);
          } else {
            hasOtherConnection = true;
          }
        }
      }

      // 只有该用户所有连接都断开时，才真正处理「离开房间 / 下线」，
      // 避免多标签页/刷新时一个连接断开就把玩家误判为下线、清空座位。
      if (userId && !hasOtherConnection) {
        if (roomId) {
          const room = roomManager.getRoom(roomId);
          if (room) {
            room.removePlayer(userId);
            room.broadcastState();
            room.broadcast('system:message', { type: 'info', content: `${meta!.nickname || '玩家'} 已断开连接` });
            // 最后一人断开即解散房间
            roomManager.cleanupIfEmpty(roomId);
          }
        }
        // 画板房间：清理该用户未完成的预览笔迹/光标
        socket.to('canvas-room').emit('canvas:cursor:clear', { userId });
        onlineUsers.delete(userId);
      }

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
    // 21点：任何非观战玩家均可开始（庄家为系统，无需房主权限）；德州/斗地主：仅房主可开始。
    socket.on('game:startBetting', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const isTexasOrDdz = room.gameType === 'texas' || room.gameType === 'doudizhu';
      if (isTexasOrDdz && room.hostId !== userId) return ack?.({ ok: false, error: '只有房主才能开始游戏' });
      if (isTexasOrDdz) {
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
      const isTexasOrDdz = room.gameType === 'texas' || room.gameType === 'doudizhu';
      if (isTexasOrDdz && room.hostId !== userId) return ack?.({ ok: false, error: '只有房主才能开始游戏' });
      if (isTexasOrDdz) {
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

    // ===== 共创画板实时协作 =====
    // 画板是全局单房间，所有在线画板用户实时互看
    socket.on('canvas:join', () => {
      socket.join('canvas-room');
    });

    // 实时画笔光标/轨迹（绘制过程中持续广播，含用户名+颜色，供他人实时看到）
    socket.on('canvas:cursor', async (payload, ack) => {
      const { points, color, width, brushType } = payload || {};
      const ban = await get<any>('SELECT banned FROM canvas_ban WHERE user_id = ?', [userId]);
      if (ban && ban.banned) return ack?.({ ok: false, error: '你已被禁止绘画' });
      const nickname = (socketMeta.get(socket.id)?.nickname) || '玩家';
      // 广播给画板房间内其他人（不含自己）
      socket.to('canvas-room').emit('canvas:cursor:update', {
        userId, nickname, color: color || '#000000', width: width || 4, brushType: brushType || 'pen', points,
      });
      ack?.({ ok: true });
    });

    // 广播新笔迹（前端画完一笔后，把笔迹广播给其他人）
    socket.on('canvas:stroke', async (payload, ack) => {
      const { stroke } = payload || {};
      if (!stroke || !stroke.id) return ack?.({ ok: false, error: '缺少笔迹' });
      // 校验封禁
      const ban = await get<any>('SELECT banned FROM canvas_ban WHERE user_id = ?', [userId]);
      if (ban && ban.banned) return ack?.({ ok: false, error: '你已被禁止绘画' });
      // 广播给画板房间内其他人（不含自己，自己本地已渲染）
      socket.to('canvas-room').emit('canvas:stroke:add', { stroke });
      ack?.({ ok: true });
    });

    // 广播新文字
    socket.on('canvas:text', async (payload, ack) => {
      const { text } = payload || {};
      if (!text || !text.id) return ack?.({ ok: false, error: '缺少文字' });
      socket.to('canvas-room').emit('canvas:text:add', { text });
      ack?.({ ok: true });
    });

    // 广播新贴图
    socket.on('canvas:sticker', (payload, ack) => {
      const { sticker } = payload || {};
      if (!sticker || !sticker.id) return ack?.({ ok: false, error: '缺少贴图' });
      socket.to('canvas-room').emit('canvas:sticker:add', { sticker });
      ack?.({ ok: true });
    });

    // 广播删除笔迹（擦除）
    socket.on('canvas:erase', (payload, ack) => {
      const { strokeId } = payload || {};
      if (!strokeId) return ack?.({ ok: false, error: '缺少笔迹ID' });
      socket.to('canvas-room').emit('canvas:stroke:remove', { strokeId });
      ack?.({ ok: true });
    });

    // 广播删除文字
    socket.on('canvas:text:remove', (payload, ack) => {
      const { textId } = payload || {};
      if (!textId) return ack?.({ ok: false, error: '缺少文字ID' });
      socket.to('canvas-room').emit('canvas:text:remove', { textId });
      ack?.({ ok: true });
    });

    // ===== 棋类对战事件 =====
    // 获取棋类房间状态
    socket.on('board:getState', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      ack?.({ ok: true, state: room.getPublicState() });
    });

    // 提出下注（房主先提价）
    socket.on('board:proposeBet', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.proposeBet) return ack?.({ ok: false, error: '该房间不支持下注' });
      const res = room.proposeBet(userId, Number(payload?.amount));
      ack?.(res);
    });

    // 同意下注
    socket.on('board:agreeBet', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.agreeBet) return ack?.({ ok: false, error: '该房间不支持下注' });
      const res = await room.agreeBet(userId);
      ack?.(res);
    });

    // 获取棋子合法落点（绿点提示）
    socket.on('board:getLegalMoves', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.getLegalMoves) return ack?.({ ok: false, error: '该房间不支持查询落点' });
      const { from } = payload || {};
      const res = room.getLegalMoves(userId, from);
      ack?.(res);
    });

    // 落子
    socket.on('board:move', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.makeMove) return ack?.({ ok: false, error: '该房间不支持落子' });
      const { from, to } = payload || {};
      const res = room.makeMove(userId, from, to);
      ack?.(res);
    });

    // 认输
    socket.on('board:resign', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.resign) return ack?.({ ok: false, error: '该房间不支持认输' });
      const res = room.resign(userId);
      ack?.(res);
    });

    // 求和
    socket.on('board:offerDraw', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (!room.offerDraw) return ack?.({ ok: false, error: '该房间不支持求和' });
      const res = room.offerDraw(userId);
      ack?.(res);
    });

    // 踢观战者（房主/管理员）
    socket.on('board:kick', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const user = await get<any>('SELECT role FROM users WHERE id = ?', [userId]);
      if (room.hostId !== userId && user?.role !== 'admin') {
        return ack?.({ ok: false, error: '只有房主或管理员能踢人' });
      }
      const res = room.kickSpectator(userId, payload?.targetId);
      ack?.(res);
    });

    // 管理员终止/重置（记日志）
    socket.on('board:adminAction', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const user = await get<any>('SELECT role FROM users WHERE id = ?', [userId]);
      if (user?.role !== 'admin') return ack?.({ ok: false, error: '需要管理员权限' });
      const res = room.adminTerminate(userId, payload?.action || 'terminate');
      ack?.(res);
    });

    // ===== Embalming Girl（冰冷的她醒来之前）事件 =====
    // 获取状态
    socket.on('embalming:getState', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      ack?.({ ok: true, state: room.getPublicState() });
    });

    // 开始游戏（房主）
    socket.on('embalming:start', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      if (room.hostId !== userId) return ack?.({ ok: false, error: '只有房主才能开始游戏' });
      const res = room.startGame();
      ack?.(res);
    });

    // 玩家行动（三选一）
    socket.on('embalming:action', (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '不在房间内' });
      const room = roomManager.getRoom(meta.roomId);
      if (!room) return ack?.({ ok: false, error: '房间不存在' });
      const { action, params } = payload || {};
      const res = room.doAction(userId, action, params || {});
      ack?.(res);
    });

    // ===== 房间邀请 =====
    // 发起邀请（邀请者必须在房间内）
    socket.on('invite:send', async (payload, ack) => {
      const meta = socketMeta.get(socket.id);
      if (!meta?.roomId) return ack?.({ ok: false, error: '你不在房间内，无法邀请' });
      const user = await get<any>('SELECT * FROM users WHERE id = ?', [userId]);
      const result = await createInvite(user, payload?.inviteeId, meta.roomId);
      if (!result.ok) return ack?.({ ok: false, error: result.reason });
      // 实时推送给被邀请者
      const targetSockets = userSockets.get(payload?.inviteeId);
      if (targetSockets) {
        for (const sid of targetSockets) {
          io.to(sid).emit('invite:new', { invite: result.invite });
        }
      }
      ack?.({ ok: true, invite: result.invite });
    });

    // 接受邀请
    socket.on('invite:accept', async (payload, ack) => {
      const result = await acceptInvite(userId, payload?.inviteId);
      if (!result.ok) return ack?.({ ok: false, error: result.reason });
      // 将被邀请者真正加入房间（此前只更新邀请状态，未入房，导致接受后看不到房间）
      try {
        const room = roomManager.getRoom(result.roomId!);
        if (room) {
          const user = await get<any>('SELECT * FROM users WHERE id = ?', [userId]);
          if (user) {
            room.setUserCache({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips });
            room.addPlayer({ id: user.id, nickname: user.nickname, avatar: user.avatar, chips: user.chips }, socket.id, false);
            socket.join(room.id);
            socketMeta.set(socket.id, { userId, nickname: user.nickname, avatar: user.avatar, roomId: room.id });
            room.broadcastState();
            room.broadcast('system:message', { type: 'info', content: `${user.nickname} 接受邀请加入房间` });
            setOnlineRoom(io, userId, room.id);
          }
        }
      } catch (e: any) {
        console.error('邀请接受后入房失败:', e);
      }
      // 通知邀请者
      if (result.inviterId) {
        const inviterSockets = userSockets.get(result.inviterId);
        if (inviterSockets) {
          for (const sid of inviterSockets) {
            io.to(sid).emit('invite:accepted', { inviteId: payload?.inviteId, inviteeId: userId });
          }
        }
      }
      ack?.({ ok: true, roomId: result.roomId, gameType: result.gameType });
    });

    // 拒绝邀请
    socket.on('invite:reject', async (payload, ack) => {
      const result = await rejectInvite(userId, payload?.inviteId, 'rejected');
      if (!result.ok) return ack?.({ ok: false, error: result.reason });
      if (result.inviterId) {
        const inviterSockets = userSockets.get(result.inviterId);
        if (inviterSockets) {
          for (const sid of inviterSockets) {
            io.to(sid).emit('invite:rejected', { inviteId: payload?.inviteId, inviteeId: userId });
          }
        }
      }
      ack?.({ ok: true });
    });

    // 屏蔽邀请者（拒绝 + 永久屏蔽）
    socket.on('invite:block', async (payload, ack) => {
      const result = await rejectInvite(userId, payload?.inviteId, 'blocked', true);
      if (!result.ok) return ack?.({ ok: false, error: result.reason });
      if (result.inviterId) {
        const inviterSockets = userSockets.get(result.inviterId);
        if (inviterSockets) {
          for (const sid of inviterSockets) {
            io.to(sid).emit('invite:blocked', { inviteId: payload?.inviteId, inviteeId: userId });
          }
        }
      }
      ack?.({ ok: true });
    });
  });
}
