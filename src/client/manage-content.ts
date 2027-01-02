import {httpGet,httpPost} from './online.js';
import {clearShop} from './community-data.js';
import {pulseLoading} from './loading.js';
import {escapeHtml as esc,escapeAttr as attr} from './dom.js';
import {message} from './lobby.js';
import {wheels,catalog,type Shop,type Item,type Prize} from '../shared/economy.js';
import type {publicNotices} from '../shared/community.js';

type News=ReturnType<typeof publicNotices>;
const types={frame:'头像框',back:'牌背',color:'昵称颜色',title:'称号',cover:'背景图'};
const options=(list:Record<string,string>,value='')=>Object.entries(list).map(([v,t])=>`<option value="${v}" ${v===value?'selected':''}>${esc(t)}</option>`).join('');
const number=(k:string,n:number)=>`<input aria-label="${k}" name="${k}" type="number" min="0" max="10000000" step="0.01" required value="${n}">`;
export async function manageContent(d:HTMLElement,announcements=false){
  d.innerHTML=`<output role="status"></output>${announcements?'':'<nav><button class="btn primary">商城商品</button><button class="btn">幸运转盘</button></nav>'}<form class="editor"></form>`;
  const form=d.querySelector('form')!,status=d.querySelector('output')!;
  let shop:Shop,news:News,tab=announcements?2:0, selected=0;
  const input=(el:Element,k:string)=>el.querySelector<HTMLInputElement>('[name="'+k+'"]')!;
  function good(item:Item){
    return `<div class="hrow entry" data-item="${item.id}" data-type="${item.type}"><span>${types[item.type]}</span><input name="name" aria-label="商品名" maxlength="24" required value="${attr(item.name)}">
      ${item.type==='color'?`<input type="color" aria-label="昵称颜色" name="color" value="${item.color}">`:''}
      ${number('售价',item.price)} mol Pt<button type="button" class="btn" data-remove>删除</button></div>`;
  }
  function prize(p:Prize){
    return `<div class="hrow entry" data-prize><select aria-label="奖品类型" name="kind">${options({pt:'Pt',item:'随机商品',midnight:'跨年',spring:'春节'},p.pack??(p.amount===undefined?'item':'pt'))}</select>
      <input name="name" aria-label="奖项名" required maxlength="12" value="${attr(p.name)}"><label ${p.amount===undefined?'hidden':''}>${number('数量',p.amount??5)} mol Pt</label>
      <label>权重 ${number('权重',p.odds)}</label><button type="button" class="btn" data-remove>删除</button></div>`;
  }
  function draw(index:number){
    tab=index;
    d.querySelectorAll('nav button').forEach((el,i)=>el.classList.toggle('primary',i===tab));
    if(tab===2){
      form.innerHTML=`<input name="id" type="hidden"><input name="title" placeholder="公告标题" required maxlength="60"><textarea name="text" placeholder="公告正文" required rows="5" maxlength="4000"></textarea>
        <div class="hrow"><label><input name="popup" type="checkbox"> 首次登录弹窗</label><button class="btn primary">发布公告</button><button type="reset" class="btn">新建</button></div>
        ${news.map((n,i)=>`<div class="hrow entry"><strong>${esc(n.title)}</strong><small>${n.popup?'登录弹窗':'仅公告栏'}</small><button type="button" class="btn" data-edit="${i}">编辑</button><button type="button" class="btn" data-delete="${i}">删除</button></div>`).join('')}`;
      return;
    }
    const all=wheels(shop);
    selected=Math.min(selected,all.length-1);
    const current=all[selected];
    const restore=Object.fromEntries(catalog.filter(x=>!shop.catalog.some(y=>x.id===y.id)).map(x=>[x.id,'恢复 '+x.name]));
    form.innerHTML=(tab===0?`<div class="hrow"><select name="newType">${options({color:'昵称颜色',frame:'头像框',back:'牌背',...restore})}</select><input name="tone" type="color" aria-label="装扮主色" value="#217c92"><button type="button" class="btn" data-add>新增商品</button></div>
      <section>${shop.catalog.map(good).join('')}</section>`:`<div class="hrow"><select name="wheelSelect" aria-label="当前转盘">${all.map((w,i)=>`<option value="${i}" ${i===selected?"selected":""}>${esc(w.name)}</option>`).join("")}</select><input name="wheelName" maxlength="24" required aria-label="转盘名称" value="${attr(current.name)}"><button class="btn" type="button" data-new>新建转盘</button><button class="btn" type="button" data-drop ${all.length===1?"disabled":""}>删除转盘</button></div><div class="hrow"><label>每抽 ${number('消费',current.spinCost)} mol Pt</label><label>重复补偿 ${number('补偿',current.duplicate)} mol Pt</label><button type="button" class="btn" data-add>新增奖项</button></div>
      <section>${current.wheel.map(prize).join('')}</section>`)+'<button class="btn primary">保存配置</button>';
  }
  function captureWheel(next:Shop){
    const all=wheels(next),current=all[selected];
    current.name=input(form,'wheelName').value;
    current.spinCost=input(form,'消费').valueAsNumber;current.duplicate=input(form,'补偿').valueAsNumber;
    current.wheel=Array.from(form.querySelectorAll('[data-prize]'),el=>{
      const kind=input(el,'kind').value;
      return {name:input(el,'name').value,odds:input(el,'权重').valueAsNumber,amount:kind==='pt'?input(el,'数量').valueAsNumber:undefined,pack:['spring','midnight'].includes(kind)?kind:undefined};
    });
    Object.assign(next,all[0],{extra:all.slice(1)});
  }
  async function load(){
    ({shop,notices:news}=await httpGet('/api/board'));draw(tab);
  }
  async function save(data:Record<string,unknown>){
    await httpPost('/api/lobby',data);
    if(data.action==='shop') clearShop();
    await load();status.textContent='更改已保存';
  }
  try {await load();}catch(e){status.textContent=message(e);return;}
  d.querySelectorAll<HTMLButtonElement>('nav button').forEach((b,i)=>b.onclick=()=>{pulseLoading();if(tab===1)captureWheel(shop);status.textContent='';draw(i);});
  form.onchange=e=>{const el=e.target as HTMLSelectElement;if(el.name==='wheelSelect'){captureWheel(shop);selected=Number(el.value);draw(1);}if(el.name==='kind')el.parentElement!.querySelector('label')!.hidden=el.value!=='pt';};
  form.onreset=()=>{form.querySelector('button.primary')!.textContent='发布公告';};
  form.onclick=async e=>{
    const b=(e.target as Element).closest('button');if(!b)return;
    if(b.hasAttribute('data-new')||b.hasAttribute('data-drop')){
      if(b.hasAttribute('data-new'))captureWheel(shop);
      const all=wheels(shop);
      if(b.hasAttribute('data-new')){
        if(all.length>=20){status.textContent='最多 20 个转盘';return;}
        selected=all.push({...structuredClone(all[selected]),name:'转盘 '+(all.length+1)})-1;
      }else if(all.length>1&&confirm('删除当前转盘？点击保存配置后生效。')){all.splice(selected,1);selected=0;}else return;
      Object.assign(shop,all[0],{extra:all.slice(1)});draw(1);status.textContent='请保存配置以生效';return;
    }
    if(b.hasAttribute('data-remove'))b.closest('.entry')!.remove();
    if(b.hasAttribute('data-add')){
      const type=input(form,'newType')?.value as Item['type'];
      const color=input(form,'tone')?.value;
      const item=catalog.find(c=>c.id===type)??{id:type+'_'+color?.slice(1),type,color,name:'',price:10};
      form.querySelector('section')!.insertAdjacentHTML('beforeend',tab===0?good(item):prize({name:'奖励',odds:1,amount:5}));
    }
    if(b.dataset.edit){
      const n=news[Number(b.dataset.edit)];
      for(const k of ['id','title','text'] as const)input(form,k).value=n[k];
      input(form,'popup').checked=n.popup;form.querySelector('button.primary')!.textContent='更新公告';input(form,'title').focus();
    }
    if(b.dataset.delete&&confirm('确定删除这条公告？')){
      try{await save({action:'delete',id:news[Number(b.dataset.delete)].id});}catch(e){status.textContent=message(e);}
    }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector<HTMLButtonElement>('button.primary')!;submit.disabled=true;
    try {
      if(tab===2) return await save({action:'publish',id:input(form,'id').value,title:input(form,'title').value,text:input(form,'text').value,popup:input(form,'popup').checked});
      const next=structuredClone(shop);
      if(tab===0) next.catalog=Array.from(form.querySelectorAll<HTMLElement>('[data-item]'),el=>({id:el.dataset.item!,type:el.dataset.type as Item['type'],name:input(el,'name').value,price:input(el,'售价').valueAsNumber,color:input(el,'color')?.value}));
      else captureWheel(next);
      await save({action:'shop',shop:next});
    } catch(e){status.textContent=message(e);}finally{submit.disabled=false;}
  };
}
export async function auditPanel(d:HTMLElement,id:string){
  d.innerHTML='<output role="status"></output><section></section>';
  const content=d.querySelector('section')!,status=d.querySelector('output')!;
  async function load(cursor=0){
    try{
      const data:ReturnType<typeof import('../shared/audit.js').auditView>=await httpGet('/api/audit?before='+cursor);
      content.innerHTML=`<p>超级管理员：${data.admins.map(a=>esc(a.name)+(a.id===id?'（自己）':'')).join('、')}</p>
        ${data.admins.length===1?'<form class="hrow"><input required placeholder="第二位超管的用户 ID"><button class="btn">任命第二位超管</button></form>':''}
        <div class="hrow"><button class="btn" data-refresh>最新记录</button>${data.before?'<button class="btn" data-prev>更早记录</button>':''}</div>
        <table><thead><tr><th>时间</th><th>操作人</th><th>操作请求与目标</th></tr></thead><tbody>${data.entries.map(e=>`<tr><td>${new Date(e.at).toLocaleString()}</td><td><b>${e.actor===id?'自己':'另一位超管'}</b><br>${esc(e.name)}<br><small>${esc(e.actor)}</small></td><td>${esc(e.operation)} ${esc(e.target)}<br><small>${esc(e.fields)}</small></td></tr>`).join('')}</tbody></table>`;
      content.querySelector('[data-prev]')?.addEventListener('click',()=>load(data.before));
      content.querySelector('[data-refresh]')!.addEventListener('click',()=>load());
      content.querySelector('form')?.addEventListener('submit',async e=>{
        e.preventDefault();const userId=content.querySelector('input')!.value.trim();
        try{
          const u=await httpGet('/api/home/'+encodeURIComponent(userId));
          if(confirm('确认将 '+u.nickname+'（'+userId+'）设为第二位超管？该账号将拥有全部管理权限，不能在这里撤销。')){await httpPost('/api/appoint',{userId});status.textContent='任命成功';await load();}
        }catch(err){status.textContent=message(err);}
      });
    }catch(e){status.textContent=message(e);}
  }
  await load();
}
