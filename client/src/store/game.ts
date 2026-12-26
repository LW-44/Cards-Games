import { create } from 'zustand';
import { GameState, ChatMessage, RoomInfo } from '../types';
import { getSocket } from '../lib/socket';
import { useAuth } from './auth';

interface GameStore {
  socket: ReturnType<typeof getSocket> | null;
  game: GameState | null;
  roomId: string | null;
  roomCode: string | null;
  roomName: string | null;
  chat: ChatMessage[];
  roomList: RoomInfo[];
  onlineCount: number;
  onlineUsers: { userId: string; nickname: string; avatar: string; roomId?: string }[];
  systemMessages: { type: string; content: string }[];
  connected: boolean;
  connecting: boolean;
  error: string | null;

  connect: () => void;
  joinRoom: (payload: any) => Promise<{ ok: boolean; error?: string }>;
  followRoom: (userId: string) => Promise<{ ok: boolean; error?: string; roomId?: string }>;
  leaveRoom: () => void;
  startBetting: () => Promise<{ ok: boolean; error?: string }>;
  startGame: () => void;
  bet: (amount: number) => Promise<{ ok: boolean; error?: string }>;
  action: (a: string, amount?: number) => Promise<{ ok: boolean; error?: string }>;
  insurance: (take: boolean) => Promise<{ ok: boolean; error?: string }>;
  bid: (score: number) => Promise<{ ok: boolean; error?: string }>;
  play: (cards: any[]) => Promise<{ ok: boolean; error?: string }>;
  sendChat: (content: string, type?: string) => void;
  fetchRooms: () => void;
  clearError: () => void;
}

export const useGame = create<GameStore>((set, get) => ({
  socket: null,
  game: null,
  roomId: null,
  roomCode: null,
  roomName: null,
  chat: [],
  roomList: [],
  onlineCount: 0,
  onlineUsers: [],
  systemMessages: [],
  connected: false,
  connecting: false,
  error: null,

  connect: () => {
    const socket = getSocket();
    // 幂等：避免重复调用 connect 时重复注册监听器（导致聊天消息重复）
    if ((socket as any).__listenersBound) {
      set({ socket });
      return;
    }
    (socket as any).__listenersBound = true;
    set({ socket, connecting: true });
    socket.on('connect', () => {
      set({ connected: true, connecting: false });
      // 重连成功后，若仍身处房间，自动向后端恢复（避免被当作断线移出/扣筹码）
      const state = get();
      if (state.roomId) {
        socket.emit('room:reconnect', { roomId: state.roomId }, (res: any) => {
          if (res?.ok) {
            set({ connected: true });
          }
        });
      }
    });
    socket.on('disconnect', () => set({ connected: false }));
    socket.on('connect_error', (e) => set({ connecting: false, error: '连接失败: ' + e.message }));

    socket.on('room:state', (state: GameState) => {
      const prev = get().game;
      // 检测发牌音效
      set({ game: state });
    });

    socket.on('room:list', (list: RoomInfo[]) => set({ roomList: list }));
    socket.on('lobby:online', (list: any[]) => {
      set({ onlineUsers: list, onlineCount: list.length });
    });
    socket.on('chat:message', (msg: ChatMessage) => {
      set((s) => {
        // 去重：同一条消息（相同 id）不重复追加
        if (s.chat.some((c) => c.id === msg.id)) return {};
        return { chat: [...s.chat, msg].slice(-100) };
      });
    });
    socket.on('system:message', (msg) => {
      set((s) => ({ systemMessages: [...s.systemMessages, msg].slice(-50) }));
    });
    socket.on('game:settlement', (data) => {
      // 结算处理在 game state 中已有 results
    });
  },

  joinRoom: (payload) => {
    return new Promise((resolve) => {
      const socket = get().socket || getSocket();
      socket.emit('room:join', payload, (res: any) => {
        if (res?.ok) {
          set({ roomId: res.room.id, roomCode: res.room.code, roomName: res.room.name, chat: [] });
          resolve({ ok: true });
        } else {
          resolve({ ok: false, error: res?.error || '加入失败' });
        }
      });
    });
  },

  followRoom: (userId) => {
    return new Promise((resolve) => {
      const socket = get().socket || getSocket();
      socket.emit('room:follow', { userId }, (res: any) => {
        if (res?.ok) {
          set({ roomId: res.room.id, roomCode: res.room.code, roomName: res.room.name, chat: [] });
          resolve({ ok: true, roomId: res.room.id });
        } else {
          resolve({ ok: false, error: res?.error || '跟房失败' });
        }
      });
    });
  },

  leaveRoom: () => {
    const socket = get().socket;
    if (socket) socket.emit('room:leave', {}, () => {});
    set({ roomId: null, roomCode: null, roomName: null, game: null, chat: [], systemMessages: [] });
  },

  startBetting: () => {
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      get().socket?.emit('game:startBetting', {}, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  startGame: () => {
    get().socket?.emit('game:start');
  },

  bet: (amount) => {
    return new Promise((resolve) => {
      get().socket?.emit('game:bet', { amount }, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  action: (a, amount) => {
    return new Promise((resolve) => {
      get().socket?.emit('game:action', { action: a, amount }, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  insurance: (take) => {
    return new Promise((resolve) => {
      get().socket?.emit('game:insurance', { take }, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  bid: (score) => {
    return new Promise((resolve) => {
      get().socket?.emit('game:bid', { score }, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  play: (cards) => {
    return new Promise((resolve) => {
      get().socket?.emit('game:play', { cards }, (res: any) => {
        resolve({ ok: res?.ok, error: res?.error });
      });
    });
  },

  sendChat: (content, type = 'text') => {
    get().socket?.emit('chat:send', { content, type });
  },

  fetchRooms: () => {
    get().socket?.emit('lobby:listRooms');
  },

  clearError: () => set({ error: null }),
}));
