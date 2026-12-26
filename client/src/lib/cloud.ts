// 云端备份同步：把画布数据镜像到 WorkBuddy 云服务（数据库 + 对象存储）
// 注意：云服务是独立账号体系，需要用户在云服务侧登录（WorkBuddy 账号）后，
// 才能写入云数据库。本模块是「本地主存储 + 云端备份」的云端那一半。
import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';

// 来自 workbuddy_cloud_service 激活返回的 publicConfig
const publicConfig = {
  endpoint: 'https://co-draw-canvas.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_3h3uSbHu9TOUMvxdneFWc4_TN8SnNShsTZ7w1YPNM4bpvmaA5eJ0S0i',
};

export const cloud = createWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
  publishableKey: publicConfig.publishableKey,
});

// 是否已在云服务登录（独立于棋牌网站的 JWT 登录）
export async function cloudSignedIn(): Promise<boolean> {
  try {
    const { data } = await cloud.auth.getSession();
    return !!data;
  } catch {
    return false;
  }
}

// 云端登录入口：跳转到 WorkBuddy 授权页
export async function cloudSignIn(): Promise<void> {
  const back = new URL(location.href);
  back.pathname = '/canvas';
  for (const key of ['code', 'state', 'provider']) back.searchParams.delete(key);
  const { data, error } = await cloud.auth.signInWithOAuth({
    provider: 'workbuddy',
    redirectTo: back.toString(),
  });
  if (error) throw error;
  location.assign(data.url);
}

// 处理云登录回调（在画板页入口调用）
export async function handleCloudCallback(): Promise<boolean> {
  const url = new URL(location.href);
  if (!url.searchParams.has('code') && !url.searchParams.has('error')) return false;
  const provider = url.searchParams.get('provider');
  if (provider !== 'workbuddy') return false;
  const { data: session, error } = await cloud.auth.handleWorkBuddyCallback();
  if (error || !session) return false;
  for (const key of ['code', 'state', 'provider']) url.searchParams.delete(key);
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}

// 镜像一条笔迹到云数据库（仅本人，author_id 需等于云 auth.uid()）
export async function mirrorStroke(stroke: any): Promise<void> {
  const { data: session } = await cloud.auth.getSession();
  if (!session) return; // 未登录云端则跳过（本地主存储已保存）
  await (cloud.database as any).from('canvas_strokes').insert({
    id: stroke.id,
    author_id: session.user.id,
    layer_id: stroke.layer_id,
    brush_type: stroke.brush_type,
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
    points: JSON.stringify(stroke.points),
  });
}

// 镜像一条文字
export async function mirrorText(text: any): Promise<void> {
  const { data: session } = await cloud.auth.getSession();
  if (!session) return;
  await (cloud.database as any).from('canvas_texts').insert({
    id: text.id,
    author_id: session.user.id,
    layer_id: text.layer_id,
    x: text.x,
    y: text.y,
    content: text.content,
    font: text.font,
    color: text.color,
  });
}

// 镜像一条贴图
export async function mirrorSticker(sticker: any): Promise<void> {
  const { data: session } = await cloud.auth.getSession();
  if (!session) return;
  await (cloud.database as any).from('canvas_stickers').insert({
    id: sticker.id,
    author_id: session.user.id,
    layer_id: sticker.layer_id,
    image_url: sticker.image_url,
    x: sticker.x,
    y: sticker.y,
    scale: sticker.scale,
    rotation: sticker.rotation,
    cost: sticker.cost,
  });
}

// 镜像图层
export async function mirrorLayer(layer: any): Promise<void> {
  const { data: session } = await cloud.auth.getSession();
  if (!session) return;
  await (cloud.database as any).from('canvas_layers').insert({
    id: layer.id,
    author_id: session.user.id,
    name: layer.name,
    sort_order: layer.sort_order,
  });
}
