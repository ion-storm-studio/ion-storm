import { parse } from "csv-parse/browser/esm/sync";
import { cardText, LABELS } from "../shared/cards.js";
import type { CardInstance, CustomRuntimeState, PlayerState } from "../shared/types.js";

// A replay only needs display data. Older CSVs have no deck, RNG or executable rules.
type ReplayCard = string | CardInstance;
type ReplayPlayer = Pick<PlayerState, "id" | "nickname" | "accountId"> & { hand: ReplayCard[] };
export interface ReplayGame {
  id: string;
  players: ReplayPlayer[];
  currentPlayer: number;
  actionPoints: number;
  zones: { solution: ReplayCard[]; products: { label: string; cards: ReplayCard[] }[]; drawPile?: ReplayCard[] };
  log: string[];
  custom?: CustomRuntimeState;
}
export type Frame = { game: ReplayGame; timestamp?: number; waitMs?: number; note?: string; legacyActor?: string };

export function canAutoPlay(frames: Frame[]): boolean {
  let previous = -Infinity;
  for (const { timestamp, waitMs } of frames) {
    if (timestamp === undefined || !Number.isFinite(timestamp) || timestamp < previous ||
        waitMs === undefined || !Number.isFinite(waitMs) || waitMs < 0) return false;
    previous = timestamp;
  }
  return frames.length > 0;
}

export function validateFrames(frames: Frame[]): Frame[] {
  if (!Array.isArray(frames) || !frames.length) throw Error("记录没有回放快照，请导入包含快照的对局 CSV。");
  const validCards = (cards: ReplayCard[]) => Array.isArray(cards) && cards.every(c => typeof c === "string" || typeof c?.cardId === "string");
  frames.forEach(({ game: g }, i) => {
    if (typeof g?.id !== "string" || !g.id || g.id !== frames[0].game.id || !Array.isArray(g.players) || !Number.isInteger(g.currentPlayer) || !g.players[g.currentPlayer] ||
        !g.players.every(p => typeof p?.nickname === "string" && typeof p.id === "string" && validCards(p.hand)) ||
        !validCards(g.zones?.solution) || !Array.isArray(g.zones.products) || !g.zones.products.every(p => validCards(p?.cards)) ||
        !Array.isArray(g.log) || !Number.isFinite(g.actionPoints)) throw Error(`第 ${i+1} 帧数据不完整`);
  });
  return frames;
}

type CsvRow = Record<string, string>;
const cardIds = new Map(Object.keys(LABELS).map(id => [cardText(id), id]));

function readCards(value: string): string[] {
  return (value.match(/\S+/g) ?? []).map(label => cardIds.get(label) ?? label);
}

function readGroups(value: string): string[] {
  if (!value) return [];
  if (!value.startsWith('(') || !value.endsWith(')')) throw Error('卡牌分组格式错误');
  return value.slice(1, -1).split(/\)\s+\(/);
}

// fe2e60c exports the event actor's full hand and the two public zones, not a snapshot.
// Collect the seats first so that seeking back to the opening never changes the viewpoint.
function legacyReader(rows: CsvRow[]) {
  const first = rows[0];
  const required = ['记录类型', '对局ID', '昵称', '操作', '操作结果', '剩余卡牌', '溶液区', '生成物区', '剩余出牌数'];
  if (!required.every(key => Object.hasOwn(first, key))) throw Error('记录没有可识别的回放快照或旧版对局数据。');
  const seats = new Map<string, number>();
  const players: ReplayPlayer[] = [];
  const identity = (row: CsvRow) => row['用户'] || row['昵称'];
  for (const row of rows) {
    if (!row['昵称'] || seats.has(identity(row))) continue;
    if (players.length >= 10) throw Error('旧版对局人数超出限制');
    seats.set(identity(row), players.length);
    players.push({ id: `seat-${players.length}`, nickname: row['昵称'], hand: [] });
  }
  if (!players.length) throw Error('记录没有玩家信息，无法还原旧版对局。');

  let currentPlayer = 0;
  let log: string[] = [];
  return (row: CsvRow, note: string): ReplayGame => {
    const actor = row['昵称'] ? seats.get(identity(row)) : undefined;
    if (actor !== undefined) {
      currentPlayer = actor;
      // Replace, never mutate: other frames share the unchanged players and hands.
      players[actor] = { ...players[actor], hand: readCards(row['剩余卡牌']) };
    }
    log = [note, ...log.slice(0, 79)];
    return {
      id: row['对局ID'], players: players.slice(), currentPlayer,
      actionPoints: Number(row['剩余出牌数']), log,
      zones: {
        solution: readGroups(row['溶液区']).flatMap(readCards),
        products: readGroups(row['生成物区']).map(label => ({ label, cards: readCards(label) })),
      },
    };
  };
}

export function importReplay(csv: string): Frame[] {
  const rows: CsvRow[] = parse(csv, { bom: true, columns: true, skip_empty_lines: true });
  const readLegacy = rows.length && !Object.hasOwn(rows[0], '回放快照') ? legacyReader(rows) : undefined;
  const frames: Frame[] = [];
  for (const row of rows) {
    if (!readLegacy && !row['回放快照']) continue;
    const note = [row['昵称'], row['操作'], readLegacy && row['卡牌'], row['操作结果']].filter(Boolean).join(' · ');
    const game = readLegacy ? readLegacy(row, note) : JSON.parse(row['回放快照']);
    const time = Date.parse(row['时间(UTC+8)'] ?? '');
    const timestamp = Number.isFinite(time) ? time : undefined;
    const previous = frames.at(-1)?.timestamp;
    const wait = row['等待时间(毫秒)']?.trim();
    let waitMs: number | undefined;
    if (wait) waitMs = Number(wait);
    else if (!frames.length) waitMs = 0;
    else if (timestamp !== undefined && previous !== undefined) waitMs = timestamp - previous;
    frames.push({ game, timestamp, waitMs, note, legacyActor: readLegacy ? row['昵称'] : undefined });
  }
  return validateFrames(frames);
}
