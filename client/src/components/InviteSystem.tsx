import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { getSocket } from '../lib/socket';

// 邀请系统：被邀请弹窗（30s 倒计时）+ 邀请结果通知
export default function InviteSystem() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const socket = getSocket();

  const [invite, setInvite] = useState<any>(null);
  const [remaining, setRemaining] = useState(30);
  const [notice, setNotice] = useState('');   // 邀请者收到的结果通知

  // 监听被邀请事件
  useEffect(() => {
    const onNew = (p: any) => {
      setInvite(p.invite);
      setRemaining(Math.max(1, Math.ceil((p.invite.expires_at - Date.now()) / 1000)));
    };
    // 邀请结果通知（邀请者视角）
    const onAccepted = () => setNotice('✅ 对方已接受你的邀请');
    const onRejected = () => setNotice('❌ 对方拒绝了你的邀请');
    const onBlocked = () => setNotice('🚫 对方已屏蔽你');
    const onTimeout = () => setNotice('⏰ 邀请超时，对方未响应');

    socket.on('invite:new', onNew);
    socket.on('invite:accepted', onAccepted);
    socket.on('invite:rejected', onRejected);
    socket.on('invite:blocked', onBlocked);
    socket.on('invite:timeout', onTimeout);
    return () => {
      socket.off('invite:new', onNew);
      socket.off('invite:accepted', onAccepted);
      socket.off('invite:rejected', onRejected);
      socket.off('invite:blocked', onBlocked);
      socket.off('invite:timeout', onTimeout);
    };
  }, [socket]);

  // 倒计时（服务端时间戳为准，这里仅做展示）
  useEffect(() => {
    if (!invite) return;
    const timer = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) { clearInterval(timer); setInvite(null); return 0; }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [invite]);

  // 通知自动消失
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const accept = () => {
    if (!invite) return;
    socket.emit('invite:accept', { inviteId: invite.id }, (res: any) => {
      if (res?.ok) {
        setInvite(null);
        // 根据房间类型导航：象棋房间走 /board，其它走 /game
        const path = res.gameType === 'xiangqi' ? `/board/${res.roomId}` : `/game/${res.roomId}`;
        navigate(path);
      } else {
        setNotice(res?.error || '加入失败');
        setInvite(null);
      }
    });
  };

  const reject = () => {
    if (!invite) return;
    socket.emit('invite:reject', { inviteId: invite.id }, () => {});
    setInvite(null);
  };

  const block = () => {
    if (!invite) return;
    socket.emit('invite:block', { inviteId: invite.id }, () => {});
    setInvite(null);
  };

  if (!invite && !notice) return null;

  return (
    <>
      {/* 被邀请弹窗 */}
      {invite && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-[60]">
          <div className="bg-green-900 rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">📨</div>
              <div className="text-lg font-bold">{invite.inviter_nickname} 邀请你加入房间</div>
              <div className="text-white/70 mt-1 text-sm">「{invite.room_name}」</div>
              <div className="text-white/50 text-xs mt-2">倒计时 {remaining}s 后自动拒绝</div>
            </div>
            <div className="flex gap-2">
              <button onClick={accept} className="flex-1 py-2.5 rounded-lg bg-yellow-400 text-green-900 font-bold">加入</button>
              <button onClick={reject} className="flex-1 py-2.5 rounded-lg bg-white/10 font-bold">拒绝</button>
              <button onClick={block} className="flex-1 py-2.5 rounded-lg bg-red-500 font-bold">屏蔽</button>
            </div>
          </div>
        </div>
      )}

      {/* 邀请者结果通知 */}
      {notice && !invite && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-black/80 text-white text-sm z-[60]" onClick={() => setNotice('')}>{notice}</div>
      )}
    </>
  );
}
