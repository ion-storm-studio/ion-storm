import { debugging } from './festival.js';
import { wheels,money,type Shop } from '../shared/economy.js';
import { LABELS } from '../shared/cards.js';
import { escapeHtml as esc, escapeAttr as attr } from './dom.js';
import { httpPost } from './online.js';
import { clearHome, clearShop, loadHome, loadShop, type Home } from './community-data.js';
import { pulseLoading, withLoading } from './loading.js';
import { hangLantern, packs, selectPack, applyPack } from './festival.js';
import type { PublicUser } from './types.js';
import { endpoint } from './mobile.js';

export function avatar(name:string, frame?:string, key?:string) {
  const content=key?`<img alt="" src="${attr(endpoint)}/api/avatar/${encodeURIComponent(key)}">`:esc(Array.from(name.trim())[0] ?? '?');
  return `<span class="account-avatar" style="${frame?.match(/^frame_[0-9a-f]{6}$/)?'box-shadow:0 0 0 3px #'+frame.slice(6):''}" data-frame="${attr(frame ?? '')}" aria-hidden="true">${content}</span>`;
}
const types = {frame:'头像框',color:'昵称颜色',back:'牌背',title:'称号',cover:'背景图'};
function products(user:PublicUser, shop:Shop) {
  const goods = shop.catalog.map(item=>{
    const owned = user.owned?.includes(item.id);
    const custom = item.type === 'title' || item.type === 'cover';
    const active = item.type === 'color' ? item.color === user.nicknameColor : (item.type==='back'||item.type==='frame') && user[item.type] === item.id;
    const preview = item.type === 'frame' ? avatar(user.nickname,item.id,user.avatarKey) : item.type === 'back' ? `<i class="deck-sample ${item.id}" style="${item.id.startsWith('back_')?'background:linear-gradient(45deg,#16172c,#'+item.id.slice(5)+')':''}"></i>` :
      item.type === 'color' ? `<i class="tone-sample" style="background:${item.color}"></i>` : item.type === 'title' ? 'Aa' : '▧';
    return `<article><div class="goods-art">${preview}</div><div><small>${types[item.type]}</small><strong>${esc(item.name)}</strong></div>
      <button class="btn" data-command="${!owned?'buy':custom?'edit':'equip'}" data-id="${item.id}">${!owned?money(item.price):custom?'编辑':active?'卸下':'装备'}</button></article>`;
  }).join('');
  return `<div class="goods">${goods}</div>`;
}
function store(user:PublicUser, tab:string, shop:Shop,index:number) {
  if (tab==='商品') return products(user,shop);
  if (tab==='主题套装') return `<div class="pack-list">${Object.entries(packs).map(([id,name])=>{
    const locked=id!=='normal'&&!debugging()&&!user.owned?.includes(id);
    const equipped=(document.documentElement.dataset.pack??'normal')===id;
    return `<button class="btn" data-pack-choice="${id}" ${locked?'disabled':''}>${name} · ${locked?'未获得':equipped?'已装备':'装备'}</button>`;
  }).join('')}</div>`;
  const all=wheels(shop),{spinCost,wheel,duplicate}=all[index];
  const step=360/wheel.length, total=wheel.reduce((n,w)=>n+w.odds,0);
  const colors=wheel.map((_,i)=>['#206965','#94314e','#395888','#804420','#4d3874'][i%5]+' '+i*step+'deg '+(i+1)*step+'deg').join(',');
  const label=(w:Shop['wheel'][number])=>w.amount!==undefined?money(w.amount):esc(w.name);
  return `<select aria-label="选择转盘" data-wheel>${all.map((w,i)=>`<option value="${i}" ${i===index?"selected":""}>${esc(w.name)}</option>`).join("")}</select><div class="luck"><div class="dial"><div class="wheel" style="background:conic-gradient(from ${ -step/2 }deg,${colors})">${wheel.map((w,i)=>`<b style="transform:rotate(${i*step}deg) translateY(-86px)">${label(w)}</b>`).join('')}</div></div>
      <div><h3>奖励概率</h3>${wheel.map(w=>`<p>${label(w)}<b>${Number((w.odds*100/total).toFixed(4))}%</b></p>`).join('')}<small>商品从未拥有的款式中随机抽取。商品已集齐或主题重复时，折算为 ${money(duplicate)}。</small>
      <button class="btn primary" data-command="spin">抽一次 · ${money(spinCost)}</button></div></div>`;
}
function homepage(h:Home, mine:boolean,id:string) {
  const best = h.best;
  const favorite = best ? `${esc(LABELS[best.card] ?? (best.card==='WangZha'?'王炸':best.card))} · ${best.plays} 次 · 胜局占比 ${(best.wins/best.plays*100).toFixed(1)}%` : '暂无出牌记录';
  return `<div class="homepage"><section><div class="cover">${h.cover?`<img src="${attr(h.cover)}" alt="主页背景">`:''}</div>
    <div class="identity"><div class="portrait">${avatar(h.nickname,h.frame,h.avatarKey)}</div><div><h2 class="nickname-text" style="--nickname-color:${attr(h.nicknameColor)}">${esc(h.nickname)}</h2>${esc(h.subtitle || '玩家')}<small> · ID: ${esc(id)}</small></div></div>
    <p>${esc(h.signature || '还没有填写个性签名')}</p>${mine?'<button class="btn" data-command="edit">编辑主页</button>':'<button class="btn" data-command="request">添加好友</button>'}</section>
    <section><h3>战绩 <small>水平分 ${(h.rating??1000).toFixed(2)}</small></h3>
    <table><thead><tr><th>时间</th><th>胜局 / 对局</th><th>胜率</th><th>积分</th></tr></thead><tbody>
    ${h.periods.map((p,i)=>`<tr><td>${['近 7 天','近 30 天','总计'][i]}</td><td>${p.wins} / ${p.games}</td><td>${p.games?(100*p.wins/p.games).toFixed(1)+'%':'–'}</td><td>${p.points.toFixed(2)}</td></tr>`).join('')}</tbody></table>
    <div class="hrow"><h3>分数趋势</h3><select aria-label="统计周期" data-period><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="0">全部历史</option></select></div><div data-chart>${trend(h,7)}</div>
    <h3>擅长卡牌</h3><p>${favorite}</p><h3>主题套装</h3><p>${h.packs.map(id=>id==='spring'?'春节':'跨年').join(' · ') || '暂无'}</p></section></div>`;
}
async function compress(file:File,portrait=false) {
  if (file.size>12*1024*1024) throw Error('请选择 12 MB 以内的图片');
  const image = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width=portrait?144:640; c.height=portrait?144:360;
  const scale = Math.max(c.width/image.width,c.height/image.height);
  const w=image.width*scale, h=image.height*scale;
  c.getContext('2d')!.drawImage(image,(c.width-w)/2,(c.height-h)/2,w,h);
  image.close();
  for (const q of [.85,.65,.45,.25]) {
    const src=c.toDataURL('image/jpeg',q);
    if(src.length<(portrait?16000:80000)) return src;
  }
  throw Error('图片过大，请更换图片');
}

export function openCommunity(id:string, initial:PublicUser | undefined, update:(u:PublicUser)=>void) {
  const dialog=document.createElement('dialog');
  dialog.className='community';
  dialog.innerHTML=`<header><h2></h2>${initial?`<strong>${money(initial.au ?? 0)}</strong>`:''}<button class="btn" data-command="close" aria-label="关闭">×</button></header>
    <output role="status"></output><div data-content></div>`;
  const status=dialog.querySelector('output')!;
  const content=dialog.querySelector<HTMLElement>('[data-content]')!;
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  let shop:Shop,index=0;
  dialog.onchange=e=>{
    const el=e.target as HTMLSelectElement;
    if(el.matches('[data-wheel]')&&user){if(busy){el.value=String(index);return;}index=Number(el.value);pulseLoading();drawShop();}
    if(el.matches('[data-period]')&&home){pulseLoading();dialog.querySelector('[data-chart]')!.innerHTML=trend(home,Number(el.value));}
  };
  let user=initial, tab='商品', busy=false, home:Home | undefined;
  const mine = () => !!user && id===user.id;
  function show(html:string, message='') {
    dialog.querySelector('h2')!.textContent=id?'个人主页':'商城';
    status.textContent=message;
    content.innerHTML=html;
    const icon=dialog.querySelector<HTMLElement>('.portrait .account-avatar');
    if (icon) hangLantern(icon);
  }
  function drawShop(message='') {
    status.textContent=message;
    content.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(button=>{
      const active=tab===button.dataset.tab;
      button.classList.toggle('primary',active);
      button.setAttribute('aria-pressed',String(active));
    });
    content.querySelector('[data-products]')!.innerHTML=store(user!,tab,shop,index);
  }
  async function load(message='') {
    show('', '加载中…');
    if (id) {
      home=await withLoading(loadHome(id,user),dialog);
      if(dialog.open) show(homepage(home,mine(),id),message);
    } else {
      if (!user) throw Error('请先登录');
      shop=await withLoading(loadShop(),dialog);
      if(!dialog.open) return;
      index=Math.min(index,wheels(shop).length-1);
      show(`<nav>${['商品','幸运转盘','主题套装'].map(name=>`<button class="btn" data-tab="${name}">${name}</button>`).join('')}</nav><div data-products></div>`);
      drawShop(message);
    }
  }
  function error(e:unknown){status.textContent=e instanceof Error?e.message:'操作失败';}
  pulseLoading();
  void load().catch(error);
  dialog.onclick=async event=>{
    const btn=(event.target as Element).closest('button');
    if (!btn || busy) return;
    const {command,tab:next,id:item,packChoice}=btn.dataset;
    if(command==='close') return dialog.close();
    if(!user){error(Error('请先登录'));return;}
    busy=true;
    try {
      if(command==='request'){await httpPost('/api/lobby',{action:'request',id});btn.textContent='申请已发送';btn.disabled=true;return;}
      if(next){if(tab!==next){tab=next;pulseLoading();drawShop();}return;}
      if(packChoice){
        if(user.superAdmin)await withLoading(httpPost('/api/local-action',{action:'切换主题:'+packChoice}),dialog);
        selectPack(packChoice);applyPack();update(user);return drawShop();
      }
      if(command==='edit') {
        pulseLoading();
        if(!home) home=await withLoading(loadHome(user.id,user),dialog);
        if(!dialog.open)return;
        id=user.id;
        show(`<div class="home-edit"><label>个性签名<input maxlength="80" name="signature" value="${attr(home?.signature??'')}"></label>
        ${user.owned?.includes('title')?`<label>自定义称号<input name="title" maxlength="24" value="${attr(user.title??'')}"></label>`:''}
        <label>更换头像（居中裁剪）<input type="file" accept="image/*" data-avatar></label>
        ${home?.avatarKey?'<label><input type="checkbox" data-reset-avatar> 恢复默认头像</label>':''}
        ${user.owned?.includes('cover')?'<label>主页背景图<input type="file" accept="image/*" data-cover></label><label><input type="checkbox" data-reset-cover> 恢复默认背景</label>':''}
        <button class="btn primary" data-command="profile">保存</button></div>`);
        return;
      }
      const body:Record<string,unknown>={action:command,wheelIndex:index,id:item,revision:id?undefined:shop?.revision};
      if(command==='profile') {
        dialog.querySelectorAll<HTMLInputElement>('input[name]').forEach(el=>body[el.name]=el.value);
        for(const field of ['avatar','cover']){
          const image=dialog.querySelector<HTMLInputElement>(`[data-${field}]`)?.files?.[0];
          if(image)body[field]=await withLoading(compress(image,field==='avatar'),dialog);
          else if(dialog.querySelector(`[data-reset-${field}]:checked`))body[field]='';
        }
      }
      const result=await httpPost('/api/shop',body);
      user=result.user as PublicUser;
      clearHome();
      update(user);
      if(!dialog.open)return;
      dialog.querySelector('header strong')!.textContent=money(user.au??0);
      if(command==='spin') {
        const dial=dialog.querySelector<HTMLElement>('.wheel')!;
        const animation=dial.animate([{rotate:'0deg'},{rotate:`${1440-result.index*360/wheels(shop)[index].wheel.length}deg`}],{duration:2300,easing:'cubic-bezier(.15,.7,.1,1)',fill:'forwards'});
        await animation.finished;
        status.textContent='获得：'+result.message;
      } else if(command==='profile') await load(result.message);
      else drawShop(result.message);
    } catch(e) {
      if(e instanceof Error && e.message.includes('商城已更新')) clearShop();
      error(e);
    } finally {busy=false;}
  };
}
function trend(h:Home,days:number){
  const history=h.history??[], start=Date.now()-days*86400000;
  const first=days?history.findIndex(p=>p.at>=start):0;
  if(first<0)return '<p>此时段暂无分数变动记录</p>';
  const list=history.slice(first);
  if(!list.length)return '<p>此时段暂无分数变动记录</p>';
  if(first>0)list.unshift({...history[first-1],at:start});
  const end=list[list.length-1],date=(t:number)=>new Date(t).toLocaleDateString();
  const labels=list.map(p=>new Date(p.at).toLocaleString());
  return (['points','rating'] as const).map((k,i)=>{
    const values=list.map(p=>p[k]),lo=values.reduce((a,b)=>Math.min(a,b)),hi=values.reduce((a,b)=>Math.max(a,b));
    const xy=list.map((p,j)=>[10+340*(p.at-list[0].at)/(end.at-list[0].at||1),hi===lo?42:74-64*(values[j]-lo)/(hi-lo)]);
    return `<strong>${i?'水平分':'积分'} · ${end[k].toFixed(2)}</strong><small>　${lo.toFixed(2)} ~ ${hi.toFixed(2)}</small>
      <svg viewBox="0 0 360 84" style="display:block;width:100%;color:${i?'#9a79df':'#27999a'}"><path d="M10 10H350M10 42H350M10 74H350" stroke="currentColor" opacity=".2"/><polyline points="${xy.join(' ')}" fill="none" stroke="currentColor" stroke-width="2"/>${xy.map(([x,y],j)=>`<circle cx="${x}" cy="${y}" r="3" fill="currentColor"><title>${labels[j]} · ${values[j].toFixed(2)}</title></circle>`).join('')}</svg>`;
  }).join('')+`<small>${date(list[0].at)} 至 ${date(end.at)}</small>`;
}
