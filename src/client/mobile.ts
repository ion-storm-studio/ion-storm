import { Capacitor } from '@capacitor/core';
import { officialServer,release,outdated } from '../shared/android.js';
export const android = Capacitor.getPlatform() === 'android';
const key = 'ionStormServer';
export const endpoint = android ? localStorage.getItem(key) || officialServer : '';
let required='', dismissed='';
function promptUpgrade(){
  if(!required || document.querySelector('.android-update'))return;
  const dialog=document.createElement('dialog');
  dialog.className='community android-update';
  dialog.innerHTML=`<h2>安卓版 v${required} 已发布</h2><p>更新后才能联机。本地游戏仍可使用。</p><div class="hrow"><button class="btn">稍后更新</button><a class="btn primary" href="${officialServer}/IonStorm-${required}.apk">下载更新</a></div>`;
  dialog.querySelector('button')!.onclick=()=>dialog.close();
  dialog.onclose=()=>{dismissed=required;dialog.remove();};
  document.body.append(dialog);
  dialog.showModal();
}
async function checkUpdate(){
  try{
    const res=await fetch(officialServer+'/api/android-version',{cache:'no-store'});
    if(!res.ok)return;
    const info=await res.json();
    if(info.build>release.build && /^\d+\.\d+\.\d+$/.test(info.version)){
      required=info.version;
      if(required!==dismissed)promptUpgrade();
    }
  }catch{ /* 离线仍允许本地游戏 */ }
}
export function startMobileChecks(restore:()=>void){
  if(!android)return;
  const resume=()=>{if(!document.hidden){void checkUpdate();restore();}};
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);
  window.setInterval(resume,300000);
  void checkUpdate();
}
export async function apiFetch(path: string, init?: RequestInit) {
  if(!android)return fetch(path,init);
  if(required && outdated('https://localhost',null,path.split('?')[0])){
    if(!path.includes('alerts=1'))promptUpgrade();
    throw Error('请更新安卓版后联机');
  }
  const headers=new Headers(init?.headers);
  headers.set('X-Ion-Android-Build',String(release.build));
  const response=await fetch(endpoint+path,{...init,headers});
  if(response.status===426)void checkUpdate();
  return response;
}
export function configureServer(raw:string) {
  const url = raw.trim() ? new URL(raw.trim()) : null;
  if (url && (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)) throw Error('请填写 HTTPS 服务器根地址');
  const origin = url?.origin ?? officialServer;
  if (!android || origin === endpoint) return;
  localStorage.removeItem('ionStormAuthToken');
  localStorage.setItem(key,origin);
  location.reload();
}
