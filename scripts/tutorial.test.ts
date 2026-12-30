import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { UserStore } from '../src/server/users.js';
import { finishLesson, lesson, type LessonFrame } from '../src/shared/tutorial.js';
import { trade, publicStats, wallet, type Economy } from '../src/shared/economy.js';
import { newSocial, socialCommand } from '../src/shared/community.js';

function solve(stage: number) {
  const moves: number[] = [];
  for (let i = 0; i < 20; i++) {
    const state = lesson(stage, moves);
    if (state.won) return moves;
    assert.ok(state.hint >= 0);
    moves.push(state.hint);
  }
  throw Error('关卡未完成');
}
const low = [0, 1, 2, 3, 0, 2, 0, 0, 0, 0, 0],
  high = [1, 2, 3, 4, 0, 2, 1, 0];
const account = () => ({ points: 10, gamesPlayed: 0, gamesWon: 0, ...({} as Economy) });
test('tutorial animation frames preserve seats, include replies and match settlement replay', () => {
  for (const stage of [1, 2, 3, 4, 5]) {
    const moves = stage === 5 ? high : solve(stage);
    let state = lesson(stage, [], {username:'student'});
    for (const move of moves) {
      const frames: LessonFrame[] = [];
      const before = state.game;
      const previousReply = state.reply;
      state = lesson(stage, [move], {cursor:state,frames});
      assert.equal(state.game.players[0].nickname,'student');
      if(state.last && !state.done)assert.ok(previousReply);
      assert.equal(frames.at(-1)?.game, state.last ?? state.game);
      frames.forEach(({ game }, i) => {
        assert.equal(game.id, before.id);
        assert.equal(game.revision, before.revision + i + 1);
        assert.deepEqual(game.players.map(p => p.id), before.players.map(p => p.id));
      });
      if (stage === 1 && state.moveCount === 1) assert.equal(frames.length, 2);
      if (state.opening) {
        assert.equal(state.opening.before.currentPlayer, 1);
        assert.equal(state.opening.before.id, state.game.id);
        assert.equal(state.game.pendingDraw?.functionCard, 'Fade');
      }
      if (before.players[0].hand.includes('U')) {
        assert.equal(frames.filter(f => f.game.tableFx?.radiation?.length).length, 3);
      }
    }
    assert.ok(state.won);
    assert.equal(state.score, lesson(stage, moves).score);
  }
});
test('guided stages, one-time full clear and replaying the final only grant improvements', () => {
  const u = account();
  assert.throws(() => finishLesson(u, 1, []));
  assert.throws(() => finishLesson(u, 1, [2]));
  assert.throws(() => finishLesson(u, 5, [3, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  for (let i = 1; i <= 4; i++) {
    const path = solve(i);
    assert.equal(finishLesson(u, i, path).reward, 20);
    assert.equal(finishLesson(u, i, path).reward, 0);
  }
  const first = finishLesson(u, 5, low);
  assert.equal(first.bonus, true);
  assert.equal(first.reward, 346.22);
  assert.equal(finishLesson(u, 5, high).reward, 924.56);
  assert.equal(finishLesson(u, 5, low).reward, 0);
  assert.equal(finishLesson(u, 5, high).reward, 0);
  assert.equal(u.points, 1360.78);
  assert.equal(wallet(u).au, u.points);
  assert.equal(wallet(u).rating, 1000);
  assert.equal(publicStats(u).history.at(-1)?.points, u.points);
});
test('reaction lessons use real zones, turn direction and counter effects', () => {
  const enough = lesson(3, [0, 0]).last!;
  assert.deepEqual(enough.zones.solution, ['Ag^+']);
  assert.equal(enough.actionPoints, 2);
  assert.equal(lesson(3, [0, 0, 0]).last!.pendingDraw?.remaining, 2);
  assert.equal(lesson(4, [0]).last!.currentPlayer, 2);
  for (const count of [6, 7]) {
    const counter = lesson(3, solve(3).slice(0, count)).last!;
    assert.equal(counter.pendingDraw, undefined);
    assert.equal(counter.zones.products.length + counter.zones.solution.length, 0);
  }
});
test('additional wheel validates weights and uses its own cost and prizes', () => {
  const s = newSocial(),
    u = account(),
    actor = { id: 'x', superAdmin: true };
  const shop = {
    ...s.shop,
    extra: [{ name: '第二盘', spinCost: 2, duplicate: 4, wheel: [{ name: '奖励', amount: 7, odds: 1 }] }],
  };
  const save = () => socialCommand(s, actor, { action: 'shop', shop }, () => true);
  save();
  trade(u, { action: 'spin', wheelIndex: 1, revision: 1 }, () => 0, s.shop);
  assert.equal(wallet(u).au, 15);
  assert.throws(() => trade(u, { action: 'spin', wheelIndex: 2 }, () => 0, s.shop));
  shop.revision = 1;
  shop.extra[0].wheel[0].odds = 0;
  assert.throws(save);
});
test('two super administrators share persistent audit records; ordinary accounts cannot appoint or read', async () => {
  const options = {
    secret: randomBytes(40).toString('hex'),
    filePath: join(await mkdtemp(join(tmpdir(), 'ion-users-')), 'users.json'),
    redisUrl: '',
    bootstrapSuperAdminPassword: randomBytes(24).toString('hex'),
  };
  const db = new UserStore(options);
  await db.connect();
  const owner = db.userById('u_initial_super_admin')!;
  const invite = await db.upsertInvitation(owner, {});
  const registered = await db.register('secondadmin', 'TestAccount123!', '小明', invite.code);
  const other = db.userById(registered.user.id)!;
  assert.throws(() => db.audit(other, 0));
  await assert.rejects(db.appoint(other, owner.id));
  await db.appoint(owner, other.id);
  await assert.rejects(db.appoint(owner, 'third'));
  await db.record(owner, 'PATCH', '/api/users/abc', { password: 'sensitive', debug: { points: 42 } });
  await db.record(other, 'DELETE', '/api/invitations/sensitive');
  const loaded = new UserStore(options);
  await loaded.connect();
  for (const actor of [owner, other]) {
    const audit = loaded.audit(loaded.userById(actor.id)!, 0);
    assert.equal(audit.admins.length, 2);
    assert.deepEqual(
      audit.entries.map((e) => e.actor),
      [other.id, owner.id],
    );
    assert.ok(!JSON.stringify(audit).includes('sensitive'));
  }
});
