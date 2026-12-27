import { useEffect, useState } from 'react';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

// 社区公告：右下角悬浮入口 + 进入时弹窗 + 管理员编辑
export default function CommunityNotice() {
  const user = useAuth((s) => s.user);
  const [show, setShow] = useState(false);       // 弹窗显示
  const [editing, setEditing] = useState(false); // 管理员编辑模式
  const [systemUpdate, setSystemUpdate] = useState('');
  const [adminNotice, setAdminNotice] = useState('');
  const [editContent, setEditContent] = useState('');
  const [msg, setMsg] = useState('');
  const [hasAcked, setHasAcked] = useState(() => sessionStorage.getItem('community_acked') === '1');

  // 加载公告
  const load = async () => {
    try {
      const data = await apiFetch('/community/announcement');
      setSystemUpdate(data.systemUpdate);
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

  const openEditor = async () => {
    setEditing(true);
    setEditContent(adminNotice);
  };

  const saveNotice = async () => {
    try {
      await apiFetch('/community/announcement', { method: 'POST', body: JSON.stringify({ type: 'admin_notice', content: editContent }) });
      setMsg('✅ 公告已更新');
      setEditing(false);
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  return (
    <>
      {/* 右下角悬浮入口 */}
      <button
        onClick={() => { load(); setShow(true); }}
        className="fixed bottom-4 right-4 z-40 w-12 h-12 rounded-full bg-amber-500 hover:bg-amber-400 text-white text-2xl shadow-xl flex items-center justify-center transition"
        title="社区公告"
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

            {/* 系统更新公告 */}
            <div className="mb-4">
              <div className="text-sm font-bold text-cyan-300 mb-1">🔄 系统更新</div>
              <div className="bg-white/5 rounded-lg p-3 text-sm whitespace-pre-wrap leading-relaxed">{systemUpdate}</div>
            </div>

            {/* 管理员公告 */}
            <div className="mb-4">
              <div className="text-sm font-bold text-amber-300 mb-1">📌 社区公告</div>
              {editing ? (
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
                <button onClick={openEditor} className="px-4 py-2 rounded bg-white/10 text-sm hover:bg-white/20">✏️ 编辑公告</button>
              )}
              <button onClick={acknowledge} className="flex-1 py-2.5 rounded bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition">
                我知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
