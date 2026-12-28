import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debugChanges } from '../src/shared/debug-user.js';
import { wallet } from '../src/shared/economy.js';

const user = { points: 41, gamesPlayed: 4, gamesWon: 3, frame: 'ice', owned:['ice'] };
const admin = {superAdmin:true};

test('debug account fields require super admin and an explicit allowlist', () => {
  assert.throws(() => debugChanges({superAdmin:false},user,{points:20}), /超级管理员/);
  assert.throws(() => debugChanges(admin,user,{superAdmin:true}));
  assert.throws(() => debugChanges(admin,user,{owned:['unknown']}));
  assert.throws(() => debugChanges(admin,user,{gamesPlayed:2}));
  assert.equal(debugChanges(admin,user,{rating:-1}).rating,-1);
  assert.throws(() => debugChanges(admin,user,{points:2.123}));
});

test('rank edits preserve legacy Au balance and revoked frames are unequipped', () => {
  const updated = {...user,...debugChanges(admin,user,{points:0,rating:1500,owned:['spring']})};
  assert.equal(wallet(updated).au,41);
  assert.equal(updated.points,0);
  assert.equal(updated.rating,1500);
  assert.equal(updated.frame,undefined);
  assert.deepEqual(updated.owned,['spring']);
});
