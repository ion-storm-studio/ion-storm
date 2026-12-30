import { wheels,defaultShop, type Shop, type Item, type Prize } from './economy.js';
export type Notice = {id:string;title:string;text:string;popup:boolean;at:number;seen:string[]};
export type Member = {id:string;nickname:string};
export type Social = {audit?:import('./audit.js').Entry[];shop:Shop; notices:Notice[]; links:{from:string;to:string;accepted:boolean}[]};
export const newSocial = ():Social => ({shop:structuredClone(defaultShop),notices:[],links:[]});
export function friends(s:Social,id:string) {
  return s.links.filter(l=>l.accepted && (l.from===id || l.to===id)).map(l=>l.from===id?l.to:l.from);
}
function text(value:unknown,max:number) {
  if(typeof value!=='string'||!value.trim()||value.length>max) throw Error('请填写有效内容，最多 '+max+' 字');
  return value.trim();
}
function amount(n:number) {
  if(!Number.isFinite(n)||n<0||n>1e7||Math.round(n*100)/100!==n) throw Error('金额须为非负数，最多两位小数');
  return n;
}
function validateShop(input:Shop,old:Shop):Shop {
  if(input.revision!==old.revision) throw Error('配置已变化，请刷新后再试');
  if(!Array.isArray(input.catalog)||input.catalog.length>200||!Array.isArray(input.wheel)||!input.wheel.length||input.wheel.length>10) throw Error('转盘需保留 1 至 10 个奖项，商品上限 200');
  const ids=new Set<string>();
  const catalog=input.catalog.map(({id,type,name,price,color}):Item=>{
    const builtIn=defaultShop.catalog.find(x=>x.id===id);
    if(typeof id!=='string'||ids.has(id)||!(builtIn ? builtIn.type===type : (type==='color' && /^color_[a-z0-9_]{1,32}$/.test(id)) || ((type==='frame'||type==='back') && id.startsWith(type+'_') && /^(frame|back)_[0-9a-f]{6}$/.test(id)))) throw Error('商品 ID 重复或类型不符');
    ids.add(id);
    if(type==='color' && (typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))) throw Error('请选择颜色');
    return {id,type,name:text(name,24),price:amount(price),color:type==='color'?color:undefined};
  });
  if(input.extra!==undefined&&(!Array.isArray(input.extra)||input.extra.length>=20))throw Error('最多设置 20 个转盘');
  const [main,...extra]=wheels(input).map(w=>{
  if(!Array.isArray(w.wheel)||!w.wheel.length||w.wheel.length>10)throw Error('每个转盘需要 1 至 10 个奖项');
  const wheel=w.wheel.map((p):Prize=>{
    if(!Number.isInteger(p.odds)||p.odds<1||p.odds>100000) throw Error('权重必须是 1 至 100000 的整数');
    if(p.pack!==undefined&&!['spring','midnight'].includes(p.pack)) throw Error('未知主题');
    return {name:text(p.name,12),odds:p.odds,pack:p.pack,amount:p.pack||p.amount===undefined?undefined:amount(p.amount)};
  });
  return {name:text(w.name,24),wheel,spinCost:amount(w.spinCost),duplicate:amount(w.duplicate)};
  });
  if(new Set([main,...extra].map(w=>w.name)).size!==extra.length+1)throw Error('转盘名称不可重复');
  return {catalog,...main,extra,revision:old.revision+1};
}
export function socialCommand(s:Social,actor:{id:string;superAdmin?:boolean},body:Record<string,any>,exists:(id:string)=>boolean) {
  const {action,id}=body;
  if(action==='seen') {
    for(const n of s.notices) if(n.popup && Array.isArray(body.ids)&&body.ids.includes(n.id)&&!n.seen.includes(actor.id)) n.seen.push(actor.id);
    return;
  }
  if(['request','accept','decline'].includes(action)) {
    if(typeof id!=='string'||!exists(id)||id===actor.id) throw Error('目标玩家无效');
    const link=s.links.find(l=>l.from===id&&l.to===actor.id||l.to===id&&l.from===actor.id);
    if(link?.accepted) throw Error('已经是好友');
    if(action==='request') {
      if(link) throw Error('已有好友申请，请查看好友列表');
      s.links.push({from:actor.id,to:id,accepted:false});
    } else {
      if(!link||link.to!==actor.id) throw Error('没有收到该申请');
      if(action==='accept') link.accepted=true;
      else s.links.splice(s.links.indexOf(link),1);
    }
    return;
  }
  if(!actor.superAdmin) throw Error('仅超级管理员可管理');
  if(action==='shop') {s.shop=validateShop(body.shop,s.shop);return;}
  const n=s.notices.find(n=>n.id===id);
  if(id && !n) throw Error('公告已删除');
  if(action==='delete'&&n) s.notices.splice(s.notices.indexOf(n),1);
  else if(action==='publish') {
    const fields={title:text(body.title,60),text:text(body.text,4000),popup:body.popup===true};
    if(n) Object.assign(n,fields);
    else s.notices.unshift({...fields,id:crypto.randomUUID(),at:Date.now(),seen:[]});
  } else throw Error('未知操作');
}
export function publicNotices(s:Social,viewer?:string) {
  return s.notices.map(({seen,...n})=>({...n,unread:!!viewer&&n.popup&&!seen.includes(viewer)}));
}
