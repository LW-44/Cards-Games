import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import logo from '../assets/logo.jpg';

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, register, guest } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        await login(username, password);
      } else {
        await register(username, password, nickname || username);
      }
      navigate('/');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    setError('');
    setLoading(true);
    try {
      await guest(nickname || undefined);
      navigate('/');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="felt-bg min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src={logo} alt="狼王的服务器" className="w-28 h-28 rounded-full object-cover mx-auto mb-3 ring-4 ring-white/20 shadow-2xl" />
          <h1 className="text-3xl font-bold">狼王的服务器</h1>
          <p className="text-white/60 mt-1">狼王的共创社区</p>
        </div>

        <div className="bg-black/30 backdrop-blur rounded-2xl p-6 shadow-xl">
          <div className="flex gap-2 mb-6">
            <button
              onClick={() => setMode('login')}
              className={`flex-1 py-2 rounded-lg font-semibold transition ${mode === 'login' ? 'bg-white text-green-800' : 'bg-white/10 text-white'}`}
            >
              登录
            </button>
            <button
              onClick={() => setMode('register')}
              className={`flex-1 py-2 rounded-lg font-semibold transition ${mode === 'register' ? 'bg-white text-green-800' : 'bg-white/10 text-white'}`}
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="用户名"
              className="w-full px-4 py-3 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none focus:ring-2 focus:ring-white/50"
              required
            />
            {mode === 'register' && (
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="昵称（可选，默认同用户名）"
                className="w-full px-4 py-3 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none focus:ring-2 focus:ring-white/50"
              />
            )}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码"
              className="w-full px-4 py-3 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none focus:ring-2 focus:ring-white/50"
              required
            />
            {error && <div className="text-red-300 text-sm">{error}</div>}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition disabled:opacity-50"
            >
              {loading ? '请稍候...' : mode === 'login' ? '登录' : '注册并进入'}
            </button>
          </form>

          <div className="flex items-center gap-3 my-4">
            <div className="flex-1 h-px bg-white/20" />
            <span className="text-white/50 text-sm">或</span>
            <div className="flex-1 h-px bg-white/20" />
          </div>

          <button
            onClick={handleGuest}
            disabled={loading}
            className="w-full py-3 rounded-lg bg-white/10 text-white font-semibold hover:bg-white/20 transition disabled:opacity-50"
          >
            游客模式（无需注册，快速开始）
          </button>
        </div>

        <p className="text-center text-white/40 text-xs mt-4">
          注册即赠送 {1000} 筹码 · 每日登录再送 {500}
        </p>
      </div>
    </div>
  );
}
