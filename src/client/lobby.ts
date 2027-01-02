import {httpGet,httpPost} from './online.js';
import {loadBoard} from './community-data.js';
import {withLoading} from './loading.js';
import {escapeHtml as esc,escapeAttr as attr} from './dom.js';
import type {lobbyView} from '../shared/lobby.js';
import type {Member,publicNotices} from '../shared/community.js';
import './lobby.css';

type View=ReturnType<typeof lobbyView>;
type News=ReturnType<typeof publicNotices>;
const post=(action:string,data:Record<string,unknown>)=>httpPost('/api/lobby',{action,...data});
export const message=(e:unknown)=>e instanceof Error?e.message:'操作失败';
export function panel(title:string,html:string) {
  const d=document.createElement('dialog');
  d.className='community hall';
  d.innerHTML=`<header><h2>${title}</h2><button type="button" class="btn" data-close>关闭</button></header><output role="status"></output>${html}`;
  d.querySelector('[data-close]')!.addEventListener('click',()=>d.close());
  document.body.append(d);
  d.onclose=()=>d.remove();
  d.showModal();
  syncTray();
  return d;
}
export function newsHtml(notices:News) {
  return notices.map(n=>`<article><strong>${esc(n.title)}</strong><small>${new Date(n.at).toLocaleString('zh-CN')}</small><p>${esc(n.text)}</p></article>`).join('')||'<p>暂无公告</p>';
}
export async function showNews() {
  const board=document.getElementById('bulletins');
  if(!board)return;
  try {board.innerHTML=newsHtml((await loadBoard()).notices);}
  catch(e){board.textContent=message(e);}
}
export async function loginNotices(userId:string) {
  const {notices}=await loadBoard();
  const unread=notices.filter(n=>n.unread);
  if(!unread.length||current()!==userId)return;
  panel('新公告',newsHtml(unread));
  await post('seen',{ids:unread.map(n=>n.id)});
}
let current:()=>string|undefined,join:(code:string,password:string,invited:boolean)=>Promise<void>;
let active:HTMLDialogElement|undefined,refresh:(view:View)=>void;
let serial=0, polling=false;
const tray=document.createElement('aside');
tray.id='room-notices';
tray.setAttribute('popover','manual');
function syncTray(){
  const parent=Array.from(document.querySelectorAll('dialog[open]')).pop()??document.body;
  if(tray.parentElement!==parent)parent.append(tray);
  if(tray.childElementCount&&!tray.matches(':popover-open'))tray.showPopover();
  if(!tray.childElementCount&&tray.matches(':popover-open'))tray.hidePopover();
}
function clearTray(){tray.replaceChildren();syncTray();}
export function watchLobby(user:typeof current,enter:typeof join) {
  current=user;join=enter;
  document.body.append(tray);
  window.setInterval(()=>{
    if(!polling && current()) void poll();
    if(!current() && tray.childElementCount) clearTray();
  },3000);
  window.setInterval(()=>{
    tray.querySelectorAll<HTMLElement>('[data-until]').forEach(row=>{
      const seconds=Math.ceil((Number(row.dataset.until)-Date.now())/1000);
      if(seconds<=0)row.remove();else row.querySelector('time')!.textContent=seconds+'s';
    });
    syncTray();
  },500);
}
async function poll() {
  const id=current(),run=++serial;
  if(!id){clearTray();return;}
  try {
    polling=true;
    const view:View=await httpGet(active?.open?'/api/lobby':'/api/lobby?alerts=1',{background:true}).finally(()=>{if(run===serial)polling=false;});
    if(id!==current()||run!==serial)return;
    if(active?.open&&view.rooms) refresh(view);
    const keys=new Set<string>();
    for(const a of view.alerts){
      const key=[a.id,a.code,a.kind,a.expires].join('/');
      keys.add(key);
      if(Array.from(tray.children).some(n=>(n as HTMLElement).dataset.key===key))continue;
      const row=document.createElement('section');
      row.dataset.key=key;row.dataset.until=String(Date.now()+a.remaining);
      const apply=a.kind==='apply',denied=a.kind==='rejected';
      const text=apply?'申请加入':denied?'拒绝了你的申请':a.kind==='approved'?'已同意你加入':'邀请你加入';
      row.innerHTML=`<strong>${esc(a.name??'房主')} ${text} · ${esc(a.code)}</strong> <time>${Math.ceil(a.remaining/1000)}s</time>
        <div>${denied?'':`<button class="btn primary" data-yes>${apply?'同意':'加入'}</button>`}<button class="btn">${denied?'知道了':'拒绝'}</button></div><output></output>`;
      row.onclick=async e=>{
        e.stopPropagation();
        const b=(e.target as Element).closest('button');if(!b||id!==current())return;
        b.disabled=true;
        try {
          if(apply)await post(b.hasAttribute('data-yes')?'approve':'reject',{code:a.code,id:a.id});
          else if(b.hasAttribute('data-yes')) {await join(a.code,'',true);active?.close();}
          else await post('dismiss',{code:a.code});
          row.remove();void poll();
        }catch(e){row.querySelector('output')!.textContent=message(e);b.disabled=false;}
      };
      tray.append(row);
    }
    for(const row of Array.from(tray.children))if(!keys.has((row as HTMLElement).dataset.key!))row.remove();
    syncTray();
  } catch(e){if(active?.open)active.querySelector('output')!.textContent=message(e);}
}
export function openHall(create:()=>void,hostCode?:string) {
  const d=active=panel(hostCode?'邀请好友 · '+esc(hostCode):'联机大厅',`
    ${hostCode?'':`<div class="hrow"><button class="btn primary" data-create>创建房间</button>
      <form class="hrow" id="direct"><input name="code" required inputmode="numeric" pattern="[0-9]+" placeholder="房间号" aria-label="房间号"><input type="password" name="password" maxlength="64" placeholder="房间密码（可选）" autocomplete="off"><button class="btn">加入房间</button></form></div>
      <div class="hrow filters"><h3>开放房间</h3><select aria-label="模式"><option value="">全部模式</option><option>经典</option><option>自定义</option><option>决斗</option></select>
      <select aria-label="限制"><option>全部房间</option><option>无需密码</option><option>直接加入</option></select>
      <select aria-label="排序"><option>最新创建</option><option>人数最多</option><option>空位最多</option></select></div><div class="room-list"></div>`}
    <div class="hrow"><h3>好友</h3><form class="hrow" id="lookup"><input required name="q" placeholder="搜索昵称或 ID"><button class="btn">搜索</button></form></div>
    <div id="matches"></div><div id="requests"></div><div id="friends"></div>`);
  const status=d.querySelector('output')!;
  const form=d.querySelector<HTMLFormElement>('#direct');
  const options=d.querySelectorAll('select');
  function update(selector:string,html:string) {
    const el=d.querySelector<HTMLElement>(selector)!;
    if(el.innerHTML!==html)el.innerHTML=html;
  }
  function people(list:Member[],ops:string[]) {
    return list.map(m=>`<div class="hrow entry"><strong>${esc(m.nickname)}</strong><small>${esc(m.id)}</small>${ops.map(op=>`<button class="btn" data-op="${op}" data-id="${attr(m.id)}">${op}</button>`).join('')}</div>`).join('');
  }
  refresh=view=>{
    if(form){
      const [mode,gate,order]=Array.from(options);
      const rooms=view.rooms.filter(r=>(!mode.value||r.mode===mode.value)&&(!gate.selectedIndex||!r.locked&&(gate.selectedIndex===1||!r.approval)));
      rooms.sort((a,b)=>order.selectedIndex===2?b.capacity-b.count-a.capacity+a.count:order.selectedIndex===1?b.count-a.count:b.created-a.created);
      update('.room-list',rooms.map(r=>`<div class="hrow entry"><strong>${esc(r.code)} · ${esc(r.host)}</strong><span>${r.mode} · ${r.count}/${r.capacity} ${r.locked?'需密码':''} ${r.approval?'需审批':''}</span><button class="btn" data-room="${attr(r.code)}" data-lock="${r.locked}">${r.approval?'申请加入':'加入'}</button></div>`).join('')||'<p>暂无符合条件的房间</p>');
      options.forEach(o=>o.onchange=()=>refresh(view));
    }
    update('#requests',view.requests.length?'<h4>好友申请</h4>'+people(view.requests,['接受','拒绝']):'');
    update('#friends',people(view.friends,hostCode?['邀请']:[])||'<p>暂无好友</p>');
  };
  d.onsubmit=async e=>{
    e.preventDefault();const data=new FormData(e.target as HTMLFormElement);
    try {
      if(e.target===form){d.close();await join(String(data.get('code')),String(data.get('password')),false);return;}
      const {matches}=await httpGet('/api/lobby?q='+encodeURIComponent(String(data.get('q')).trim()));
      update('#matches',people((matches??[]).filter((m:Member)=>m.id!==current()),['添加好友'])||'<p>未找到其他玩家</p>');
    } catch(e){status.textContent=message(e);}
  };
  d.onclick=async e=>{
    const b=(e.target as Element).closest('button');if(!b)return;
    if(b.hasAttribute('data-create')) {d.close();create();return;}
    const {room,lock,op,id}=b.dataset;
    if(room&&form){
      const pass=form.querySelector<HTMLInputElement>('[name=password]')!;
      form.querySelector<HTMLInputElement>('[name=code]')!.value=room;
      if(lock==='true'){pass.focus();status.textContent='请在上方输入房间密码后加入';return;}
      pass.value='';form.requestSubmit();return;
    }
    if(!op)return;
    try {
      const action=op==='邀请'?'invite':op==='添加好友'?'request':op==='接受'?'accept':'decline';
      await post(action,{id,code:action==='invite'?hostCode:undefined});
      status.textContent=op==='邀请'?'邀请已发送，60 秒内有效':op==='添加好友'?'好友申请已发送':'已处理';
      void poll();
    }catch(e){status.textContent=message(e);}
  };
  void withLoading(poll(), d);
}
