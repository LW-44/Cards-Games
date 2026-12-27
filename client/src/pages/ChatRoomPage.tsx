import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { apiFetch } from '../lib/api';

interface Msg {
  id: string; user_id: string; nickname: string; avatar: string;
  type: string; content: string; image_path: string; created_at: string;
}
interface Redpack {
  id: string; sender_id: string; kind: string; asset: string;
  total: number; count: number; remaining: number; remaining_count: number;
  status: string; expired_at: string; created_at: string;
}
interface EmojiPack {
  id: string; name: string; emojis: string[]; price: number; owned: boolean;
}

export default function ChatRoomPage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const refresh = useAuth((s) => s.refresh);
  const onlineUsers = useGame((s) => s.onlineUsers);
  const onlineCount = useGame((s) => s.onlineCount);

  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [pin, setPin] = useState<any>(null);
  const [muted, setMuted] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [msg, setMsg] = useState('');
  const [showOnline, setShowOnline] = useState(false);
  const [redpacks, setRedpacks] = useState<Redpack[]>([]);
  const [showRedpack, setShowRedpack] = useState(false);
  const [rpKind, setRpKind] = useState<'equal' | 'lucky'>('equal');
  const [rpAsset, setRpAsset] = useState<'chips' | 'diamonds'>('chips');
  const [rpTotal, setRpTotal] = useState(100);
  const [rpCount, setRpCount] = useState(5);
  const [showDiamond, setShowDiamond] = useState(false);
  const [exchCount, setExchCount] = useState(1);
  const [showPin, setShowPin] = useState(false);
  const [pinContent, setPinContent] = useState('');
  const [showGrant, setShowGrant] = useState(false);
  const [grantNickname, setGrantNickname] = useState('');
  const [grantAmount, setGrantAmount] = useState(1);
  const [showRedpackList, setShowRedpackList] = useState(false);
  // 表情面板折叠/展开 + 表情包
  const [showEmojiPanel, setShowEmojiPanel] = useState(false);
  const [emojiPacks, setEmojiPacks] = useState<EmojiPack[]>([]);
  const [activePackId, setActivePackId] = useState<string>('base'); // 'base' = 基础表情

  const listRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 加载消息 + 置顶 + 禁言状态 + 红包
  const load = async () => {
    try {
      const [msgs, pinData, muteData, rpData] = await Promise.all([
        apiFetch('/chatroom/messages?size=50'),
        apiFetch('/chatroom/pin'),
        apiFetch('/chatroom/mute-status'),
        apiFetch('/chatroom/redpacks'),
      ]);
      setMessages(msgs.messages);
      setPin(pinData.pin);
      setMuted(muteData.muted);
      setRedpacks(rpData.active);
    } catch {}
  };

  useEffect(() => {
    setIsAdmin(user?.role === 'admin');
    load();
    loadEmojiPacks();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, []);

  const loadEmojiPacks = async () => {
    try {
      const data = await apiFetch('/chatroom/emoji-packs');
      setEmojiPacks(data.packs);
    } catch {}
  };

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = async () => {
    const content = input.trim();
    if (!content) return;
    try {
      await apiFetch('/chatroom/messages', { method: 'POST', body: JSON.stringify({ type: 'text', content }) });
      setInput('');
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  const sendImage = async (file: File) => {
    // 图片转 base64 存 image_path（简化，实际应上传到磁盘；这里存 dataURL 到 content 备用）
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await apiFetch('/chatroom/messages', { method: 'POST', body: JSON.stringify({ type: 'image', content: '[图片]', image_path: reader.result as string }) });
        load();
      } catch (e: any) { setMsg(e.message); }
    };
    reader.readAsDataURL(file);
  };

  const sendEmoji = async (emoji: string) => {
    try {
      await apiFetch('/chatroom/messages', { method: 'POST', body: JSON.stringify({ type: 'emoji', content: emoji }) });
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  const buyEmojiPack = async (pack: EmojiPack) => {
    if (!confirm(`确认用 ${pack.price} 筹码购买「${pack.name}」表情包吗？`)) return;
    try {
      await apiFetch(`/chatroom/emoji-packs/${pack.id}/buy`, { method: 'POST', body: '{}' });
      setMsg(`✅ 已购买「${pack.name}」表情包`);
      refresh();
      loadEmojiPacks();
    } catch (e: any) { setMsg(e.message); }
  };

  const buyAllEmojiPacks = async () => {
    if (!confirm('确认用 5 钻石一键购买所有表情包吗？')) return;
    try {
      await apiFetch('/chatroom/emoji-packs/buy-all', { method: 'POST', body: '{}' });
      setMsg('✅ 已解锁全部表情包');
      refresh();
      loadEmojiPacks();
    } catch (e: any) { setMsg(e.message); }
  };

  const grabRedpack = async (id: string) => {
    try {
      const r = await apiFetch(`/chatroom/redpacks/${id}/grab`, { method: 'POST', body: '{}' });
      setMsg(`领取成功 +${r.amount} ${r.asset === 'chips' ? '筹码' : '钻石'}`);
      refresh();
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  const sendRedpack = async () => {
    try {
      await apiFetch('/chatroom/redpacks', { method: 'POST', body: JSON.stringify({ kind: rpKind, asset: rpAsset, total: rpTotal, count: rpCount }) });
      setShowRedpack(false);
      refresh();
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  const exchangeDiamond = async () => {
    try {
      const r = await apiFetch('/chatroom/diamonds/exchange', { method: 'POST', body: JSON.stringify({ count: exchCount }) });
      setMsg(`兑换成功：${r.exchanged} 钻石 → ${r.chips} 筹码`);
      setShowDiamond(false);
      refresh();
    } catch (e: any) { setMsg(e.message); }
  };

  const setPinMsg = async () => {
    try {
      await apiFetch('/chatroom/pin', { method: 'POST', body: JSON.stringify({ content: pinContent }) });
      setShowPin(false);
      setPinContent('');
      load();
    } catch (e: any) { setMsg(e.message); }
  };

  const grantDiamond = async () => {
    try {
      await apiFetch('/chatroom/diamonds/grant', { method: 'POST', body: JSON.stringify({ targetNickname: grantNickname, amount: grantAmount }) });
      setMsg(`已发放 ${grantAmount} 钻石给 ${grantNickname}`);
      setShowGrant(false);
    } catch (e: any) { setMsg(e.message); }
  };

  const emojis = ['😀', '😂', '😍', '😎', '🤝', '👍', '🎉', '💰', '💎', '🃏', '🎨', '❤️'];

  return (
    <div className="flex flex-col h-screen bg-neutral-900 text-white">
      <header className="bg-black/40 px-2 sm:px-3 py-2 flex items-center gap-1.5 sm:gap-3 flex-wrap">
        <button onClick={() => navigate('/')} className="px-2.5 py-1.5 rounded bg-white/10 text-xs sm:text-sm">←</button>
        <span className="font-bold text-sm sm:text-base">聊天房</span>
        <span className="text-yellow-300 text-xs sm:text-sm">💰 {user?.chips.toLocaleString()}</span>
        <span className="text-cyan-300 text-xs sm:text-sm">💎 {user?.diamonds ?? 0}</span>
        {muted && <span className="px-1.5 py-0.5 rounded bg-red-500/40 text-xs">禁言</span>}
        {isAdmin && <span className="px-1.5 py-0.5 rounded bg-purple-500/40 text-xs">管理员</span>}
        <button onClick={() => setShowOnline(!showOnline)} className="px-2.5 py-1.5 rounded bg-white/10 text-xs sm:text-sm hover:bg-white/20">👥 {onlineCount}</button>

        <div className="flex gap-1.5 sm:gap-2 ml-auto">
          <button onClick={() => setShowRedpackList(true)} className="px-2.5 py-1.5 rounded bg-red-500/40 text-xs sm:text-sm font-bold md:hidden">🧧 抢({redpacks.length})</button>
          <button onClick={() => setShowRedpack(true)} className="px-2.5 py-1.5 rounded bg-red-500 text-xs sm:text-sm font-bold">🧧 发红包</button>
          <button onClick={() => setShowDiamond(true)} className="px-2.5 py-1.5 rounded bg-cyan-500 text-xs sm:text-sm">💎 兑换</button>
          {isAdmin && <button onClick={() => setShowGrant(true)} className="px-2.5 py-1.5 rounded bg-amber-500 text-xs sm:text-sm">发钻石</button>}
          {isAdmin && <button onClick={() => setShowPin(true)} className="px-2.5 py-1.5 rounded bg-white/10 text-xs sm:text-sm">📌</button>}
        </div>
      </header>

      {/* 在线玩家列表 */}
      {showOnline && (
        <div className="bg-black/40 backdrop-blur border-b border-white/10">
          <div className="max-w-4xl mx-auto px-4 py-3">
            <div className="text-white/60 text-xs mb-2">在线玩家（{onlineCount}）</div>
            {onlineUsers.length === 0 ? (
              <div className="text-white/40 text-sm">暂无在线玩家</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {onlineUsers.map((u, i) => (
                  <div key={i} className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-sm">
                    <span>{u.avatar || '🙂'}</span>
                    <span>{u.nickname}</span>
                    {u.userId === user?.id && <span className="text-white/40 text-xs">（我）</span>}
                    {u.roomId && <span className="text-green-400 text-xs">● 游戏中</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden">
        {/* 消息区 */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* 置顶 */}
          {pin && (
            <div className="bg-amber-500/20 border-b border-amber-500/30 px-4 py-2 text-sm flex items-center justify-between">
              <span>📌 {pin.content || '置顶信息'}</span>
              {isAdmin && <button onClick={() => apiFetch('/chatroom/pin', { method: 'DELETE', body: '{}' }).then(load)} className="text-xs text-white/60">取消</button>}
            </div>
          )}

          {/* 消息列表 */}
          <div ref={listRef} className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((m) => (
              <div key={m.id} className={`flex gap-2 ${m.user_id === user?.id ? 'flex-row-reverse' : ''}`}>
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-sm shrink-0">{m.avatar || '🙂'}</div>
                <div className={`max-w-[70%] ${m.user_id === user?.id ? 'items-end' : ''}`}>
                  <div className={`text-xs ${m.user_id === user?.id ? 'text-right text-white/50' : 'text-white/50'}`}>{m.nickname}</div>
                  {m.type === 'image' ? (
                    <img src={m.image_path} className="max-w-[200px] rounded-lg mt-1" alt="图片" />
                  ) : m.type === 'emoji' ? (
                    <div className="text-3xl mt-1">{m.content}</div>
                  ) : (
                    <div className={`inline-block px-3 py-2 rounded-xl text-sm mt-1 ${m.user_id === user?.id ? 'bg-green-600' : 'bg-white/10'}`}>{m.content}</div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* 表情 + 输入 */}
          <div className="border-t border-white/10 p-3">
            {/* 表情折叠面板（像微信：点开选表情，可收起） */}
            {showEmojiPanel && (
              <div className="mb-2 rounded-lg bg-black/40 border border-white/10 overflow-hidden">
                {/* tab 栏 */}
                <div className="flex items-center gap-1 px-2 py-1.5 overflow-x-auto no-scrollbar border-b border-white/10">
                  <button onClick={() => setActivePackId('base')} className={`px-2 py-1 rounded text-xs whitespace-nowrap shrink-0 ${activePackId === 'base' ? 'bg-white/20' : 'bg-white/5'}`}>基础</button>
                  {emojiPacks.map((p) => (
                    <button key={p.id} onClick={() => setActivePackId(p.id)} className={`px-2 py-1 rounded text-xs whitespace-nowrap shrink-0 ${activePackId === p.id ? 'bg-white/20' : 'bg-white/5'}`}>
                      {p.name}{p.owned ? '' : ' 🔒'}
                    </button>
                  ))}
                  {emojiPacks.some((p) => !p.owned) && (
                    <button onClick={buyAllEmojiPacks} className="ml-auto px-2.5 py-1 rounded text-xs whitespace-nowrap shrink-0 bg-cyan-500/30 text-cyan-200 font-bold hover:bg-cyan-500/50">
                      💎 5钻解锁全部
                    </button>
                  )}
                </div>

                {/* 表情网格 */}
                <div className="p-2 max-h-48 overflow-y-auto">
                  {activePackId === 'base' ? (
                    <div className="grid grid-cols-6 sm:grid-cols-8 gap-1">
                      {emojis.map((e) => (
                        <button key={e} onClick={() => sendEmoji(e)} className="text-2xl hover:bg-white/10 rounded p-1">{e}</button>
                      ))}
                    </div>
                  ) : (() => {
                    const pack = emojiPacks.find((p) => p.id === activePackId);
                    if (!pack) return null;
                    return (
                      <div>
                        <div className="grid grid-cols-6 sm:grid-cols-8 gap-1">
                          {pack.emojis.map((e) => (
                            <button key={e} onClick={() => pack.owned && sendEmoji(e)} className={`text-2xl rounded p-1 ${pack.owned ? 'hover:bg-white/10' : 'opacity-40 grayscale cursor-not-allowed'}`}>{e}</button>
                          ))}
                        </div>
                        {!pack.owned && (
                          <button onClick={() => buyEmojiPack(pack)} className="mt-2 w-full py-2 rounded bg-amber-500 text-white text-sm font-bold">
                            💰 {pack.price} 筹码购买「{pack.name}」
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* 输入行：表情按钮 + 图片按钮 + 输入框 + 发送 */}
            <div className="flex gap-2 items-center">
              <button onClick={() => setShowEmojiPanel(!showEmojiPanel)} className={`px-2.5 py-2 rounded text-xl ${showEmojiPanel ? 'bg-white/20' : 'bg-white/5 hover:bg-white/10'}`} title="表情">😊</button>
              <button onClick={() => fileInputRef.current?.click()} className="px-2 py-2 rounded text-xl bg-white/5 hover:bg-white/10" title="图片">🖼️</button>
              <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && sendImage(e.target.files[0])} />
              <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder={muted ? '你已被禁言' : '说点什么...'} disabled={muted} className="flex-1 px-3 py-2 rounded-lg bg-white/10 text-white placeholder-white/40 outline-none text-sm" />
              <button onClick={send} disabled={muted} className="px-4 py-2 rounded-lg bg-yellow-400 text-green-900 font-bold text-sm disabled:opacity-40">发送</button>
            </div>
          </div>
        </div>

        {/* 红包侧栏（小屏隐藏，桌面显示） */}
        <div className="w-64 hidden md:block bg-black/30 border-l border-white/10 p-3 overflow-y-auto shrink-0">
          <div className="font-semibold text-sm mb-2">🧧 可抢红包</div>
          {redpacks.map((r) => (
            <div key={r.id} className="bg-red-500/20 rounded-lg p-3 mb-2">
              <div className="text-sm font-semibold">{r.asset === 'chips' ? '💰' : '💎'} {r.kind === 'equal' ? '均分' : '拼手气'}红包</div>
              <div className="text-xs text-white/60">剩余 {r.remaining_count}/{r.count} 个 · {r.remaining} {r.asset === 'chips' ? '筹码' : '钻石'}</div>
              <button onClick={() => grabRedpack(r.id)} className="mt-2 w-full py-1.5 rounded bg-red-500 text-white text-sm font-bold">抢红包</button>
            </div>
          ))}
          {redpacks.length === 0 && <div className="text-white/40 text-xs">暂无红包</div>}
        </div>
      </div>

      {/* 移动端红包列表弹窗 */}
      {showRedpackList && (
        <Modal title="🧧 可抢红包" onClose={() => setShowRedpackList(false)}>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {redpacks.map((r) => (
              <div key={r.id} className="bg-red-500/20 rounded-lg p-3">
                <div className="text-sm font-semibold">{r.asset === 'chips' ? '💰' : '💎'} {r.kind === 'equal' ? '均分' : '拼手气'}红包</div>
                <div className="text-xs text-white/60">剩余 {r.remaining_count}/{r.count} 个 · {r.remaining} {r.asset === 'chips' ? '筹码' : '钻石'}</div>
                <button onClick={() => { grabRedpack(r.id); setShowRedpackList(false); }} className="mt-2 w-full py-1.5 rounded bg-red-500 text-white text-sm font-bold">抢红包</button>
              </div>
            ))}
            {redpacks.length === 0 && <div className="text-white/40 text-sm text-center py-4">暂无红包</div>}
          </div>
        </Modal>
      )}

      {/* 发红包弹窗 */}
      {showRedpack && (
        <Modal title="🧧 发红包" onClose={() => setShowRedpack(false)}>
          <div className="space-y-3">
            <div className="flex gap-2">
              <button onClick={() => setRpKind('equal')} className={`flex-1 py-2 rounded ${rpKind === 'equal' ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>均分</button>
              <button onClick={() => setRpKind('lucky')} className={`flex-1 py-2 rounded ${rpKind === 'lucky' ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>拼手气</button>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setRpAsset('chips')} className={`flex-1 py-2 rounded ${rpAsset === 'chips' ? 'bg-green-500 font-bold' : 'bg-white/10'}`}>筹码</button>
              <button onClick={() => setRpAsset('diamonds')} className={`flex-1 py-2 rounded ${rpAsset === 'diamonds' ? 'bg-cyan-500 font-bold' : 'bg-white/10'}`}>钻石</button>
            </div>
            <Field label={`总金额（${rpAsset === 'chips' ? '筹码' : '钻石'}）`}><input type="number" value={rpTotal} onChange={(e) => setRpTotal(Number(e.target.value))} className="input" min={1} /></Field>
            <Field label="红包个数"><input type="number" value={rpCount} onChange={(e) => setRpCount(Number(e.target.value))} className="input" min={1} /></Field>
            <button onClick={sendRedpack} className="w-full py-3 rounded-lg bg-red-500 text-white font-bold">发红包</button>
          </div>
        </Modal>
      )}

      {/* 兑换钻石弹窗 */}
      {showDiamond && (
        <Modal title="💎 钻石兑换筹码" onClose={() => setShowDiamond(false)}>
          <div className="space-y-3">
            <p className="text-sm text-white/70">1 钻石 = 5000 筹码，你有 {user?.diamonds ?? 0} 钻石</p>
            <Field label="兑换钻石数量"><input type="number" value={exchCount} onChange={(e) => setExchCount(Number(e.target.value))} className="input" min={1} /></Field>
            <div className="text-sm text-yellow-300">将获得 {exchCount * 5000} 筹码</div>
            <button onClick={exchangeDiamond} className="w-full py-3 rounded-lg bg-cyan-500 text-white font-bold">确认兑换</button>
          </div>
        </Modal>
      )}

      {/* 发钻石弹窗（管理员） */}
      {showGrant && (
        <Modal title="💎 发放钻石" onClose={() => setShowGrant(false)}>
          <div className="space-y-3">
            <Field label="目标玩家昵称"><input value={grantNickname} onChange={(e) => setGrantNickname(e.target.value)} className="input" /></Field>
            <Field label="钻石数量"><input type="number" value={grantAmount} onChange={(e) => setGrantAmount(Number(e.target.value))} className="input" min={1} /></Field>
            <button onClick={grantDiamond} className="w-full py-3 rounded-lg bg-amber-500 text-white font-bold">发放</button>
          </div>
        </Modal>
      )}

      {/* 置顶弹窗（管理员） */}
      {showPin && (
        <Modal title="📌 设置置顶" onClose={() => setShowPin(false)}>
          <div className="space-y-3">
            <Field label="置顶内容"><input value={pinContent} onChange={(e) => setPinContent(e.target.value)} className="input" /></Field>
            <button onClick={setPinMsg} className="w-full py-3 rounded-lg bg-amber-500 text-white font-bold">置顶</button>
          </div>
        </Modal>
      )}

      {msg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded bg-black/80 text-white text-sm z-50" onClick={() => setMsg('')}>{msg}</div>
      )}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className="bg-green-900 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-bold">{title}</h3>
          <button onClick={onClose} className="text-white/60 hover:text-white text-2xl">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm text-white/70 mb-1">{label}</label>
      {children}
    </div>
  );
}
