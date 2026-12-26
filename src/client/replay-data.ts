import { parse } from "csv-parse/browser/esm/sync";
import type { AnyGameState, CardInstance } from "../shared/types.js";

export type Frame = { game: AnyGameState; timestamp: number; waitMs: number; note?: string };

export function validateFrames(frames: Frame[]): Frame[] {
  if (!Array.isArray(frames) || !frames.length) throw Error("记录没有回放快照，请导入包含快照的对局 CSV。");
  const validCards = (cards: (string | CardInstance)[]) => Array.isArray(cards) && cards.every(c => typeof c === "string" || typeof c?.cardId === "string");
  frames.forEach(({ game: g, timestamp, waitMs }, i) => {
    if (!Number.isFinite(timestamp) || !Number.isFinite(waitMs) || waitMs < 0 ||
        typeof g?.id !== "string" || g.id !== frames[0].game.id || !Array.isArray(g.players) || !Number.isInteger(g.currentPlayer) || !g.players[g.currentPlayer] ||
        !g.players.every(p => typeof p?.nickname === "string" && typeof p.id === "string" && validCards(p.hand)) ||
        !validCards(g.zones?.solution) || !Array.isArray(g.zones.products) || !g.zones.products.every(p => validCards(p?.cards)) ||
        !Array.isArray(g.log) || !Number.isFinite(g.actionPoints)) throw Error(`第 ${i+1} 帧数据不完整`);
  });
  return frames;
}

export function importReplay(csv: string): Frame[] {
  const rows: Record<string, string>[] = parse(csv, { bom: true, columns: true, skip_empty_lines: true });
  const frames: Frame[] = [];
  for (const row of rows) {
    if (!row["回放快照"]) continue;
    const game = JSON.parse(row["回放快照"]);
    const timestamp = Date.parse(row["时间(UTC+8)"]);
    const previous = frames.at(-1);
    const waitMs = Number(row["等待时间(毫秒)"] || (previous ? timestamp - previous.timestamp : 0));
    frames.push({ game, timestamp, waitMs, note: [row["昵称"], row["操作"], row["操作结果"]].filter(Boolean).join(" · ") });
  }
  return validateFrames(frames);
}
