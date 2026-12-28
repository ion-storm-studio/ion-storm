import {friends, type Social,type Member} from './community.js';
type Ticket = {id:string;kind:'apply'|'invite'|'approved'|'rejected';expires:number};
export type Gate = {listed:boolean;approval:boolean;salt:string;digest:string;tickets:Ticket[]};
type Table = {code:string;gate?:Gate;creatorAccountId:string;createdAt:number;capacity:number;players:{accountId?:string;nickname:string}[];game?:{status:string};rulesetMode?:string;duelMode?:boolean;disbanded?:boolean};
async function hash(password:unknown,salt:string) {
  if(typeof password!=='string'||password.length>64) throw Error('房间密码最多 64 字');
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  const bytes=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:100000},key,256);
  return Array.from(new Uint8Array(bytes)).join('.');
}
export async function makeGate(body:Record<string,unknown>):Promise<Gate> {
  const salt=crypto.randomUUID();
  return {listed:body.listed!==false,approval:body.approval===true,salt,digest:body.password?await hash(body.password,salt):'',tickets:[]};
}
export function listing(r:Table) {
  if(r.disbanded || (r.game && r.game.status!=='ended') || r.players.length>=r.capacity) return;
  const host=r.players.find(p=>p.accountId===r.creatorAccountId);
  if(!host) return;
  return {code:r.code,host:host.nickname,owner:r.creatorAccountId,created:r.createdAt,count:r.players.length,capacity:r.capacity,
    mode:r.duelMode?'决斗':r.rulesetMode==='custom'?'自定义':'经典',listed:r.gate?.listed!==false,locked:!!r.gate?.digest,approval:!!r.gate?.approval,tickets:r.gate?.tickets??[]};
}
export type Listing=NonNullable<ReturnType<typeof listing>>;
export function lobbyView(s:Social,id:string,rooms:Listing[],member:(id:string)=>Member|undefined) {
  const now=Date.now();
  const members=(ids:string[])=>ids.flatMap(id=>member(id)??[]);
  return {friends:members(friends(s,id)),requests:members(s.links.filter(l=>!l.accepted&&l.to===id).map(l=>l.from)),
    rooms:rooms.filter(r=>r.listed).map(({tickets,owner,...r})=>r),
    alerts:rooms.flatMap(r=>r.tickets.filter(t=>t.expires>now&&(t.kind==='apply'?r.owner===id:t.id===id)).map(t=>({...t,code:r.code,name:t.kind==='apply'?member(t.id)?.nickname:r.host,remaining:t.expires-now}))) };
}
export function roomCommand(r:Table,s:Social,actor:string,body:Record<string,unknown>) {
  const gate=r.gate;
  if(!gate||!listing(r)) throw Error('房间未开放或已满');
  const now=Date.now();
  gate.tickets=gate.tickets.filter(t=>t.expires>now);
  if(body.action==='dismiss') {gate.tickets=gate.tickets.filter(t=>t.id!==actor);return;}
  if(actor!==r.creatorAccountId) throw Error('仅房主可操作');
  const id=String(body.id);
  if(r.players.some(p=>p.accountId===id)) throw Error('玩家已在房内');
  if(body.action==='invite') {
    if(!friends(s,actor).includes(id)) throw Error('请先添加好友');
    if(gate.tickets.some(t=>t.id===id&&t.kind==='invite')) throw Error('邀请已发送');
  } else if(!['approve','reject'].includes(String(body.action))||!gate.tickets.some(t=>t.id===id&&t.kind==='apply')) throw Error('申请已过期');
  gate.tickets=gate.tickets.filter(t=>t.id!==id);
  gate.tickets.push({id,kind:body.action==='invite'?'invite':body.action==='approve'?'approved':'rejected',expires:now+60000});
}
// Invitations are one-use owner permission, tied to the authenticated recipient.
export async function admit(r:Table,id:string,body:Record<string,unknown>) {
  const g=r.gate;
  if(!g||id===r.creatorAccountId||r.players.some(p=>p.accountId===id)) return true;
  if(!listing(r)) throw Error('房间未开放或已满');
  const ticket=g.tickets.find(t=>t.id===id&&t.expires>Date.now());
  if(ticket && (ticket.kind==='invite'||ticket.kind==='approved')) {
    g.tickets=g.tickets.filter(t=>t.id!==id);
    return true;
  }
  if(body.invited) throw Error('邀请或审批已过期');
  if(g.digest && (!body.password || await hash(body.password,g.salt)!==g.digest)) throw Error('请输入正确的房间密码');
  if(!g.approval) return true;
  g.tickets=g.tickets.filter(t=>t.id!==id&&t.expires>Date.now());
  g.tickets.push({id,kind:'apply',expires:Date.now()+60000});
  return false;
}
