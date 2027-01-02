import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import worker from '../worker/index.js';
import { release, outdated } from '../src/shared/android.js';
import { cleanRoomBaseBet } from '../src/shared/room-limits.js';

const env={AUTH_SECRET:randomBytes(32).toString('hex'),BOOTSTRAP_SUPER_ADMIN_USERNAME:'tester',BOOTSTRAP_SUPER_ADMIN_PASSWORD:'LocalTestOnly123!'};
const origin='https://localhost';
const call=(path:string,headers:Record<string,string>={},body?:unknown)=>worker.fetch(new Request('https://example.org'+path,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env);

test('Android update is required only for online play, including legacy WebViews',async()=>{
  for(const path of ['/api/lobby','/api/rooms/123/join','/ws']){
    assert.equal(outdated(origin,null,path),true);
    assert.equal(outdated(origin,String(release.build),path),false);
    assert.equal(outdated(undefined,null,path),false);
    const response=await call(path,{origin});
    assert.equal(response.status,426);
    assert.equal((await response.json()).build,release.build);
  }
  assert.equal((await call('/api/android-version',{origin})).headers.get('access-control-allow-origin'),origin);
  assert.equal((await call('/api/auth/me',{origin})).status,200);
});

test('Worker avatar is separate from public user data and can be replaced and reset',async()=>{
  const login=await call('/api/auth/login',{origin},{username:'tester',password:env.BOOTSTRAP_SUPER_ADMIN_PASSWORD});
  const {token}=await login.json();
  assert.ok(token);
  const headers={authorization:`Bearer ${token}`};
  const save=(avatar:string)=>call('/api/shop',headers,{action:'profile',avatar});
  assert.equal((await save('data:text/html,invalid')).status,400);
  const data='data:image/jpeg;base64,/9j/4AAQ/9k=';
  const {user}=await (await save(data)).json();
  assert.ok(user.avatarKey && !JSON.stringify(user).includes(data));
  const path='/api/avatar/'+user.avatarKey;
  assert.equal((await call(path)).headers.get('content-type'),'image/jpeg');
  const second=await (await save(data)).json();
  assert.notEqual(second.user.avatarKey,user.avatarKey);
  assert.equal((await call(path)).status,404);
  assert.equal((await (await save('')).json()).user.avatarKey,undefined);
  assert.equal((await call('/api/avatar/'+second.user.avatarKey)).status,404);
});

test('editing a duel enforces ordinary and large deal bet limits',()=>{
  const args={maximum:10,canCreateZeroBaseBet:false,capacity:2,initialHandSize:10,value:50,allowDuel:true};
  assert.equal(cleanRoomBaseBet(args).duel,true);
  const edit={...args,capacity:4,allowDuel:false};
  assert.throws(()=>cleanRoomBaseBet(edit));
  assert.throws(()=>cleanRoomBaseBet({...edit,value:10,initialHandSize:30}));
  assert.deepEqual(cleanRoomBaseBet({...edit,value:10}),{baseBet:10,duel:false});
});
