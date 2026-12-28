import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newSocial,publicNotices,socialCommand} from '../src/shared/community.js';
import {makeGate,roomCommand,admit,listing,lobbyView} from '../src/shared/lobby.js';
import {awardPlayer,trade,wallet} from '../src/shared/economy.js';
import {festivalTime,lunarMidnight} from '../src/client/festival-time.js';

const admin={id:'a',superAdmin:true}, user={id:'b'};
const exists=(id:string)=>['a','b'].includes(id);
const makeTable=async()=>({code:'123456',capacity:2,players:[{accountId:'a',nickname:'A'}],creatorAccountId:'a',createdAt:1,
  gate:await makeGate({listed:false,approval:true,password:'test'})});
test('private rooms, password and owner approval',async()=>{
  const r=await makeTable(),s=newSocial();
  assert.equal(lobbyView(s,'b',[listing(r)!],()=>undefined).rooms.length,0);
  await assert.rejects(admit(r,'b',{password:'bad'}));
  assert.equal(await admit(r,'b',{password:'test'}),false);
  assert.throws(()=>roomCommand(r,s,'b',{action:'approve',id:'b'}));
  roomCommand(r,s,'a',{action:'approve',id:'b'});
  assert.equal(await admit(r,'b',{}),true);
  await assert.rejects(admit(r,'b',{}));
  r.players.push({accountId:'b',nickname:'B'});
  assert.equal(listing(r),undefined);
  assert.equal(await admit(r,'b',{}),true);
});
test('only accepted friends can receive a 60-second invitation',async()=>{
  const r=await makeTable(),s=newSocial();
  socialCommand(s,user,{action:'request',id:'a'},exists);
  const invite=()=>roomCommand(r,s,'a',{action:'invite',id:'b'});
  assert.throws(invite);
  socialCommand(s,admin,{action:'accept',id:'b'},exists);
  const now=Date.now();invite();
  assert.ok(r.gate.tickets[0].expires>=now+60000&&r.gate.tickets[0].expires<=Date.now()+60000);
  r.gate.tickets[0].expires=Date.now();
  assert.equal(lobbyView(s,'b',[listing(r)!],()=>undefined).alerts.length,0);
  await assert.rejects(admit(r,'b',{invited:true}));
});
test('announcements are per account; editing does not reset reads',()=>{
  const s=newSocial(),data={action:'publish',title:'标题',text:'正文',popup:true};
  assert.throws(()=>socialCommand(s,user,data,exists));
  socialCommand(s,admin,data,exists);
  const id=s.notices[0].id;
  socialCommand(s,user,{action:'seen',ids:[id]},exists);
  socialCommand(s,admin,{...data,id,text:'更新'},exists);
  assert.equal(publicNotices(s,'b')[0].unread,false);
  assert.equal(publicNotices(s,'a')[0].unread,true);
  socialCommand(s,admin,{action:'delete',id},exists);
  assert.equal(s.notices.length,0);
});
test('shop prices, weighted spins and rating below zero',()=>{
  const s=newSocial();
  const payload={action:'shop',shop:{...s.shop,spinCost:1.25,wheel:[{name:'奖励',odds:3,amount:2.13}]}};
  assert.throws(()=>socialCommand(s,user,payload,exists));
  socialCommand(s,admin,payload,exists);
  const u={rating:0,points:10,auCents:200,gamesWon:0,gamesPlayed:0};
  assert.throws(()=>trade(u,{action:'spin',revision:0},()=>0,s.shop));
  assert.equal(trade(u,{action:'spin'},n=>n-1,s.shop).message,'2.13 mol Pt');
  assert.equal(wallet(u).au,2.88);
  awardPlayer(u,{id:'b',points:2.5,rating:0,delta:-12,factor:1,stats:{reactions:0,functions:0,bombs:0,cards:{}}},false,1);
  assert.deepEqual([u.rating,u.points,wallet(u).au],[-12,12.5,5.38]);
});
test('rain starts on lunar month 12 day 23 and includes the entire lantern festival',()=>{
  const day=86400000;
  for(const [year,days] of [[2027,7],[2030,8]]) {
    const ny=lunarMidnight(year),start=ny-days*day,end=ny+15*day;
    for(const boundary of [start,end])assert.notEqual(festivalTime(boundary-1,true).rain,festivalTime(boundary,true).rain);
    assert.equal(festivalTime(start,true).rain,true);
    assert.equal(festivalTime(end,true).rain,false);
  }
});
