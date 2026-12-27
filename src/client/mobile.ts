import { Capacitor } from '@capacitor/core';
export const android = Capacitor.getPlatform() === 'android';
const key = 'ionStormServer';
export const endpoint = android ? localStorage.getItem(key) ?? '' : '';
export function apiFetch(path: string, init?: RequestInit) {
  if (android && !endpoint) throw Error('请在设置中填写联机服务器地址');
  return fetch(endpoint + path,init);
}
export function configureServer(raw:string) {
  const url = raw.trim() ? new URL(raw.trim()) : null;
  if (url && (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)) throw Error('请填写 HTTPS 服务器根地址');
  const origin = url?.origin ?? '';
  if (!android || origin === endpoint) return;
  localStorage.removeItem('ionStormAuthToken');
  localStorage.setItem(key,origin);
  location.reload();
}
