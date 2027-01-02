import { round, type Award } from './personal-score.js';

export type Item = {id:string;name:string;price:number;type:'frame'|'back'|'color'|'title'|'cover';color?:string};
export type Prize = {name:string;odds:number;amount?:number;pack?:string};
export type Wheel = {name:string;wheel:Prize[];spinCost:number;duplicate:number};
export function wheels(shop:Shop):Wheel[]{
  const {name='幸运转盘',spinCost,duplicate,wheel}=shop;
  return [{name,spinCost,duplicate,wheel},...shop.extra??[]];
}
export type Shop = {name?:string;extra?:Wheel[];catalog:Item[];wheel:Prize[];spinCost:number;duplicate:number;revision:number};
export const money = (n:number) => n.toFixed(2)+' mol Pt';
export const catalog:Item[] = [
  {id:'corona', type:'frame', name:'日冕', price:120},
  {id:'ice', type:'frame', name:'冰晶', price:100},
  {id:'ruby', type:'color', name:'石榴红', price:50, color:'#be2945'},
  {id:'azure', type:'color', name:'孔雀蓝', price:50, color:'#087da1'},
  {id:'aurora', type:'back', name:'极光', price:150},
  {id:'ember', type:'back', name:'赤焰', price:150},
  {id:'title', type:'title', name:'自定义称号', price:200},
  {id:'cover', type:'cover', name:'自定义主页背景图', price:300},
];
export const wheel:Prize[] = [
  {name:'5.00 mol Pt', odds:45, amount:5}, {name:'商品', odds:17},
  {name:'15.00 mol Pt', odds:25, amount:15}, {name:'跨年', odds:1, pack:'midnight'},
  {name:'50.00 mol Pt', odds:11, amount:50}, {name:'春节', odds:1, pack:'spring'},
];
export const defaultShop:Shop = {catalog,wheel,spinCost:20,duplicate:30,revision:0};
export interface Economy {
  history?:{at:number;points:number;rating:number}[];
  tutorial?:{completed:number[];best:number;bonus:boolean};
  auCents?: number;
  rating?: number;
  owned?: string[];
  frame?: string;
  avatarKey?: string;
  back?: string;
  signature?: string;
  cover?: string;
  recent?: {at:number; won:boolean; points:number}[];
  mastery?: Record<string, {plays:number; wins:number}>;
}
type Account = Economy & {points?:number; gamesPlayed:number; gamesWon:number; nicknameColor?:string; title?:string};
export function balance(u: Account) {
  return u.auCents ?? Math.max(0, Math.round((u.points ?? 0) * 100));
}
export function wallet(u: Account) {
  return {tutorial:u.tutorial,au:balance(u)/100, rating:u.rating ?? 1000, owned:u.owned ?? [], frame:u.frame, avatarKey:u.avatarKey, back:u.back};
}
export function checkpoint(u:Account,at:number){
  const list=u.history??=[];
  const points=u.points??0,rating=u.rating??1000,last=list.at(-1);
  if(!last||last.points!==points||last.rating!==rating) list.push({at,points,rating});
}
export function awardPlayer(u: Account, a: Award, won: boolean, now: number) {
  checkpoint(u,now-1);
  u.auCents = balance(u) + Math.round(a.points * 100);
  u.points = round((u.points ?? 0) + a.points);
  u.rating = (u.rating ?? 1000) + a.delta;
  checkpoint(u,now);
  u.gamesPlayed++;
  if (won) u.gamesWon++;
  u.recent = (u.recent ?? []).filter(m => m.at > now - 30 * 86400000);
  u.recent.push({at:now, won, points:a.points});
  const mastery = u.mastery ??= {};
  for (const [id, count] of Object.entries(a.stats.cards)) {
    if (!id.startsWith(':')) continue;
    const stat = mastery[id] ??= {plays:0,wins:0};
    stat.plays += count;
    if (won) stat.wins += count;
  }
}
export function publicStats(u: Account, now = Date.now()) {
  const periods = [7,30].map(days => {
    const games = (u.recent ?? []).filter(m => m.at > now - days * 86400000);
    return {games:games.length,wins:games.filter(m=>m.won).length,points:round(games.reduce((n,m)=>n+m.points,0))};
  });
  periods.push({games:u.gamesPlayed,wins:u.gamesWon,points:u.points ?? 0});
  const best = Object.entries(u.mastery ?? {}).sort(([,a],[,b]) => b.wins / b.plays - a.wins / a.plays || b.plays - a.plays)[0];
  return { avatarKey:u.avatarKey, history:u.history??[], periods, best:best && {card:best[0].slice(1), ...best[1]}, signature:u.signature, cover:u.cover,
    packs:(u.owned ?? []).filter(id=>id==='spring'||id==='midnight') };
}
export function trade(u: Account, body: Record<string,unknown>, random: (limit:number)=>number, shop:Shop = defaultShop) {
  const {catalog} = shop;
  if (body.revision !== undefined && body.revision !== shop.revision) throw Error('商城已更新，请重新打开');
  const item = catalog.find(x=>x.id===body.id);
  const owned = u.owned ??= [];
  const pay = (price:number) => {
    if (balance(u) < Math.round(price * 100)) throw Error('Pt 余额不足');
    u.auCents = balance(u) - Math.round(price * 100);
  };
  if (body.action === 'spin') {
    const selected=body.wheelIndex===undefined?0:Number(body.wheelIndex);
    const config=wheels(shop)[selected];
    if(!Number.isInteger(selected)||!config)throw Error('转盘不存在');
    const {wheel,spinCost,duplicate}=config;
    pay(spinCost);
    let roll = random(wheel.reduce((sum,p)=>sum+p.odds,0));
    const index = wheel.findIndex(x=>(roll -= x.odds) < 0);
    const prize = wheel[index];
    const pool = catalog.filter(x=>!owned.includes(x.id));
    const grant = prize.pack ?? (prize.amount !== undefined ? undefined : pool[random(pool.length || 1)]?.id);
    if (grant && !owned.includes(grant)) {
      owned.push(grant);
      return {index, message:catalog.find(x=>x.id===grant)?.name ?? prize.name};
    }
    const amount = prize.amount ?? duplicate;
    u.auCents = balance(u) + Math.round(amount * 100);
    return {index,message:money(amount)};
  }
  if (body.action === 'profile') {
    const signature = String(body.signature ?? '').trim();
    if (signature.length > 80) throw Error('签名最多 80 字');
    const title = String(body.title ?? '').trim();
    if (title.length > 24 || (body.title !== undefined && !owned.includes('title'))) throw Error('称号不可用');
    const cover = String(body.cover ?? '');
    if (body.cover !== undefined && (!owned.includes('cover') || (cover && !/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]{1,80000}$/.test(cover)))) throw Error('背景图不可用或过大');
    u.signature = signature;
    if (body.title !== undefined) u.title = title || undefined;
    if (body.cover !== undefined) u.cover = cover || undefined;
    return {message:'主页已保存'};
  }
  if (!item) throw Error('商品不存在');
  if (body.action === 'buy') {
    if (owned.includes(item.id)) throw Error('已拥有该商品');
    pay(item.price);
    owned.push(item.id);
    return {message:'购买成功'};
  }
  if (body.action !== 'equip' || !owned.includes(item.id)) throw Error('请先购买');
  if (item.type === 'frame' || item.type === 'back') u[item.type] = u[item.type] === item.id ? undefined : item.id;
  if (item.type === 'color') u.nicknameColor = u.nicknameColor === item.color ? undefined : item.color;
  return {message:'装扮已更新'};
}
