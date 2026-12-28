import {httpGet,httpPost} from './online.js';
import {escapeHtml as esc,escapeAttr as attr} from './dom.js';
import {message,panel} from './lobby.js';
import {catalog,type Shop,type Item,type Prize} from '../shared/economy.js';
import type {publicNotices} from '../shared/community.js';

type News=ReturnType<typeof publicNotices>;
const types={frame:'头像框',back:'牌背',color:'昵称颜色',title:'称号',cover:'背景图'};
const options=(list:Record<string,string>,value='')=>Object.entries(list).map(([v,t])=>`<option value="${v}" ${v===value?'selected':''}>${esc(t)}</option>`).join('');
const number=(k:string,n:number)=>`<input aria-label="${k}" name="${k}" type="number" min="0" max="10000000" step="0.01" required value="${n}">`;
export async function manageContent(){
  const d=panel('内容管理',`<nav><button class="btn primary">商城商品</button><button class="btn">抽奖转盘</button><button class="btn">公告栏</button></nav><form class="editor"></form>`);
  const form=d.querySelector('form')!,status=d.querySelector('output')!;
  let shop:Shop,news:News,tab=0;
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
    const restore=Object.fromEntries(catalog.filter(x=>!shop.catalog.some(y=>x.id===y.id)).map(x=>[x.id,'恢复 '+x.name]));
    form.innerHTML=(tab===0?`<div class="hrow"><select name="newType">${options({color:'昵称颜色',frame:'头像框',back:'牌背',...restore})}</select><input name="tone" type="color" aria-label="装扮主色" value="#217c92"><button type="button" class="btn" data-add>新增商品</button></div>
      <section>${shop.catalog.map(good).join('')}</section>`:`<div class="hrow"><label>每抽 ${number('消费',shop.spinCost)} mol Pt</label><label>重复补偿 ${number('补偿',shop.duplicate)} mol Pt</label><button type="button" class="btn" data-add>新增奖项</button></div>
      <section>${shop.wheel.map(prize).join('')}</section>`)+'<button class="btn primary">保存配置</button>';
  }
  async function load(){
    ({shop,notices:news}=await httpGet('/api/board'));draw(tab);
  }
  async function save(data:Record<string,unknown>){
    await httpPost('/api/lobby',data);await load();status.textContent='更改已保存';
  }
  try {await load();}catch(e){status.textContent=message(e);return;}
  d.querySelectorAll<HTMLButtonElement>('nav button').forEach((b,i)=>b.onclick=()=>{status.textContent='';draw(i);});
  form.onchange=e=>{const el=e.target as HTMLSelectElement;if(el.name==='kind')el.parentElement!.querySelector('label')!.hidden=el.value!=='pt';};
  form.onreset=()=>{form.querySelector('button.primary')!.textContent='发布公告';};
  form.onclick=async e=>{
    const b=(e.target as Element).closest('button');if(!b)return;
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
      else {
        next.spinCost=input(form,'消费').valueAsNumber;next.duplicate=input(form,'补偿').valueAsNumber;
        next.wheel=Array.from(form.querySelectorAll('[data-prize]'),el=>{
          const kind=input(el,'kind').value;
          return {name:input(el,'name').value,odds:input(el,'权重').valueAsNumber,amount:kind==='pt'?input(el,'数量').valueAsNumber:undefined,pack:['spring','midnight'].includes(kind)?kind:undefined};
        });
      }
      await save({action:'shop',shop:next});
    } catch(e){status.textContent=message(e);}finally{submit.disabled=false;}
  };
}
