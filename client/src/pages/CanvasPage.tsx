import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { apiFetch } from '../lib/api';
import { mirrorStroke, mirrorText, mirrorSticker, mirrorLayer, handleCloudCallback, cloudSignIn, cloudSignedIn } from '../lib/cloud';

// 画布逻辑尺寸
const CANVAS_W = 10000;
const CANVAS_H = 10000;

type Tool = 'pen' | 'soft' | 'spray' | 'eraser' | 'text' | 'sticker' | 'pan' | 'select';

interface Stroke {
  id: string; author_id: string; layer_id: string; brush_type: string;
  color: string; width: number; opacity: number; points: { x: number; y: number }[];
}
interface TextNode {
  id: string; author_id: string; layer_id: string; x: number; y: number;
  content: string; font: string; color: string;
}
interface Sticker {
  id: string; author_id: string; layer_id: string; image_url: string;
  x: number; y: number; scale: number; rotation: number;
}
interface Layer {
  id: string; author_id: string; name: string; sort_order: number;
  visible: number; locked: number;
}
interface RemoteCursor {
  userId: string; nickname: string; color: string; width: number;
  brushType: string; points: { x: number; y: number }[];
}
interface StrokeOwner {
  id: string; authorId: string; authorName: string; createdAt: string;
  layerId: string; brushType: string; color: string; width: number;
}

export default function CanvasPage() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const socket = useGame((s) => s.socket);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#000000');
  const [brushWidth, setBrushWidth] = useState(4);
  const [opacity, setOpacity] = useState(1);
  const [cloudOn, setCloudOn] = useState(false); // 云端备份是否已登录
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [texts, setTexts] = useState<TextNode[]>([]);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [activeLayer, setActiveLayer] = useState('default');
  const [myBanned, setMyBanned] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [msg, setMsg] = useState('');
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});
  const [selectedOwner, setSelectedOwner] = useState<StrokeOwner | null>(null);
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);

  // 视口（缩放平移）
  const [scale, setScale] = useState(0.3);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);

  // 撤销重做栈（按用户维度，前端本地维护本次会话的操作）
  const undoStack = useRef<(() => void)[]>([]);
  const redoStack = useRef<(() => void)[]>([]);

  // 正在绘制中的笔迹
  const drawing = useRef<{ points: { x: number; y: number }[]; id: string } | null>(null);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const visibleLayers = layers.filter((l) => l.visible !== 0);
    const activeLayerId = activeLayer;

    // 按图层顺序绘制（先画低层）
    const drawStroke = (s: Stroke) => {
      if (!visibleLayers.some((l) => l.id === s.layer_id)) return;
      if (s.points.length < 2) return;
      ctx.save();
      ctx.globalAlpha = s.opacity;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
      ctx.stroke();
      ctx.restore();
    };

    strokes.forEach(drawStroke);

    texts.forEach((t) => {
      if (!visibleLayers.some((l) => l.id === t.layer_id)) return;
      ctx.save();
      ctx.fillStyle = t.color;
      ctx.font = t.font;
      ctx.fillText(t.content, t.x, t.y);
      ctx.restore();
    });

    stickers.forEach((st) => {
      if (!visibleLayers.some((l) => l.id === st.layer_id)) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.rotate((st.rotation * Math.PI) / 180);
        ctx.scale(st.scale, st.scale);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
      };
      img.src = st.image_url;
    });
  }, [strokes, texts, stickers, layers, activeLayer]);

  // 加载初始状态
  useEffect(() => {
    // 处理云登录回调（如果是从 WorkBuddy 授权跳回）
    handleCloudCallback().then(() => cloudSignedIn()).then(setCloudOn).catch(() => {});
    apiFetch('/canvas/state').then((data) => {
      setStrokes(data.strokes.map((s: any) => ({ ...s, points: JSON.parse(s.points) })));
      setTexts(data.texts);
      setStickers(data.stickers);
      setLayers(data.layers);
      setMyBanned(data.myBanned);
      setIsAdmin(data.isAdmin);
      if (data.layers.length > 0) setActiveLayer(data.layers[0].id);
    }).catch((e) => setMsg(e.message));
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw]);

  // 实时协作监听
  useEffect(() => {
    if (!socket) return;
    socket.emit('canvas:join');
    const onStrokeAdd = (p: any) => {
      const s = p.stroke;
      setStrokes((prev) => [...prev, { ...s, points: typeof s.points === 'string' ? JSON.parse(s.points) : s.points }]);
      // 他人完成一笔，清理其实时预览光标
      setRemoteCursors((prev) => { const n = { ...prev }; delete n[s.author_id]; return n; });
    };
    const onStrokeRemove = (p: any) => setStrokes((prev) => prev.filter((x) => x.id !== p.strokeId));
    const onTextAdd = (p: any) => setTexts((prev) => [...prev, p.text]);
    const onTextRemove = (p: any) => setTexts((prev) => prev.filter((x) => x.id !== p.textId));
    const onStickerAdd = (p: any) => setStickers((prev) => [...prev, p.sticker]);

    // 实时光标更新（他人正在绘制）
    const onCursorUpdate = (p: any) => {
      setRemoteCursors((prev) => ({ ...prev, [p.userId]: { userId: p.userId, nickname: p.nickname, color: p.color, width: p.width, brushType: p.brushType, points: p.points || [] } }));
    };
    const onCursorClear = (p: any) => {
      setRemoteCursors((prev) => { const n = { ...prev }; delete n[p.userId]; return n; });
    };

    socket.on('canvas:stroke:add', onStrokeAdd);
    socket.on('canvas:stroke:remove', onStrokeRemove);
    socket.on('canvas:text:add', onTextAdd);
    socket.on('canvas:text:remove', onTextRemove);
    socket.on('canvas:sticker:add', onStickerAdd);
    socket.on('canvas:cursor:update', onCursorUpdate);
    socket.on('canvas:cursor:clear', onCursorClear);
    return () => {
      socket.off('canvas:stroke:add', onStrokeAdd);
      socket.off('canvas:stroke:remove', onStrokeRemove);
      socket.off('canvas:text:add', onTextAdd);
      socket.off('canvas:text:remove', onTextRemove);
      socket.off('canvas:sticker:add', onStickerAdd);
      socket.off('canvas:cursor:update', onCursorUpdate);
      socket.off('canvas:cursor:clear', onCursorClear);
    };
  }, [socket]);

  // 坐标转换：屏幕坐标 → 画布逻辑坐标
  const toCanvas = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = (e.clientX - rect.left - offsetX) / scale;
    const y = (e.clientY - rect.top - offsetY) / scale;
    return { x, y };
  };

  const pushUndo = (fn: () => void) => {
    undoStack.current.push(fn);
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
  };

  // 保存一笔
  const commitStroke = async (points: { x: number; y: number }[]) => {
    if (points.length < 2) return;
    const stroke: Stroke = {
      id: 'stroke_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      author_id: user!.id, layer_id: activeLayer, brush_type: tool,
      color: tool === 'eraser' ? '#ffffff' : color, width: brushWidth, opacity, points,
    };
    setStrokes((prev) => [...prev, stroke]);
    pushUndo(() => setStrokes((prev) => prev.filter((x) => x.id !== stroke.id)));
    // 后端持久化
    apiFetch('/canvas/strokes', {
      method: 'POST',
      body: JSON.stringify({ ...stroke, points }),
    }).then(() => {
      socket?.emit('canvas:stroke', { stroke });
      mirrorStroke(stroke).catch(() => {});
    }).catch((e) => setMsg(e.message));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (myBanned) { setMsg('你已被禁止绘画'); return; }
    if (tool === 'pan') {
      // 平移
      const start = { x: e.clientX, y: e.clientY };
      const orig = { x: offsetX, y: offsetY };
      const onMove = (ev: PointerEvent) => { setOffsetX(orig.x + ev.clientX - start.x); setOffsetY(orig.y + ev.clientY - start.y); };
      const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }
    if (tool === 'text') {
      const { x, y } = toCanvas(e);
      const content = prompt('输入文字：') || '';
      if (!content) return;
      const text: TextNode = { id: 'text_' + Date.now(), author_id: user!.id, layer_id: activeLayer, x, y, content, font: `${Math.max(16, brushWidth * 8)}px sans-serif`, color };
      setTexts((prev) => [...prev, text]);
      pushUndo(() => setTexts((prev) => prev.filter((t) => t.id !== text.id)));
      apiFetch('/canvas/texts', { method: 'POST', body: JSON.stringify(text) }).then(() => { socket?.emit('canvas:text', { text }); mirrorText(text).catch(() => {}); }).catch((e) => setMsg(e.message));
      return;
    }
    // 画笔/橡皮/喷枪
    const { x, y } = toCanvas(e);
    drawing.current = { id: 'stroke_' + Date.now(), points: [{ x, y }] };
    canvasRef.current!.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const { x, y } = toCanvas(e);
    drawing.current.points.push({ x, y });
    // 实时广播光标给他人（节流：约 30ms 一次）
    const now = Date.now();
    if (!(drawing.current as any)._lastEmit || now - (drawing.current as any)._lastEmit > 30) {
      (drawing.current as any)._lastEmit = now;
      socket?.emit('canvas:cursor', { points: drawing.current.points.slice(-8), color, width: brushWidth, brushType: tool });
    }
  };

  const onPointerUp = async () => {
    if (!drawing.current) return;
    const points = drawing.current.points;
    drawing.current = null;
    await commitStroke(points);
  };

  // 撤销/重做
  const undo = () => {
    const fn = undoStack.current.pop();
    if (fn) { fn(); redoStack.current.push(fn); redraw(); }
  };
  const redo = () => {
    const fn = redoStack.current.pop();
    if (fn) { fn(); undoStack.current.push(fn); redraw(); }
  };

  // 擦除（橡皮工具点选笔迹删除）
  const eraseStroke = async (e: React.MouseEvent) => {
    if (tool !== 'eraser') return;
    if (myBanned) { setMsg('你已被禁止绘画'); return; }
    const { x, y } = toCanvas(e as any);
    // 找到最接近的笔迹
    const target = [...strokes].reverse().find((s) => {
      if (s.author_id !== user!.id && !isAdmin) return false;
      return s.points.some((p) => Math.hypot(p.x - x, p.y - y) < 10);
    });
    if (!target) return;
    try {
      await apiFetch(`/canvas/strokes/${target.id}`, { method: 'DELETE' });
      setStrokes((prev) => prev.filter((s) => s.id !== target.id));
      socket?.emit('canvas:erase', { strokeId: target.id });
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  // 选中笔迹查询作者（选择工具）
  const selectStroke = async (e: React.MouseEvent) => {
    if (tool !== 'select') return;
    const { x, y } = toCanvas(e as any);
    const target = [...strokes].reverse().find((s) => s.points.some((p) => Math.hypot(p.x - x, p.y - y) < 10));
    if (!target) { setSelectedOwner(null); setSelectedStrokeId(null); return; }
    try {
      const owner = await apiFetch(`/canvas/strokes/${target.id}/owner`);
      setSelectedOwner(owner);
      setSelectedStrokeId(target.id);
    } catch (err: any) {
      // 越权或不存在
      setSelectedOwner(null);
      setSelectedStrokeId(null);
      setMsg(err.message);
    }
  };

  // 贴图
  const addSticker = async () => {
    if (myBanned) { setMsg('你已被禁止绘画'); return; }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      // 转 dataURL（简化，生产应上传到对象存储）
      const reader = new FileReader();
      reader.onload = async () => {
        const image_url = reader.result as string;
        const sticker = {
          id: 'sticker_' + Date.now(), author_id: user!.id, layer_id: activeLayer,
          image_url, x: 100, y: 100, scale: 1, rotation: 0,
        };
        try {
          await apiFetch('/canvas/stickers', { method: 'POST', body: JSON.stringify(sticker) });
          setStickers((prev) => [...prev, sticker]);
          socket?.emit('canvas:sticker', { sticker });
          mirrorSticker(sticker).catch(() => {});
        } catch (err: any) {
          setMsg(err.message);
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  // 导出 PNG
  const exportPNG = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = '共创画板.png';
    a.click();
  };

  // 新建图层
  const addLayer = async () => {
    try {
      const { layer } = await apiFetch('/canvas/layers', { method: 'POST', body: JSON.stringify({ name: '图层 ' + (layers.length + 1) }) });
      setLayers((prev) => [...prev, layer]);
      setActiveLayer(layer.id);
      mirrorLayer(layer).catch(() => {});
    } catch (e: any) { setMsg(e.message); }
  };

  const toggleLayerVisible = async (l: Layer) => {
    await apiFetch(`/canvas/layers/${l.id}`, { method: 'PATCH', body: JSON.stringify({ visible: l.visible ? 0 : 1 }) });
    setLayers((prev) => prev.map((x) => x.id === l.id ? { ...x, visible: x.visible ? 0 : 1 } : x));
  };

  // 缩放
  const zoom = (delta: number) => setScale((s) => Math.min(4, Math.max(0.05, s + delta)));

  return (
    <div className="flex flex-col h-screen bg-neutral-900 text-white">
      {/* 顶栏 */}
      <header className="bg-black/40 px-3 py-2 flex items-center gap-3 flex-wrap">
        <button onClick={() => navigate('/')} className="px-3 py-1.5 rounded bg-white/10 text-sm">← 返回</button>
        <span className="font-bold">共创画板</span>
        {myBanned && <span className="px-2 py-0.5 rounded bg-red-500/40 text-xs">你已被禁止绘画</span>}
        {isAdmin && <span className="px-2 py-0.5 rounded bg-purple-500/40 text-xs">管理员</span>}

        {/* 工具 */}
        <div className="flex gap-1 flex-wrap">
          {([['pen', '硬边笔'], ['soft', '软边笔'], ['spray', '喷枪'], ['eraser', '橡皮'], ['text', '文字'], ['sticker', '贴图'], ['pan', '平移'], ['select', '选择']] as [Tool, string][]).map(([k, label]) => (
            <button key={k} onClick={() => setTool(k)} className={`px-3 py-1.5 rounded text-sm ${tool === k ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>{label}</button>
          ))}
        </div>

        {/* 颜色/粗细/透明度 */}
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-8 h-8 rounded cursor-pointer" title="颜色" />
        <input type="range" min={1} max={50} value={brushWidth} onChange={(e) => setBrushWidth(Number(e.target.value))} title="粗细" className="w-24" />
        <span className="text-xs">粗细{brushWidth}</span>
        <input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} title="透明度" className="w-24" />
        <span className="text-xs">透明{Math.round(opacity * 100)}%</span>

        {/* 撤销/重做 */}
        <button onClick={undo} className="px-3 py-1.5 rounded bg-white/10 text-sm" title="撤销 (Ctrl+Z)">↶</button>
        <button onClick={redo} className="px-3 py-1.5 rounded bg-white/10 text-sm" title="重做 (Ctrl+Y)">↷</button>

        {/* 缩放 */}
        <button onClick={() => zoom(-0.1)} className="px-3 py-1.5 rounded bg-white/10 text-sm">−</button>
        <span className="text-xs">{Math.round(scale * 100)}%</span>
        <button onClick={() => zoom(0.1)} className="px-3 py-1.5 rounded bg-white/10 text-sm">＋</button>

        <button onClick={exportPNG} className="px-3 py-1.5 rounded bg-emerald-500 text-sm font-bold">导出PNG</button>

        {/* 云端备份状态 */}
        {cloudOn ? (
          <span className="px-2 py-1 rounded bg-green-500/30 text-green-200 text-xs" title="云端备份已开启">☁️ 已备份</span>
        ) : (
          <button onClick={() => cloudSignIn().catch((e) => setMsg(e.message))} className="px-3 py-1.5 rounded bg-white/10 text-xs" title="登录云端后画布将自动备份到云端">☁️ 云端备份</button>
        )}
      </header>

      {/* 画布 + 图层侧栏 */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 relative overflow-hidden" style={{ background: '#333' }}>
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            style={{
              width: CANVAS_W * scale,
              height: CANVAS_H * scale,
              transform: `translate(${offsetX}px, ${offsetY}px)`,
              transformOrigin: '0 0',
              cursor: tool === 'pan' ? 'grab' : 'crosshair',
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onClick={(e) => { if (tool === 'eraser') eraseStroke(e); else if (tool === 'select') selectStroke(e); }}
          />

          {/* 实时光标/画笔轨迹层（覆盖在画布上，跟随同一 transform） */}
          <svg
            className="absolute top-0 left-0 pointer-events-none"
            width={CANVAS_W * scale}
            height={CANVAS_H * scale}
            style={{ transform: `translate(${offsetX}px, ${offsetY}px)`, transformOrigin: '0 0' }}
          >
            {Object.values(remoteCursors).map((c) => (
              <g key={c.userId}>
                {/* 轨迹线 */}
                {c.points.length >= 2 && (
                  <polyline
                    points={c.points.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={c.color}
                    strokeWidth={c.width / scale}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.6}
                  />
                )}
                {/* 光标圆点 + 用户名标签 */}
                {c.points.length > 0 && (
                  <g transform={`translate(${c.points[c.points.length - 1].x}, ${c.points[c.points.length - 1].y})`}>
                    <circle r={Math.max(3, c.width / scale / 2)} fill={c.color} />
                    <text x={10} y={-8} fontSize={12 / scale} fill={c.color} style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 / scale, fontWeight: 'bold' }}>
                      {c.nickname}
                    </text>
                  </g>
                )}
              </g>
            ))}
            {/* 选中笔迹高亮 */}
            {selectedStrokeId && (
              <g>
                {(() => {
                  const s = strokes.find((x) => x.id === selectedStrokeId);
                  if (!s) return null;
                  return <polyline points={s.points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#f59e0b" strokeWidth={6 / scale} strokeLinecap="round" opacity={0.7} />;
                })()}
              </g>
            )}
          </svg>
        </div>

        {/* 图层面板 */}
        <div className="w-56 bg-black/30 border-l border-white/10 p-3 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold text-sm">图层</span>
            <button onClick={addLayer} className="px-2 py-1 rounded bg-white/10 text-xs">＋新建</button>
          </div>
          {layers.map((l) => (
            <div key={l.id} onClick={() => setActiveLayer(l.id)} className={`p-2 rounded mb-1 cursor-pointer text-sm flex items-center gap-2 ${activeLayer === l.id ? 'bg-yellow-400/20 ring-1 ring-yellow-400' : 'bg-white/5'}`}>
              <button onClick={(e) => { e.stopPropagation(); toggleLayerVisible(l); }} className="text-xs">{l.visible ? '👁' : '🚫'}</button>
              <span className="flex-1 truncate">{l.name}{l.locked ? ' 🔒' : ''}</span>
            </div>
          ))}
          {layers.length === 0 && <div className="text-white/40 text-xs">默认图层</div>}

          <div className="mt-4 text-xs text-white/40">
            <p>快捷键：B 画笔 · E 橡皮 · T 文字 · Ctrl+Z 撤销 · Ctrl+Y 重做</p>
            <p className="mt-1">滚轮缩放 · 空格/平移工具拖动平移</p>
          </div>
        </div>
      </div>

      {msg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded bg-red-500/90 text-white text-sm z-50" onClick={() => setMsg('')}>{msg}</div>
      )}

      {/* 笔迹归属信息弹窗 */}
      {selectedOwner && (
        <div className="fixed top-16 right-4 w-64 bg-black/80 border border-white/20 rounded-xl p-4 z-50 shadow-xl">
          <div className="flex items-center justify-between mb-2">
            <span className="font-bold text-sm">笔迹归属</span>
            <button onClick={() => { setSelectedOwner(null); setSelectedStrokeId(null); }} className="text-white/50 hover:text-white text-lg">×</button>
          </div>
          <div className="space-y-1.5 text-sm">
            <div><span className="text-white/50">作者：</span>{selectedOwner.authorName}</div>
            <div><span className="text-white/50">作者ID：</span><span className="font-mono text-xs break-all">{selectedOwner.authorId}</span></div>
            <div><span className="text-white/50">绘制时间：</span>{new Date(selectedOwner.createdAt + 'Z').toLocaleString()}</div>
            <div><span className="text-white/50">所属图层：</span>{layers.find((l) => l.id === selectedOwner.layerId)?.name || selectedOwner.layerId}</div>
            <div><span className="text-white/50">笔型：</span>{selectedOwner.brushType}</div>
            <div><span className="text-white/50">颜色：</span><span className="inline-block w-3 h-3 rounded align-middle" style={{ background: selectedOwner.color }}></span> {selectedOwner.color}</div>
            <div><span className="text-white/50">粗细：</span>{selectedOwner.width}</div>
          </div>
        </div>
      )}
    </div>
  );
}
