import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

interface SystemUpdate {
  id: string;
  content: string;
  createdAt: string;
}

// 社区公告：可拖动的悬浮入口 + 进入时弹窗 + 管理员编辑
// 进入对局（/game、/board）时隐藏悬浮按钮
export default function CommunityNotice() {
  const location = useLocation();
  const user = useAuth((s) => s.user);
  const [show, setShow] = useState(false);       // 弹窗显示
  const [editing, setEditing] = useState(false); // 管理员编辑模式
  const [systemUpdates, setSystemUpdates] = useState<SystemUpdate[]>([]);
  const [adminNotice, setAdminNotice] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editType, setEditType] = useState<'system_update' | 'admin_notice'>('admin_notice');
  const [msg, setMsg] = useState('');
  const [hasAcked, setHasAcked] = useState(() => sessionStorage.getItem('community_acked') === '1');

  // 悬浮按钮可拖动位置（持久化到 localStorage）
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const saved = localStorage.getItem('community_btn_pos');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  // 是否在对局中（/game、/board 路由）
  const inGame = /^\/(game|board)\//.test(location.pathname);

  // 加载公告
  const load = async () => {
    try {
      const data = await apiFetch('/community/announcement');
      setSystemUpdates(data.systemUpdates || []);
      setAdminNotice(data.adminNotice);
    } catch {}
  };

  // 进入社区时自动弹窗（每次进入都弹，除非本次会话已点过"我知道了"）
  useEffect(() => {
    load();
    if (!hasAcked) {
      setShow(true);
    }
  }, []);

  const acknowledge = () => {
    sessionStorage.setItem('community_acked', '1');
    setHasAcked(true);
    setShow(false);
  };

  const openEditor = async (type: 'system_update' | 'admin_notice') => {
    setEditType(type);
    setEditContent(type === 'admin_notice' ? adminNotice : '');
    setEditing(true);
  };

  const saveNotice = async () => {
    try {
      await apiFetch('/community/announcement', { method: 'POST', body: JSON.stringify({ type: editType, content: editContent }) });
      setMsg('✅ 公告已更新');
      setEditing(false);
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  // ===== 拖拽逻辑（pointer 事件，兼容鼠标与触摸） =====
  const onPointerDown = (e: React.PointerEvent) => {
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = pos?.x ?? (window.innerWidth - 72);
    const origY = pos?.y ?? (window.innerHeight - 72);
    dragRef.current = { startX, startY, origX, origY, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragRef.current.moved = true;
    if (dragRef.current.moved) {
      const x = Math.max(0, Math.min(window.innerWidth - 56, dragRef.current.origX + dx));
      const y = Math.max(0, Math.min(window.innerHeight - 56, dragRef.current.origY + dy));
      setPos({ x, y });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const wasDragged = dragRef.current.moved;
    dragRef.current = null;
    // 保存位置
    if (pos) {
      try { localStorage.setItem('community_btn_pos', JSON.stringify(pos)); } catch {}
    }
    // 只有"未拖动"的点击才打开弹窗
    if (!wasDragged) {
      load();
      setShow(true);
    }
  };

  // 对局中隐藏悬浮按钮
  if (inGame) return null;

  const btnStyle: React.CSSProperties = pos
    ? { position: 'fixed', left: pos.x, top: pos.y, zIndex: 40 }
    : { position: 'fixed', bottom: 16, right: 16, zIndex: 40 };

  return (
    <>
      {/* 可拖动的悬浮入口 */}
      <button
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ ...btnStyle, touchAction: 'none', cursor: 'grab', userSelect: 'none' }}
        className="w-12 h-12 rounded-full bg-amber-500 hover:bg-amber-400 text-white text-2xl shadow-xl flex items-center justify-center transition"
        title="社区公告（可拖动）"
      >
        📢
      </button>

      {/* 公告弹窗 */}
      {show && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" onClick={() => setShow(false)}>
          <div className="bg-green-900 rounded-2xl p-6 w-full max-w-lg shadow-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-xl font-bold">📢 社区公告</h3>
              <button onClick={() => setShow(false)} className="text-white/60 hover:text-white text-2xl">×</button>
            </div>

            {/* 系统更新日志 */}
            <div className="mb-4">
              <div className="text-sm font-bold text-cyan-300 mb-1">🔄 系统更新</div>
              <div className="bg-white/5 rounded-lg p-3 text-sm space-y-3 max-h-48 overflow-y-auto">
                {systemUpdates.length === 0 ? (
                  <span className="text-white/40">暂无更新记录</span>
                ) : (
                  systemUpdates.map((u) => (
                    <div key={u.id} className="border-b border-white/10 pb-2 last:border-0 last:pb-0">
                      <div className="text-white/40 text-xs mb-1">{formatTime(u.createdAt)}</div>
                      <div className="whitespace-pre-wrap leading-relaxed">{u.content}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 管理员公告 */}
            <div className="mb-4">
              <div className="text-sm font-bold text-amber-300 mb-1">📌 社区公告</div>
              {editing && editType === 'admin_notice' ? (
                <div className="space-y-2">
                  <textarea value={editContent} onChange={(e) => setEditContent(e.target.value)} className="w-full px-3 py-2 rounded bg-white/10 text-sm min-h-[120px]" placeholder="输入社区公告内容..." />
                  <div className="flex gap-2">
                    <button onClick={saveNotice} className="flex-1 py-2 rounded bg-amber-500 text-white font-bold text-sm">保存</button>
                    <button onClick={() => setEditing(false)} className="px-4 py-2 rounded bg-white/10 text-sm">取消</button>
                  </div>
                  {msg && <div className="text-xs text-green-300">{msg}</div>}
                </div>
              ) : (
                <div className="bg-white/5 rounded-lg p-3 text-sm whitespace-pre-wrap leading-relaxed">
                  {adminNotice || <span className="text-white/40">暂无社区公告</span>}
                </div>
              )}
            </div>

            {/* 底部操作 */}
            <div className="flex items-center gap-2 mt-2">
              {user?.role === 'admin' && !editing && (
                <>
                  <button onClick={() => openEditor('admin_notice')} className="px-4 py-2 rounded bg-white/10 text-sm hover:bg-white/20">✏️ 编辑公告</button>
                  <button onClick={() => openEditor('system_update')} className="px-4 py-2 rounded bg-cyan-500/30 text-sm hover:bg-cyan-500/40">🔄 追加更新</button>
                </>
              )}
              <button onClick={acknowledge} className="flex-1 py-2.5 rounded bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
                我知道了
              </button>
            </div>

            {/* 系统更新编辑（管理员追加） */}
            {editing && editType === 'system_update' && (
              <div className="mt-3 p-3 rounded bg-white/5 space-y-2">
                <div className="text-sm font-bold text-cyan-300">🔄 追加系统更新</div>
                <textarea value={editContent} onChange={(e) => setEditContent(e.target.value)} className="w-full px-3 py-2 rounded bg-white/10 text-sm min-h-[100px]" placeholder="输入本次更新内容..." />
                <div className="flex gap-2">
                  <button onClick={saveNotice} className="flex-1 py-2 rounded bg-cyan-500 text-white font-bold text-sm">保存更新</button>
                  <button onClick={() => setEditing(false)} className="px-4 py-2 rounded bg-white/10 text-sm">取消</button>
                </div>
                {msg && <div className="text-xs text-green-300">{msg}</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function formatTime(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return iso;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch { return iso; }
}
