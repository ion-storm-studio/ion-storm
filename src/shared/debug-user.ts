import { balance, catalog, type Economy } from './economy.js';

type Stats = Economy & { points?: number; gamesPlayed: number; gamesWon: number };
const allowed = new Set<string>([...catalog.map(item => item.id), 'spring', 'midnight']);

// Validate the full patch before changing any account field. Rank must never seed a new wallet.
export function debugChanges(actor: {superAdmin?: boolean}, target: Stats, input: unknown): Partial<Stats> {
  if (input === undefined) return {};
  if (!actor.superAdmin) throw Error('仅超级管理员可调试用户数据');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('调试数据格式错误');
  const result: Partial<Stats> = {};
  for (const [field, value] of Object.entries(input)) {
    if (field === 'owned') {
      if (!Array.isArray(value) || !value.every(id => allowed.has(id) || (typeof id==='string' && target.owned?.includes(id)))) throw Error('包含未知装扮');
      result.owned = [...new Set<string>(value)];
      if (target.frame && !value.includes(target.frame)) result.frame = undefined;
      if (target.back && !value.includes(target.back)) result.back = undefined;
      continue;
    }
    if (field !== 'points' && field !== 'rating' && field !== 'gamesPlayed' && field !== 'gamesWon') throw Error('不支持的调试字段');
    const scale = field === 'points' || field === 'rating' ? 100 : 1;
    if (typeof value !== 'number' || (field !== 'rating' && value < 0) || !Number.isSafeInteger(Math.round(value * scale)) || Math.round(value * scale) / scale !== value) throw Error('积分和水平分最多两位小数，局数须为非负整数');
    result[field] = value;
  }
  if ((result.gamesWon ?? target.gamesWon) > (result.gamesPlayed ?? target.gamesPlayed)) throw Error('胜局不能超过总局数');
  if (result.points !== undefined && target.auCents === undefined) result.auCents = balance(target);
  return result;
}
