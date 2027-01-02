import type { publicNotices } from '../shared/community.js';
import type { Shop, publicStats } from '../shared/economy.js';
import type { PublicUser } from './types.js';
import { httpGet } from './online.js';

export type Home = ReturnType<typeof publicStats> & Pick<PublicUser,'nickname'|'nicknameColor'|'subtitle'|'frame'|'rating'>;
type Board = { shop: Shop; notices: ReturnType<typeof publicNotices> };

// 仅保留最近一次请求。并发进入共享 Promise；失败、过期和主动失效后均可重新获取。
function recent<T>(ttl: number) {
  let entry: { key: string; until: number; task: Promise<T> } | undefined;
  return {
    clear() { entry = undefined; },
    read(key: string, fetch: () => Promise<T>) {
      if (entry?.key === key && Date.now() < entry.until) return entry.task;
      const task = fetch().then(value => {
        if (entry?.task === task) entry.until = Date.now() + ttl;
        return value;
      }, error => {
        if (entry?.task === task) entry = undefined;
        throw error;
      });
      entry = { key, task, until: Infinity };
      return task;
    },
  };
}

const home = recent<Home>(15_000);
const shop = recent<Shop>(30_000);
export const clearHome = home.clear;
export const clearShop = shop.clear;

export function loadHome(id: string, user?: PublicUser) {
  const version = user?.id === id ? user.updatedAt : '';
  return home.read(`${id}:${version}`, () => httpGet('/api/home/' + encodeURIComponent(id), {background:true}));
}

// 公告的已读状态按账号实时读取，只复用响应中的公共商城配置。
export function loadBoard(): Promise<Board> {
  const request: Promise<Board> = httpGet('/api/board');
  void shop.read('shop', () => request.then(board => board.shop)).catch(() => {});
  return request;
}

export function loadShop() {
  return shop.read('shop', async () => (await httpGet('/api/board', {background:true})).shop);
}

export function prefetchCommunity(user: PublicUser) {
  void loadShop().catch(() => {});
  // 超管的主页访问会写入操作日志，仅在实际进入时请求。
  if (!user.superAdmin) void loadHome(user.id, user).catch(() => {});
}
