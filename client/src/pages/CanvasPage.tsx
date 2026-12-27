import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useGame } from '../store/game';
import { apiFetch } from '../lib/api';
import { mirrorStroke, mirrorText, mirrorSticker, mirrorLayer, handleCloudCallback, cloudSignIn, cloudSignedIn } from '../lib/cloud';

// 画布逻辑尺寸（虚拟坐标系）
const CANVAS_W = 10000;
const CANVAS_H = 10000;

// 工具类型：画笔 + 形状 + 操作
type Tool = 'pen' | 'soft' | 'spray' | 'eraser' | 'text' | 'sticker' | 'pan' | 'select' | 'line' | 'rect' | 'ellipse' | 'arrow';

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

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#000000');
  const [brushWidth, setBrushWidth] = useState(4);
  const [opacity, setOpacity] = useState(1);
  const [cloudOn, setCloudOn] = useState(false);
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
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showLayers, setShowLayers] = useState(false);

  // 视口（缩放平移）
  const [scale, setScale] = useState(0.1); // 默认 1/10，画板整体约显示 1/100 区域
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);

  // 视口物理尺寸（跟随容器，解决手机端超大 canvas 纯灰问题）
  const [viewW, setViewW] = useState(800);
  const [viewH, setViewH] = useState(600);

  // 撤销重做栈
  const undoStack = useRef<(() => void)[]>([]);
  const redoStack = useRef<(() => void)[]>([]);

  // 正在绘制中的状态
  const drawing = useRef<{ id: string; points: { x: number; y: number }[]; brushType: string; start: { x: number; y: number } | null } | null>(null);
  // 框选状态
  const selecting = useRef<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(null);
  // 橡皮擦实时擦除状态
  const erasing = useRef<{ last: { x: number; y: number }; removed: Set<string> } | null>(null);
  // 右键平移状态
  const rmbPan = useRef<{ start: { x: number; y: number }; orig: { x: number; y: number } } | null>(null);

  // 用 ResizeObserver 让 canvas 跟随容器尺寸（手机端关键修复）
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const update = () => {
      const r = wrap.getBoundingClientRect();
      setViewW(Math.max(1, Math.floor(r.width)));
      setViewH(Math.max(1, Math.floor(r.height)));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  // 绘制单条笔迹到 ctx（ctx 已应用 scale/offset 变换）
  const drawStrokeOn = useCallback((ctx: CanvasRenderingContext2D, s: Stroke) => {
    if (s.points.length < 1) return;
    ctx.save();
    ctx.globalAlpha = s.opacity;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const bt = s.brush_type;
    const pts = s.points;
    if (bt === 'rect' || bt === 'ellipse' || bt === 'line' || bt === 'arrow') {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      if (!a || !b) { ctx.restore(); return; }
      ctx.beginPath();
      if (bt === 'line' || bt === 'arrow') {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        if (bt === 'arrow') {
          // 箭头
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const head = Math.max(8, s.width * 3);
          ctx.lineTo(b.x - head * Math.cos(ang - 0.5), b.y - head * Math.sin(ang - 0.5));
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - head * Math.cos(ang + 0.5), b.y - head * Math.sin(ang + 0.5));
        }
      } else if (bt === 'rect') {
        ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
      } else if (bt === 'ellipse') {
        ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      }
      ctx.stroke();
    } else {
      // 自由画笔/橡皮/喷枪
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  // 重绘整个视口
  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // 清空
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 应用缩放平移变换：后续用逻辑坐标绘制
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);

    const visibleLayers = layers.filter((l) => l.visible !== 0);
    const inLayer = (layerId: string) => visibleLayers.some((l) => l.id === layerId);

    // 按图层顺序
    strokes.forEach((s) => { if (inLayer(s.layer_id)) drawStrokeOn(ctx, s); });

    texts.forEach((t) => {
      if (!inLayer(t.layer_id)) return;
      ctx.save();
      ctx.fillStyle = t.color;
      ctx.font = t.font;
      ctx.fillText(t.content, t.x, t.y);
      ctx.restore();
    });

    // 选中高亮（框选）
    if (selectedIds.size > 0) {
      strokes.forEach((s) => {
        if (!selectedIds.has(s.id)) return;
        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 6 / scale;
        ctx.globalAlpha = 0.6;
        const pts = s.points;
        if (s.brush_type === 'rect' || s.brush_type === 'ellipse') {
          const [a, b] = [pts[0], pts[pts.length - 1]];
          ctx.strokeRect(a.x - 4 / scale, a.y - 4 / scale, (b.x - a.x) + 8 / scale, (b.y - a.y) + 8 / scale);
        } else {
          ctx.beginPath();
          ctx.moveTo(pts[0]?.x || 0, pts[0]?.y || 0);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        }
        ctx.restore();
      });
    }

    // 正在绘制的实时预览
    if (drawing.current && drawing.current.points.length > 0) {
      const cur = drawing.current;
      drawStrokeOn(ctx, { id: cur.id, author_id: '', layer_id: activeLayer, brush_type: cur.brushType, color, width: brushWidth, opacity, points: cur.points } as Stroke);
    }

    // 框选矩形
    if (selecting.current) {
      const { start, end } = selecting.current;
      ctx.save();
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash([6 / scale, 4 / scale]);
      ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
      ctx.fillStyle = 'rgba(59,130,246,0.08)';
      ctx.fillRect(start.x, start.y, end.x - start.x, end.y - start.y);
      ctx.restore();
    }

    // 贴图（异步加载，逐个画）
    stickers.forEach((st) => {
      if (!inLayer(st.layer_id)) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c2 = canvasRef.current?.getContext('2d');
        if (!c2) return;
        c2.save();
        c2.setTransform(scale, 0, 0, scale, offsetX, offsetY);
        c2.translate(st.x, st.y);
        c2.rotate((st.rotation * Math.PI) / 180);
        c2.scale(st.scale, st.scale);
        c2.drawImage(img, 0, 0);
        c2.restore();
      };
      img.src = st.image_url;
    });
  }, [strokes, texts, stickers, layers, activeLayer, scale, offsetX, offsetY, selectedIds, drawStrokeOn, color, brushWidth, opacity]);

  useEffect(() => { redraw(); }, [redraw]);

  // 加载初始状态
  useEffect(() => {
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

  // 实时协作监听
  useEffect(() => {
    if (!socket) return;
    socket.emit('canvas:join');
    const onStrokeAdd = (p: any) => {
      const s = p.stroke;
      setStrokes((prev) => [...prev, { ...s, points: typeof s.points === 'string' ? JSON.parse(s.points) : s.points }]);
      setRemoteCursors((prev) => { const n = { ...prev }; delete n[s.author_id]; return n; });
    };
    const onStrokeRemove = (p: any) => setStrokes((prev) => prev.filter((x) => x.id !== p.strokeId));
    const onTextAdd = (p: any) => setTexts((prev) => [...prev, p.text]);
    const onTextRemove = (p: any) => setTexts((prev) => prev.filter((x) => x.id !== p.textId));
    const onStickerAdd = (p: any) => setStickers((prev) => [...prev, p.sticker]);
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

  // 屏幕坐标 → 画布逻辑坐标（基于视口 canvas，无需再减 offset，因为 canvas 就是视口）
  const toCanvas = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const x = (sx - offsetX) / scale;
    const y = (sy - offsetY) / scale;
    return { x, y };
  };

  const pushUndo = (fn: () => void) => {
    undoStack.current.push(fn);
    if (undoStack.current.length > 50) undoStack.current.shift();
    redoStack.current = [];
  };

  // 保存一笔
  const commitStroke = async (points: { x: number; y: number }[], brushType: string) => {
    if (points.length < 1) return;
    // 形状至少需要两点；自由画笔至少 2 点
    if ((brushType === 'pen' || brushType === 'soft' || brushType === 'spray' || brushType === 'eraser') && points.length < 2) return;
    const stroke: Stroke = {
      id: 'stroke_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      author_id: user!.id, layer_id: activeLayer, brush_type: brushType,
      color: tool === 'eraser' ? '#ffffff' : color, width: brushWidth, opacity, points,
    };
    setStrokes((prev) => [...prev, stroke]);
    pushUndo(() => setStrokes((prev) => prev.filter((x) => x.id !== stroke.id)));
    apiFetch('/canvas/strokes', {
      method: 'POST',
      body: JSON.stringify({ ...stroke, points }),
    }).then(() => {
      socket?.emit('canvas:stroke', { stroke });
      mirrorStroke(stroke).catch(() => {});
    }).catch((e) => setMsg(e.message));
  };

  const isShapeTool = (t: Tool) => ['line', 'rect', 'ellipse', 'arrow'].includes(t);
  const isBrushTool = (t: Tool) => ['pen', 'soft', 'spray', 'eraser'].includes(t);

  const onPointerDown = (e: React.PointerEvent) => {
    // 右键/中键交给右键平移处理，不进入绘制
    if (e.button === 2 || e.button === 1) return;
    if (myBanned && (isBrushTool(tool) || isShapeTool(tool) || tool === 'text' || tool === 'sticker')) { setMsg('你已被禁止绘画'); return; }
    if (tool === 'pan') {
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
    if (tool === 'select') {
      // 框选开始
      const { x, y } = toCanvas(e);
      selecting.current = { start: { x, y }, end: { x, y } };
      canvasRef.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === 'eraser') {
      // 橡皮擦：拖动实时擦除
      const { x, y } = toCanvas(e);
      erasing.current = { last: { x, y }, removed: new Set<string>() };
      canvasRef.current!.setPointerCapture(e.pointerId);
      // 立即擦除按下位置
      eraseAtPoint(x, y);
      return;
    }
    // 画笔 / 形状
    const { x, y } = toCanvas(e);
    drawing.current = { id: 'stroke_' + Date.now(), points: [{ x, y }], brushType: tool, start: { x, y } };
    canvasRef.current!.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (selecting.current) {
      const { x, y } = toCanvas(e);
      selecting.current.end = { x, y };
      redraw();
      return;
    }
    if (erasing.current) {
      const { x, y } = toCanvas(e);
      // 沿路径插值擦除，避免快速拖动漏擦
      const last = erasing.current.last;
      const dist = Math.hypot(x - last.x, y - last.y);
      const steps = Math.max(1, Math.ceil(dist / (eraseRadius() / 2)));
      for (let i = 1; i <= steps; i++) {
        const ix = last.x + (x - last.x) * (i / steps);
        const iy = last.y + (y - last.y) * (i / steps);
        eraseAtPoint(ix, iy);
      }
      erasing.current.last = { x, y };
      redraw();
      return;
    }
    if (!drawing.current) return;
    const { x, y } = toCanvas(e);
    const d = drawing.current;
    if (isShapeTool(d.brushType as Tool)) {
      // 形状：只保留起点 + 当前点（实时预览）
      d.points = [d.start!, { x, y }];
    } else {
      d.points.push({ x, y });
    }
    // 实时重绘（关键：不松开鼠标就能看到线条）
    redraw();
    // 广播光标给他人
    const now = Date.now();
    if (!(d as any)._lastEmit || now - (d as any)._lastEmit > 30) {
      (d as any)._lastEmit = now;
      socket?.emit('canvas:cursor', { points: d.points.slice(-8), color, width: brushWidth, brushType: d.brushType });
    }
  };

  const onPointerUp = async () => {
    // 框选结束
    if (selecting.current) {
      const { start, end } = selecting.current;
      selecting.current = null;
      const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
      const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
      // 框选：所有笔迹任意点落在框内即选中
      const sel = new Set<string>();
      strokes.forEach((s) => {
        const hit = s.points.some((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY);
        if (hit) sel.add(s.id);
      });
      setSelectedIds(sel);
      redraw();
      return;
    }
    // 橡皮擦结束
    if (erasing.current) {
      erasing.current = null;
      return;
    }
    if (!drawing.current) return;
    const d = drawing.current;
    const points = d.points;
    const brushType = d.brushType;
    drawing.current = null;
    redraw();
    await commitStroke(points, brushType);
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

  // 橡皮擦命中半径（比画笔更宽，方便擦除）
  const eraseRadius = () => Math.max(20, brushWidth * 4);

  // 在指定点擦除笔迹（实时擦除核心）
  const eraseAtPoint = (x: number, y: number) => {
    const removed = erasing.current?.removed;
    // 找所有命中且可擦除的笔迹
    const targets = strokes.filter((s) => {
      if (removed && removed.has(s.id)) return false;
      if (s.author_id !== user!.id && !isAdmin) return false;
      return s.points.some((p) => Math.hypot(p.x - x, p.y - y) < eraseRadius());
    });
    if (targets.length === 0) return;
    // 立即从本地移除
    setStrokes((prev) => prev.filter((s) => !targets.some((t) => t.id === s.id)));
    targets.forEach((t) => {
      removed?.add(t.id);
      apiFetch(`/canvas/strokes/${t.id}`, { method: 'DELETE' }).then(() => {
        socket?.emit('canvas:erase', { strokeId: t.id });
      }).catch(() => {});
    });
  };

  // 选中笔迹查询作者（选择工具点选）
  const selectStroke = async (e: React.MouseEvent) => {
    if (tool !== 'select') return;
    const { x, y } = toCanvas(e as any);
    const target = [...strokes].reverse().find((s) => s.points.some((p) => Math.hypot(p.x - x, p.y - y) < 10));
    if (!target) { setSelectedOwner(null); return; }
    try {
      const owner = await apiFetch(`/canvas/strokes/${target.id}/owner`);
      setSelectedOwner(owner);
      setSelectedIds(new Set([target.id]));
    } catch (err: any) {
      setSelectedOwner(null);
      setMsg(err.message);
    }
  };

  // 批量删除选中笔迹
  const deleteSelected = async () => {
    if (selectedIds.size === 0) return;
    for (const id of Array.from(selectedIds)) {
      try {
        await apiFetch(`/canvas/strokes/${id}`, { method: 'DELETE' });
        socket?.emit('canvas:erase', { strokeId: id });
      } catch (err: any) { setMsg(err.message); }
    }
    setStrokes((prev) => prev.filter((s) => !selectedIds.has(s.id)));
    // 删除后立即取消选中，并结束删除功能
    setSelectedIds(new Set());
    setSelectedOwner(null);
    redraw();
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
      const reader = new FileReader();
      reader.onload = async () => {
        const image_url = reader.result as string;
        const sticker = { id: 'sticker_' + Date.now(), author_id: user!.id, layer_id: activeLayer, image_url, x: 100, y: 100, scale: 1, rotation: 0 };
        try {
          await apiFetch('/canvas/stickers', { method: 'POST', body: JSON.stringify(sticker) });
          setStickers((prev) => [...prev, sticker]);
          socket?.emit('canvas:sticker', { sticker });
          mirrorSticker(sticker).catch(() => {});
        } catch (err: any) { setMsg(err.message); }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  // 导出 PNG（导出整个画布逻辑区域）
  const exportPNG = () => {
    const off = document.createElement('canvas');
    off.width = CANVAS_W;
    off.height = CANVAS_H;
    const ctx = off.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    const visibleLayers = layers.filter((l) => l.visible !== 0);
    strokes.forEach((s) => {
      if (!visibleLayers.some((l) => l.id === s.layer_id)) return;
      drawStrokeOn(ctx, s);
    });
    const a = document.createElement('a');
    a.href = off.toDataURL('image/png');
    a.download = '共创画板.png';
    a.click();
  };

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

  const zoom = (delta: number) => setScale((s) => Math.min(4, Math.max(0.01, s + delta)));

  // 滚轮缩放：以鼠标位置为中心缩放
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    // 鼠标在逻辑画布上的坐标
    const lx = (mx - offsetX) / scale;
    const ly = (my - offsetY) / scale;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const newScale = Math.min(4, Math.max(0.01, scale * factor));
    // 保持鼠标下的点不动
    setOffsetX(mx - lx * newScale);
    setOffsetY(my - ly * newScale);
    setScale(newScale);
  };

  // 右键长按平移
  const onMouseDownRmb = (e: React.MouseEvent) => {
    if (e.button !== 2) return;
    e.preventDefault();
    rmbPan.current = { start: { x: e.clientX, y: e.clientY }, orig: { x: offsetX, y: offsetY } };
    const onMove = (ev: MouseEvent) => {
      setOffsetX(rmbPan.current!.orig.x + ev.clientX - rmbPan.current!.start.x);
      setOffsetY(rmbPan.current!.orig.y + ev.clientY - rmbPan.current!.start.y);
    };
    const onUp = () => {
      rmbPan.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="flex flex-col h-screen bg-neutral-900 text-white">
      <header className="bg-black/40 px-2 sm:px-3 py-2">
        {/* 第一行：标题 + 通用操作 */}
        <div className="flex items-center gap-1.5 sm:gap-3 flex-wrap">
          <button onClick={() => navigate('/')} className="px-2.5 py-1.5 rounded bg-white/10 text-xs sm:text-sm">←</button>
          <span className="font-bold text-sm sm:text-base">共创画板</span>
          {myBanned && <span className="px-1.5 py-0.5 rounded bg-red-500/40 text-xs">禁画</span>}
          {isAdmin && <span className="px-1.5 py-0.5 rounded bg-purple-500/40 text-xs">管理员</span>}

          <div className="flex items-center gap-1.5 ml-auto">
            <button onClick={undo} className="px-2.5 py-1.5 rounded bg-white/10 text-sm" title="撤销">↶</button>
            <button onClick={redo} className="px-2.5 py-1.5 rounded bg-white/10 text-sm" title="重做">↷</button>
            {selectedIds.size > 0 && (
              <button onClick={deleteSelected} className="px-2.5 py-1.5 rounded bg-red-500/40 text-xs sm:text-sm">删除({selectedIds.size})</button>
            )}
            <button onClick={() => zoom(-0.02)} className="px-2.5 py-1.5 rounded bg-white/10 text-sm">−</button>
            <span className="text-xs">{Math.round(scale * 100)}%</span>
            <button onClick={() => zoom(0.02)} className="px-2.5 py-1.5 rounded bg-white/10 text-sm">＋</button>
            <button onClick={exportPNG} className="px-2.5 py-1.5 rounded bg-emerald-500 text-xs sm:text-sm font-bold">导出</button>
            {cloudOn ? (
              <span className="px-2 py-1 rounded bg-green-500/30 text-green-200 text-xs">☁️已备份</span>
            ) : (
              <button onClick={() => cloudSignIn().catch((e) => setMsg(e.message))} className="px-2.5 py-1.5 rounded bg-white/10 text-xs">☁️</button>
            )}
          </div>
        </div>

        {/* 第二行：工具条（横向滚动，避免小屏折行堆叠） */}
        <div className="flex items-center gap-1.5 mt-1.5">
          <div className="flex gap-1 overflow-x-auto no-scrollbar shrink">
            {([
              ['pen', '画笔'], ['soft', '软边'], ['spray', '喷枪'], ['eraser', '橡皮'],
              ['line', '直线'], ['rect', '矩形'], ['ellipse', '椭圆'], ['arrow', '箭头'],
              ['text', '文字'], ['sticker', '贴图'], ['select', '选择'], ['pan', '平移'],
            ] as [Tool, string][]).map(([k, label]) => (
              <button key={k} onClick={() => setTool(k)} className={`px-2.5 py-1.5 rounded text-xs sm:text-sm whitespace-nowrap shrink-0 ${tool === k ? 'bg-yellow-400 text-green-900 font-bold' : 'bg-white/10'}`}>{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 border-l border-white/10 pl-2">
            <button onClick={() => setShowLayers(true)} className="px-2.5 py-1.5 rounded bg-white/10 text-xs sm:text-sm md:hidden whitespace-nowrap">图层</button>
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-7 h-7 sm:w-8 sm:h-8 rounded cursor-pointer shrink-0" title="颜色" />
            <input type="range" min={1} max={50} value={brushWidth} onChange={(e) => setBrushWidth(Number(e.target.value))} title="粗细" className="w-16 sm:w-24" />
            <span className="text-[10px] sm:text-xs whitespace-nowrap">粗{brushWidth}</span>
            <input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} title="透明度" className="w-16 sm:w-24" />
          </div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <div ref={wrapRef} className="flex-1 relative overflow-hidden" style={{ background: '#ccc' }}>
          <canvas
            ref={canvasRef}
            width={viewW}
            height={viewH}
            style={{ width: viewW, height: viewH, display: 'block', cursor: tool === 'pan' ? 'grab' : 'crosshair', touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onWheel={onWheel}
            onMouseDown={onMouseDownRmb}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => { if (tool === 'select') selectStroke(e); }}
          />
          {/* 实时光标层 */}
          <svg className="absolute top-0 left-0 pointer-events-none" width={viewW} height={viewH}>
            {Object.values(remoteCursors).map((c) => {
              const last = c.points[c.points.length - 1];
              if (!last) return null;
              const sx = last.x * scale + offsetX;
              const sy = last.y * scale + offsetY;
              return (
                <g key={c.userId}>
                  {c.points.length >= 2 && (
                    <polyline points={c.points.map((p) => `${p.x * scale + offsetX},${p.y * scale + offsetY}`).join(' ')} fill="none" stroke={c.color} strokeWidth={c.width * scale} strokeLinecap="round" opacity={0.6} />
                  )}
                  <circle cx={sx} cy={sy} r={Math.max(3, c.width * scale / 2)} fill={c.color} />
                  <text x={sx + 10} y={sy - 8} fontSize={12} fill={c.color} stroke="#fff" strokeWidth={3} style={{ paintOrder: 'stroke', fontWeight: 'bold' }}>{c.nickname}</text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="w-56 hidden md:block bg-black/30 border-l border-white/10 p-3 overflow-y-auto shrink-0">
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
            <p>快捷键：Ctrl+Z 撤销 · Ctrl+Y 重做</p>
            <p className="mt-1">选择工具拖框可集体选中 · 缩放平移浏览</p>
          </div>
        </div>
      </div>

      {msg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded bg-red-500/90 text-white text-sm z-50" onClick={() => setMsg('')}>{msg}</div>
      )}

      {/* 移动端图层面板 */}
      {showLayers && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50 md:hidden" onClick={() => setShowLayers(false)}>
          <div className="bg-green-900 rounded-2xl p-4 w-full max-w-sm shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <span className="font-bold">图层</span>
              <div className="flex items-center gap-2">
                <button onClick={addLayer} className="px-2 py-1 rounded bg-white/10 text-xs">＋新建</button>
                <button onClick={() => setShowLayers(false)} className="text-white/60 text-xl">×</button>
              </div>
            </div>
            <div className="max-h-[50vh] overflow-y-auto space-y-1">
              {layers.map((l) => (
                <div key={l.id} onClick={() => setActiveLayer(l.id)} className={`p-2 rounded cursor-pointer text-sm flex items-center gap-2 ${activeLayer === l.id ? 'bg-yellow-400/20 ring-1 ring-yellow-400' : 'bg-white/5'}`}>
                  <button onClick={(e) => { e.stopPropagation(); toggleLayerVisible(l); }} className="text-sm">{l.visible ? '👁' : '🚫'}</button>
                  <span className="flex-1 truncate">{l.name}{l.locked ? ' 🔒' : ''}</span>
                </div>
              ))}
              {layers.length === 0 && <div className="text-white/40 text-xs text-center py-2">默认图层</div>}
            </div>
          </div>
        </div>
      )}

      {selectedOwner && (
        <div className="fixed top-16 right-4 w-64 bg-black/80 border border-white/20 rounded-xl p-4 z-50 shadow-xl">
          <div className="flex items-center justify-between mb-2">
            <span className="font-bold text-sm">笔迹归属</span>
            <button onClick={() => setSelectedOwner(null)} className="text-white/50 hover:text-white text-lg">×</button>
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
