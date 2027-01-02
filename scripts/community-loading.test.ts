import assert from 'node:assert/strict';
import {test} from 'node:test';
import {installBridge, type AppBridge} from '../src/client/context.js';

// Node 测试进程只模拟加载条和网络层使用的浏览器接口。
const bar = {
  visible: true,
  setAttribute() {}, toggleAttribute() {},
  matches() { return this.visible; },
  showPopover() { this.visible=true; },
  hidePopover() { this.visible=false; },
};
Object.assign(globalThis, {
  document: {cookie:'',getElementById:()=>bar},
  localStorage: {getItem:()=>null,setItem(){}},
  window: {setTimeout,clearTimeout},
});
installBridge({authToken:()=>''} as AppBridge);
const {setLoadingInGame,withLoading,pulseLoading}=await import('../src/client/loading.js');
const {loadBoard,loadHome,loadShop,clearShop,clearHome}=await import('../src/client/community-data.js');
const {httpGet}=await import('../src/client/online.js');

test('loading tracks concurrent work, ignores background polls and resets across games',async t=>{
  setLoadingInGame(false);
  assert.equal(bar.visible,false);
  let resolve!:()=>void;
  const slow=withLoading(new Promise<void>(done=>resolve=done));
  await assert.rejects(withLoading(Promise.reject(Error('offline'))));
  assert.equal(bar.visible,true);
  setLoadingInGame(true);
  pulseLoading();
  await withLoading(Promise.resolve());
  assert.equal(bar.visible,false);
  setLoadingInGame(false);
  assert.equal(bar.visible,false);
  t.mock.method(globalThis,'fetch',async()=>Response.json({}));
  const poll=httpGet('/api/lobby?alerts=1',{background:true});
  assert.equal(bar.visible,false);
  await poll;
  const page=httpGet('/api/leaderboard');
  assert.equal(bar.visible,true);
  resolve();
  await slow;
  await page;
  assert.equal(bar.visible,false);
});

test('shop reuses the board response, home shares pending reads, invalidation and errors allow retries',async t=>{
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async(path:string)=>{
    calls.push(path);
    if(path==='/api/home/missing') return Response.json({error:'未找到'},{status:404});
    return Response.json(path==='/api/board'?{shop:{revision:calls.length},notices:[]}:{nickname:'玩家'});
  });
  const board=loadBoard();
  assert.equal((await loadShop()).revision,1);
  await board;
  await loadShop();
  assert.equal(calls.length,1);
  clearShop();
  assert.equal((await loadShop()).revision,2);
  await Promise.all([loadHome('a'),loadHome('a')]);
  await loadHome('a');
  assert.equal(calls.length,3);
  clearHome();
  await loadHome('a');
  await loadHome('b');
  await assert.rejects(loadHome('missing'));
  await assert.rejects(loadHome('missing'));
  assert.deepEqual(calls.slice(3),['/api/home/a','/api/home/b','/api/home/missing','/api/home/missing']);
});
