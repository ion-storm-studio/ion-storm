import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAutoPlay, importReplay } from '../src/client/replay-data.js';
import { applyAction, createGame } from '../src/shared/engine.js';
import { buildGameLogCsv } from '../src/shared/game-log.js';

// fe2e60c local format: no snapshot or wait column. Include quoted names and a system row.
const legacy = '\uFEFF' + [
  '序号,记录类型,时间(UTC+8),对局ID,模式,房间号,用户,昵称,身份组,操作,数量,卡牌,操作结果,剩余卡牌,溶液区,生成物区,剩余出牌数,倍率',
  '1,开局,2026-05-01T10:00:00.000+08:00,g1,本地,,系统,,,创建对局,,,玩家 2 人,,,,1,1',
  '2,发牌,2026-05-01T10:00:00.000+08:00,g1,本地,,"甲,一","甲,一",,初始发牌,2,Fe³⁺ 强酸,发牌,Fe³⁺ 强酸,,,1,1',
  '3,发牌,2026-05-01T10:00:00.010+08:00,g1,本地,,乙,乙,,初始发牌,2,OH⁻ 逆转,发牌,OH⁻ 逆转,,,0,1',
  '4,操作,2026-05-01T10:00:01.260+08:00,g1,本地,,"甲,一","甲,一",,打出离子牌,1,Fe³⁺,完成,强酸,(SO₄²⁻ H⁺),(Ag⁺ Cl⁻) (Au),0,1',
  '5,终局,2026-05-01T10:00:02.000+08:00,g1,本地,,乙,乙,,对局结束,,,乙获胜,,,,0,1',
].join('\r\n');

test('legacy events retain independent hands, seats, grouped zones, notes and timestamp deltas', () => {
  const frames = importReplay(legacy);
  assert.equal(canAutoPlay(frames), true);
  assert.deepEqual(frames.map(f => f.waitMs), [0, 0, 10, 1250, 740]);
  assert.deepEqual(frames[0].game.players.map(p => p.nickname), ['甲,一', '乙']);
  assert.deepEqual(frames[0].game.players[0].hand, []);
  assert.deepEqual(frames[2].game.players[0].hand, ['Fe^{3+}', 'Acid']);
  assert.equal(frames[2].game.currentPlayer, 1);
  const step = frames[3].game;
  assert.deepEqual(step.players.map(p => p.hand), [['Acid'], ['OH^-', 'Reverse']]);
  assert.deepEqual(step.zones.solution, ['SO_4^{2-}', 'H^+']);
  assert.deepEqual(step.zones.products.map(p => p.cards), [['Ag^+', 'Cl^-'], ['Au']]);
  assert.match(step.log[0], /打出离子牌.*Fe³⁺/);
  assert.deepEqual(frames[4].game.players[1].hand, []);
  assert.deepEqual(frames[4].game.zones.products, []);
});

test('missing time column, partial gaps, invalid or decreasing times keep all steps manual', () => {
  for (const csv of [
    legacy.split('\r\n').map(line => line.replace(/^([^,]+,[^,]+,)[^,]+,/, '$1')).join('\r\n'),
    ...['', '无效', '2026-05-01T09:59:59+08:00'].map(t => legacy.replace('2026-05-01T10:00:00.010+08:00', t)),
  ]) {
    const frames = importReplay(csv);
    assert.equal(canAutoPlay(frames), false);
    assert.equal(frames.length, 5);
    assert.equal(frames[4].game.log[0], '乙 · 对局结束 · 乙获胜');
  }
});

test('current snapshots retain explicit waits but cannot autoplay with a missing timestamp', () => {
  const game = createGame({ mode: 'local', players: [{nickname:'甲'}, {nickname:'乙'}] });
  const end = applyAction(game, game.players[game.currentPlayer].id, {type:'pass'}).game;
  const events = end.eventLog!.filter(e => e.snapshot);
  events[1].waitMs = 650;
  const csv = buildGameLogCsv(end);
  const frames = importReplay(csv);
  assert.equal(canAutoPlay(frames), true);
  assert.equal(frames.length, events.length);
  assert.equal(frames[1].waitMs, 650);
  assert.deepEqual(frames[1].game, JSON.parse(JSON.stringify(events[1].snapshot)));
  const manual = importReplay(csv.replaceAll(/,\d{4}-\d\d-\d\dT[\d:.]+\+08:00,/g, ',,'));
  assert.equal(canAutoPlay(manual), false);
  assert.equal(manual[1].waitMs, 650);
  assert.deepEqual(manual[1].game, frames[1].game);
});

test('invalid CSV and mixed games still fail validation', () => {
  assert.throws(() => importReplay('a,b\n1,2'));
  assert.throws(() => importReplay(legacy.replace(',g1,', ',other,')));
  assert.throws(() => importReplay('回放快照\n{}'));
});
