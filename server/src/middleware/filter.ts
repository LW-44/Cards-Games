// 聊天内容过滤（敏感词过滤，可扩展为完整词库）
const BANNED_WORDS = [
  '傻逼', 'sb', 'fuck', 'shit', '操你', '妈的', '滚蛋', '垃圾玩意',
  'nmsl', '草泥马', '去死', '智障', '脑残', '白痴',
];

export function filterChat(content: string): { filtered: string; blocked: boolean } {
  let filtered = content;
  let blocked = false;
  for (const word of BANNED_WORDS) {
    if (content.toLowerCase().includes(word.toLowerCase())) {
      filtered = filtered.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***');
      blocked = true;
    }
  }
  return { filtered, blocked };
}

// 举报原因合法性检查
export function validReportReason(reason: string): boolean {
  const valid = ['辱骂', '作弊', '广告', '骚扰', '其他'];
  return valid.includes(reason);
}
