import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { apiFetch } from '../lib/api';

interface BugReport {
  id: string;
  title: string;
  description: string;
  repro_steps: string;
  attachments: string;
  author_id: string;
  author_nickname: string;
  status: string;
  created_at: string;
  comment_count?: number;
}

interface BugComment {
  id: string;
  bug_id: string;
  admin_id: string;
  admin_nickname: string;
  content: string;
  status_from: string;
  status_to: string;
  created_at: string;
}

interface BugReward {
  id: string;
  bug_id: string;
  recipient_id: string;
  admin_id: string;
  admin_nickname: string;
  asset: string;
  amount: number;
  created_at: string;
}

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  pending: { label: '待处理', color: 'bg-gray-500/40 text-gray-100' },
  processing: { label: '处理中', color: 'bg-blue-500/40 text-blue-100' },
  fixed: { label: '已修复', color: 'bg-green-500/40 text-green-100' },
  rejected: { label: '驳回', color: 'bg-red-500/40 text-red-100' },
  rewarded: { label: '已奖励', color: 'bg-yellow-500/40 text-yellow-100' },
};

// 快捷奖励档位
const CHIP_PRESETS = [1000, 5000, 10000];
const DIAMOND_PRESETS = [1, 5, 10];

export default function BugBoxPage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === 'admin';

  const [reports, setReports] = useState<BugReport[]>([]);
  const [mineOnly, setMineOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');

  // 提交表单
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reproSteps, setReproSteps] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  // 批注/改状态
  const [commentText, setCommentText] = useState('');
  const [commentStatus, setCommentStatus] = useState('fixed');

  // 发奖励
  const [rewardAsset, setRewardAsset] = useState<'chips' | 'diamonds'>('chips');
  const [rewardAmount, setRewardAmount] = useState(1000);

  const loadReports = async () => {
    try {
      const data = mineOnly
        ? await apiFetch('/bugbox/mine')
        : await apiFetch('/bugbox/reports');
      setReports(data.reports || []);
    } catch (e: any) { setMsg(e.message); }
  };

  useEffect(() => { loadReports(); }, [mineOnly]);

  const openDetail = async (id: string) => {
    try {
      const data = await apiFetch(`/bugbox/reports/${id}`);
      setDetail(data);
    } catch (e: any) { setMsg(e.message); }
  };

  // 上传附件（最多3张，jpg/png/gif/webp/pdf）
  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = 3 - attachments.length;
    const toUpload = Array.from(files).slice(0, remaining);
    if (toUpload.length === 0) { setMsg('最多上传 3 个附件'); return; }

    setUploading(true);
    try {
      const fd = new FormData();
      toUpload.forEach((f) => fd.append('files', f));
      const res = await fetch('/api/bugbox/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '上传失败');
      setAttachments((prev) => [...prev, ...(data.paths || [])].slice(0, 3));
    } catch (e: any) { setMsg(e.message); }
    finally { setUploading(false); }
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const submitReport = async () => {
    setMsg('');
    if (!title.trim()) { setMsg('标题不能为空'); return; }
    if (!description.trim()) { setMsg('详细描述不能为空'); return; }
    setLoading(true);
    try {
      await apiFetch('/bugbox/reports', {
        method: 'POST',
        body: JSON.stringify({ title, description, repro_steps: reproSteps, attachments: JSON.stringify(attachments) }),
      });
      setMsg('✅ 提交成功');
      setTitle(''); setDescription(''); setReproSteps(''); setAttachments([]);
      setShowForm(false);
      loadReports();
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  const submitComment = async () => {
    if (!detail) return;
    setMsg('');
    setLoading(true);
    try {
      await apiFetch(`/bugbox/reports/${detail.bug.id}/comment`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText, status: commentStatus }),
      });
      setMsg('✅ 批注已保存');
      setCommentText('');
      openDetail(detail.bug.id);
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  const submitReward = async (confirmAppend = false) => {
    if (!detail) return;
    setMsg('');
    setLoading(true);
    try {
      const res = await apiFetch(`/bugbox/reports/${detail.bug.id}/reward`, {
        method: 'POST',
        body: JSON.stringify({ asset: rewardAsset, amount: rewardAmount, confirmAppend }),
      });
      setMsg(`✅ 已发放 ${res.amount} ${res.asset === 'chips' ? '筹码' : '钻石'} 给提交者`);
      openDetail(detail.bug.id);
    } catch (e: any) {
      // 已发过奖励，需二次确认
      if (e.message?.includes('二次确认')) {
        if (window.confirm(`${e.message}。确认再次发放 ${rewardAmount} ${rewardAsset === 'chips' ? '筹码' : '钻石'} 吗？`)) {
          await submitReward(true);
        }
      } else {
        setMsg(e.message);
      }
    }
    finally { setLoading(false); }
  };

  const deleteReport = async (id: string) => {
    if (!window.confirm('确认删除该留言？将同时删除其批注和奖励记录')) return;
    try {
      await apiFetch(`/bugbox/reports/${id}`, { method: 'DELETE' });
      setMsg('✅ 已删除');
      setDetail(null);
      loadReports();
    } catch (e: any) { setMsg(e.message); }
  };

  const isFixed = detail?.bug?.status === 'fixed' || detail?.bug?.status === 'rewarded';

  return (
    <div className="felt-bg min-h-screen text-white">
      <header className="bg-black/30 backdrop-blur sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 text-sm">← 返回</button>
            <span className="font-bold text-lg">🐛 Bug 留言箱</span>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setMineOnly(!mineOnly)} className={`px-3 py-1.5 rounded text-sm ${mineOnly ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>
              我的留言
            </button>
            <button onClick={() => setShowForm(!showForm)} className="px-3 py-1.5 rounded bg-yellow-400 text-green-900 font-bold text-sm">＋ 提交 Bug</button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {msg && <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${msg.startsWith('✅') ? 'bg-green-500/20 text-green-200' : 'bg-red-500/20 text-red-200'}`}>{msg}</div>}

        {/* 提交表单 */}
        {showForm && (
          <div className="bg-black/30 rounded-2xl p-6 mb-6">
            <h2 className="text-lg font-bold mb-4">提交 Bug 留言</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-sm text-white/70 mb-1">标题 *</label>
                <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 outline-none focus:ring-2 focus:ring-yellow-500/50" placeholder="简要描述问题" />
              </div>
              <div>
                <label className="block text-sm text-white/70 mb-1">详细描述 *</label>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 outline-none focus:ring-2 focus:ring-yellow-500/50 min-h-[120px]" placeholder="详细描述 Bug 现象" />
              </div>
              <div>
                <label className="block text-sm text-white/70 mb-1">复现步骤（可选）</label>
                <textarea value={reproSteps} onChange={(e) => setReproSteps(e.target.value)} className="w-full px-4 py-3 rounded-lg bg-white/10 outline-none focus:ring-2 focus:ring-yellow-500/50 min-h-[80px]" placeholder="如何复现这个 Bug" />
              </div>
              <div>
                <label className="block text-sm text-white/70 mb-1">附件（截图/PDF，最多 3 个）</label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {attachments.map((p, i) => (
                    <span key={i} className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 text-xs">
                      <span className="max-w-[150px] truncate">{p.split('/').pop()}</span>
                      <button onClick={() => removeAttachment(i)} className="text-red-300">×</button>
                    </span>
                  ))}
                </div>
                <input type="file" accept=".jpg,.jpeg,.png,.gif,.webp,.pdf" multiple onChange={(e) => handleUpload(e.target.files)} className="text-sm text-white/60" disabled={uploading || attachments.length >= 3} />
                {uploading && <span className="text-xs text-yellow-300 ml-2">上传中...</span>}
              </div>
              <button onClick={submitReport} disabled={loading} className="w-full py-3 rounded-lg bg-yellow-400 text-green-900 font-bold hover:bg-yellow-300 transition disabled:opacity-50">
                {loading ? '提交中...' : '提交 Bug'}
              </button>
            </div>
          </div>
        )}

        {/* 详情弹窗 */}
        {detail && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" onClick={() => setDetail(null)}>
            <div className="bg-green-900 rounded-2xl p-6 w-full max-w-2xl shadow-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xl font-bold truncate">{detail.bug.title}</h3>
                <button onClick={() => setDetail(null)} className="text-white/60 hover:text-white text-2xl">×</button>
              </div>
              <div className="flex items-center gap-2 mb-3 flex-wrap">
                <span className={`px-2 py-0.5 rounded text-xs font-bold ${STATUS_MAP[detail.bug.status]?.color || ''}`}>{STATUS_MAP[detail.bug.status]?.label || detail.bug.status}</span>
                <span className="text-white/60 text-xs">提交人：{detail.bug.author_nickname}</span>
                <span className="text-white/60 text-xs">{formatTime(detail.bug.created_at)}</span>
              </div>

              <div className="bg-white/5 rounded-lg p-3 mb-3 text-sm whitespace-pre-wrap">{detail.bug.description}</div>
              {detail.bug.repro_steps && (
                <div className="bg-white/5 rounded-lg p-3 mb-3 text-sm">
                  <div className="text-white/50 text-xs mb-1">复现步骤</div>
                  <div className="whitespace-pre-wrap">{detail.bug.repro_steps}</div>
                </div>
              )}
              {(() => {
                try {
                  const atts = JSON.parse(detail.bug.attachments || '[]');
                  if (atts.length > 0) {
                    return (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {atts.map((p: string, i: number) => {
                          const isPdf = p.toLowerCase().endsWith('.pdf');
                          return isPdf ? (
                            <a key={i} href={p} target="_blank" rel="noreferrer" className="px-3 py-2 rounded bg-white/10 text-xs hover:bg-white/20">📄 查看 PDF</a>
                          ) : (
                            <a key={i} href={p} target="_blank" rel="noreferrer"><img src={p} alt="附件" className="w-24 h-24 object-cover rounded-lg" /></a>
                          );
                        })}
                      </div>
                    );
                  }
                } catch {}
                return null;
              })()}

              {/* 批注时间线 */}
              {detail.comments.length > 0 && (
                <div className="mb-3">
                  <div className="text-sm font-bold text-cyan-300 mb-1">处理记录</div>
                  <div className="space-y-2">
                    {detail.comments.map((c: BugComment) => (
                      <div key={c.id} className="bg-white/5 rounded-lg p-2 text-sm">
                        <div className="flex items-center gap-2 text-xs text-white/50 mb-1">
                          <span>{c.admin_nickname}</span>
                          <span>{formatTime(c.created_at)}</span>
                          {c.status_from && c.status_to && (
                            <span className="text-cyan-300">{STATUS_MAP[c.status_from]?.label} → {STATUS_MAP[c.status_to]?.label}</span>
                          )}
                        </div>
                        {c.content && <div className="whitespace-pre-wrap">{c.content}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 奖励记录 */}
              {detail.rewards.length > 0 && (
                <div className="mb-3">
                  <div className="text-sm font-bold text-yellow-300 mb-1">奖励记录</div>
                  <div className="space-y-1">
                    {detail.rewards.map((r: BugReward) => (
                      <div key={r.id} className="bg-white/5 rounded-lg p-2 text-sm flex items-center gap-2">
                        <span>{r.asset === 'chips' ? '💰 筹码' : '💎 钻石'} +{r.amount}</span>
                        <span className="text-white/50 text-xs">发放人：{r.admin_nickname} · {formatTime(r.created_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 管理员操作区 */}
              {isAdmin && (
                <div className="border-t border-white/10 pt-3 space-y-3">
                  {/* 批注 + 改状态 */}
                  <div>
                    <div className="text-sm font-bold mb-1">批注 / 改状态</div>
                    <div className="flex gap-2 mb-2 flex-wrap">
                      {Object.keys(STATUS_MAP).map((s) => (
                        <button key={s} onClick={() => setCommentStatus(s)} className={`px-3 py-1 rounded text-xs font-bold ${commentStatus === s ? 'bg-yellow-400 text-green-900' : 'bg-white/10'}`}>
                          {STATUS_MAP[s].label}
                        </button>
                      ))}
                    </div>
                    <textarea value={commentText} onChange={(e) => setCommentText(e.target.value)} className="w-full px-3 py-2 rounded bg-white/10 text-sm min-h-[60px]" placeholder="批注内容（可选）" />
                    <button onClick={submitComment} disabled={loading} className="mt-2 w-full py-2 rounded bg-cyan-500 text-white font-bold text-sm disabled:opacity-50">保存批注</button>
                  </div>

                  {/* 发奖励（仅已修复后） */}
                  <div>
                    <div className="text-sm font-bold mb-1">发放奖励 {isFixed ? '' : '（需先标记「已修复」）'}</div>
                    {!isFixed && <div className="text-red-300 text-xs mb-2">该 Bug 尚未标记「已修复」，不能发奖励</div>}
                    <div className="flex gap-2 mb-2">
                      <button onClick={() => setRewardAsset('chips')} className={`flex-1 py-2 rounded text-sm font-bold ${rewardAsset === 'chips' ? 'bg-yellow-400 text-green-900' : 'bg-white/10'}`}>💰 筹码</button>
                      <button onClick={() => setRewardAsset('diamonds')} className={`flex-1 py-2 rounded text-sm font-bold ${rewardAsset === 'diamonds' ? 'bg-cyan-500 text-white' : 'bg-white/10'}`}>💎 钻石</button>
                    </div>
                    <div className="flex gap-2 mb-2 flex-wrap">
                      {(rewardAsset === 'chips' ? CHIP_PRESETS : DIAMOND_PRESETS).map((n) => (
                        <button key={n} onClick={() => setRewardAmount(n)} className={`px-3 py-1 rounded text-xs font-bold ${rewardAmount === n ? 'bg-yellow-400 text-green-900' : 'bg-white/10'}`}>{n}</button>
                      ))}
                    </div>
                    <div className="text-xs text-white/60 mb-2">奖励对象：{detail.bug.author_nickname}（提交者）</div>
                    <button onClick={() => submitReward(false)} disabled={loading || !isFixed} className="w-full py-2 rounded bg-amber-500 text-white font-bold text-sm disabled:opacity-50">
                      确认发放 {rewardAmount} {rewardAsset === 'chips' ? '筹码' : '钻石'}
                    </button>
                  </div>

                  <button onClick={() => deleteReport(detail.bug.id)} className="w-full py-2 rounded bg-red-500/40 text-red-100 font-bold text-sm">删除留言</button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 留言列表 */}
        <div className="space-y-3">
          {reports.length === 0 ? (
            <div className="text-center py-12 text-white/50">
              <div className="text-5xl mb-3">🐛</div>
              <p>{mineOnly ? '你还没有提交过 Bug' : '暂无 Bug 留言'}</p>
            </div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="bg-black/30 rounded-xl p-4 hover:bg-black/40 transition cursor-pointer" onClick={() => openDetail(r.id)}>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold truncate">{r.title}</span>
                  <span className={`px-2 py-0.5 rounded text-xs font-bold ${STATUS_MAP[r.status]?.color || ''}`}>{STATUS_MAP[r.status]?.label || r.status}</span>
                </div>
                <div className="text-white/60 text-sm flex items-center gap-3">
                  <span>👤 {r.author_nickname}</span>
                  <span>{formatTime(r.created_at)}</span>
                  {(r.comment_count ?? 0) > 0 && <span className="text-cyan-300">💬 {r.comment_count}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      </main>
    </div>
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
