import { Request, Response, NextFunction } from 'express';

// 简单的输入校验辅助函数

export function validateUsername(name: string): string | null {
  if (!name || typeof name !== 'string') return '昵称不能为空';
  const trimmed = name.trim();
  if (trimmed.length < 2) return '昵称至少 2 个字符';
  if (trimmed.length > 20) return '昵称最多 20 个字符';
  // 禁止危险字符
  if (/[<>"'\\/]/.test(trimmed)) return '昵称包含非法字符';
  return null;
}

export function validatePassword(pw: string): string | null {
  if (!pw || typeof pw !== 'string') return '密码不能为空';
  if (pw.length < 6) return '密码至少 6 位';
  if (pw.length > 72) return '密码过长';
  return null;
}

export function validateBet(amount: any): string | null {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '下注金额无效';
  if (!Number.isInteger(n)) return '下注金额必须为整数';
  return null;
}

export function validateChat(content: any): string | null {
  if (typeof content !== 'string') return '消息无效';
  const trimmed = content.trim();
  if (trimmed.length === 0) return '消息不能为空';
  if (trimmed.length > 200) return '消息过长（最多 200 字）';
  return null;
}
