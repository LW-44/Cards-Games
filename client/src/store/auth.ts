import { create } from 'zustand';
import { apiFetch, setToken, clearToken, setUser as saveUser, clearUser, getUser } from '../lib/api';
import { User } from '../types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, nickname: string) => Promise<void>;
  guest: (nickname?: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
  updateUser: (u: User) => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: getUser(),
  loading: false,

  login: async (username, password) => {
    const data = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setToken(data.token);
    saveUser(data.user);
    set({ user: data.user });
  },

  register: async (username, password, nickname) => {
    const data = await apiFetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, nickname }),
    });
    setToken(data.token);
    saveUser(data.user);
    set({ user: data.user });
  },

  guest: async (nickname) => {
    const data = await apiFetch('/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ nickname }),
    });
    setToken(data.token);
    saveUser(data.user);
    set({ user: data.user });
  },

  logout: () => {
    clearToken();
    clearUser();
    set({ user: null });
  },

  refresh: async () => {
    try {
      const data = await apiFetch('/auth/me');
      set({ user: data.user });
      saveUser(data.user);
    } catch {
      // token 失效
    }
  },

  updateUser: (u) => {
    set({ user: u });
    saveUser(u);
  },
}));
