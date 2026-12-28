import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { UserStore } from '../src/server/users.js';
import { applyAction, createGame, enumerateActions } from '../src/shared/engine.js';
import { calculateAwards, metrics } from '../src/shared/personal-score.js';
import { trade, publicStats, wallet, type Economy } from '../src/shared/economy.js';

function match() {
  return createGame({mode:'online', players:[{nickname:'A',accountId:'a'},{nickname:'B',accountId:'b'},{nickname:'CPU',bot:true}],seed:9});
}
test('independent scores exclude bots and use pre-game ratings',()=>{
  const g=match(), [a,b]=g.players;
  a.hand=[]; b.hand=['H^+','H^+'];
  g.scoring!.turns=4;
  Object.assign(metrics(g.scoring!,a.id),{reactions:2.5,functions:4,bombs:3});
  g.winnerId=a.id;
  const result=calculateAwards(g);
  assert.deepEqual(result.map(r=>r.points),[201,1.07]);
  assert.ok(Math.abs(result[0].delta+result[1].delta)<1e-8);
  b.profile={username:'B',role:'normal',color:'#000',hasAdvancedPerk:false,rating:1500};
  assert.equal(calculateAwards(g)[0].points,228.87);
  b.profile.rating=2000;
  assert.ok(calculateAwards(g).every(r=>Number.isFinite(r.points)));
  b.hand=[]; assert.ok(calculateAwards(g).every(r=>!r.points));
  b.bot=true; assert.equal(calculateAwards(g)[0].points,0);
});
test('equal performance follows the smooth two-player curve across both former jumps',()=>{
  const g=match(), [a,b]=g.players;
  a.hand=b.hand=['H^+','H^+'];
  g.scoring!.turns=25;
  for (const p of [a,b]) metrics(g.scoring!,p.id).reactions=10;
  let prev=Infinity;
  for (const d of [-1500,-1001,-1000,-999,0,999,1000,1001,1500]) {
    a.profile={username:'A',role:'normal',color:'#000',hasAdvancedPerk:false,rating:2000+d};
    b.profile={...a.profile,username:'B',rating:2000};
    const [x,y]=calculateAwards(g);
    assert.ok(Math.abs(x.delta-24*(.5-Math.max(.15,Math.min(.85,1/(1+10**(-d/1000))))))<0.01);
    assert.ok(x.delta<=prev && Math.abs(x.delta+y.delta)<1e-10);
    prev=x.delta;
  }
});
test('multiple human opponents contribute individual bounded weights',()=>{
  const g=match(), [a,b,c]=g.players;
  c.bot=false;
  b.profile={username:'B',role:'normal',color:'#000',hasAdvancedPerk:false,rating:500};
  c.profile={...b.profile,username:'C',rating:1500};
  assert.equal(calculateAwards(g)[0].factor,1);
  c.profile.rating=1000000;
  assert.ok(calculateAwards(g).every(r=>Number.isFinite(r.delta)&&Number.isFinite(r.points)));
});
test('multiple reaction groups and extra actions',()=>{
  const g=match(), a=g.players[0];
  a.hand=['H^+','H^+','H^+','Ban'];
  g.zones.solution=['OH^-','OH^-','OH^-'];
  const intent=enumerateActions(g).find(i=>i.type==='play-ion'&&i.count===3)!;
  const next=applyAction(g,a.id,intent).game;
  assert.equal(metrics(next.scoring!,a.id).reactions,7.5);
  assert.equal(next.scoring?.turns,1);
  assert.equal(a.hand.length,4);
});
test('fade and follow score affected ions, not doubled draw amounts; counter belongs to defender',()=>{
  let g=match();const [a,b,c]=g.players;
  a.hand=['Fade','Reverse'];b.hand=['Fade','Ban'];c.bot=false;c.hand=['Acid','Alkali','Ban'];
  g.zones.solution=['Fe^{2+}','Fe^{3+}'];
  g=applyAction(g,a.id,{type:'play-function',card:'Fade'}).game;
  assert.equal(metrics(g.scoring!,a.id).functions,4);
  g=applyAction(g,b.id,{type:'follow-function',card:'Fade'}).game;
  assert.equal(metrics(g.scoring!,b.id).functions,4);
  g=applyAction(g,c.id,{type:'counter-draw',method:'WangZha'}).game;
  assert.equal(metrics(g.scoring!,c.id).bombs,1);
  assert.equal(metrics(g.scoring!,a.id).bombs,0);
});
test('wallet and wheel never change ranking, duplicate prizes convert to Pt',()=>{
  const u:Economy & {points:number;gamesPlayed:number;gamesWon:number}={points:500,gamesPlayed:0,gamesWon:0};
  trade(u,{action:'buy',id:'cover'},()=>0);
  assert.throws(()=>trade(u,{action:'buy',id:'cover'},()=>0));
  trade(u,{action:'spin'},()=>99);trade(u,{action:'spin'},()=>99);
  assert.deepEqual(publicStats(u).packs,['spring']);
  assert.equal(wallet(u).au,190);assert.equal(u.points,500);
  assert.throws(()=>trade(u,{action:'buy',id:'title'},()=>0));
  assert.throws(()=>trade(u,{action:'profile',title:'x'},()=>0));
});
test('settlement survives restart, idempotent, daily grants are not rank',async()=>{
  const filePath=join(await mkdtemp(join(tmpdir(),'ion-test-')),'accounts.json');
  const options={filePath,redisUrl:'',secret:randomUUID(),bootstrapSuperAdminUsername:'TestOwner',bootstrapSuperAdminPassword:randomUUID()};
  const store=new UserStore(options);await store.connect();
  const {user}=await store.login(options.bootstrapSuperAdminUsername,options.bootstrapSuperAdminPassword);
  const a=store.userById(user.id)!;
  const award=calculateAwards(match())[0];award.accountId=user.id;award.points=21.19;award.delta=-12;
  await store.settleGame('test',[award],user.id);
  await store.bulkGrantPoints(a,{targetUserIds:[user.id],distributionMode:'equal',perUserPoints:20});
  const other=new UserStore(options);await other.connect();await other.settleGame('test',[award],user.id);
  const reloaded=other.userById(user.id)!;
  assert.equal(reloaded.points,21.19);assert.equal(wallet(reloaded).au,41.19);assert.equal(reloaded.rating,988);
  assert.equal(publicStats(reloaded).periods[0].games,1);
});
