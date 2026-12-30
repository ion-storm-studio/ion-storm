import type { Social } from './community.js';
type User = {
  id: string;
  nickname?: string;
  superAdmin: boolean;
  disabledPermanent?: boolean;
  disabledUntil?: string;
  updatedAt: number;
};
export type Entry = { at: number; actor: string; name: string; operation: string; target: string; fields: string };
export function operation(method: string, path: string, data: Record<string, any> = {}) {
  if (method === 'GET' && ['/api/auth/me', '/api/board', '/api/lobby'].includes(path)) return;
  if (/^\/api\/rooms\/[^/]+\/(state|heartbeat)$/.test(path)) return;
  if (method === 'WS' && ['gameStartedAck', 'ping', 'heartbeat'].includes(path)) return;
  const safe = path.replace(/(\/(?:invitations|activations|reserved-room-codes)\/)[^/]+/g, '$1***').slice(0, 130);
  const action = typeof data?.action === 'string' ? data.action : data?.action?.type;
  const target = data?.userId ?? data?.targetId ?? data?.id ?? data?.playerId;
  const fields = Object.keys(data ?? {})
    .filter((k) => /^[a-zA-Z]{1,32}$/.test(k) && !/(password|secret|token|code|key|music|image)/i.test(k))
    .slice(0, 24);
  const debug = Object.entries(data?.debug ?? {})
    .filter(([k, v]) => ['points', 'rating', 'gamesPlayed', 'gamesWon'].includes(k) && typeof v === 'number')
    .map(([k, v]) => k + '=' + v);
  const details = [
    'points',
    'amount',
    'rating',
    'wheelIndex',
    'stage',
    'role',
    'disabledPermanent',
    'superAdmin',
    'popup',
  ]
    .filter((k) => ['number', 'boolean'].includes(typeof data?.[k]))
    .map((k) => k + '=' + data[k]);
  return {
    operation: [method, safe, typeof action === 'string' ? action.slice(0, 48) : ''].join(' ').trim(),
    target: typeof target === 'string' ? target.slice(0, 80) : '',
    fields: [...fields, ...details, ...debug].join(' · '),
  };
}
export function logOperation(s: Social, u: User, op: ReturnType<typeof operation>) {
  if (!u.superAdmin || !op) return;
  (s.audit ??= []).push({ ...op, at: Date.now(), actor: u.id, name: u.nickname || u.id });
}
export function appoint(users: User[], actor: User, id: string) {
  if (!actor.superAdmin || users.filter((u) => u.superAdmin).length !== 1) throw Error('没有可用的超级管理员席位');
  const u = users.find((u) => u.id === id);
  if (!u || u.superAdmin || u.disabledPermanent || (u.disabledUntil && Date.parse(u.disabledUntil) > Date.now()))
    throw Error('请选择另一位未禁用的用户');
  u.superAdmin = true;
  u.updatedAt = Date.now();
}
export function auditView(users: User[], s: Social, actor: User, before: number) {
  if (!actor.superAdmin) throw Error('仅超级管理员可查阅');
  const rows = s.audit ?? [],
    end = Number.isSafeInteger(before) && before > 0 ? Math.min(before, rows.length) : rows.length;
  return {
    admins: users.filter((u) => u.superAdmin).map((u) => ({ id: u.id, name: u.nickname || u.id })),
    entries: rows.slice(Math.max(0, end - 50), end).reverse(),
    before: Math.max(0, end - 50),
  };
}
