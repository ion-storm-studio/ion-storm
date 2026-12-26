import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AnyGameState } from "../shared/types.js";

export interface ReplayRecord {
  id: string;
  gameId: string;
  roomCode?: string;
  createdAt: number;
  endedAt: number;
  mode: AnyGameState["mode"];
  participants: { accountId?: string; playerId: string; nickname: string }[];
  initial: AnyGameState;
  frames: { sequence: number; timestamp: number; waitMs: number; game: AnyGameState }[];
}

export class ReplayStore {
  private records: ReplayRecord[] = [];
  private loaded = false;
  private queue: Promise<void> = Promise.resolve();
  private readonly filePath: string;

  constructor(filePath = process.env.REPLAY_DATA_FILE ?? path.resolve(process.cwd(), "data/replays.json")) {
    this.filePath = filePath;
  }

  async connect(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await readFile(this.filePath, "utf8");
      const payload = JSON.parse(raw) as { records?: ReplayRecord[] };
      this.records = Array.isArray(payload.records) ? payload.records.slice(-500) : [];
    } catch {
      this.records = [];
    }
  }

  async save(record: ReplayRecord): Promise<void> {
    await this.connect();
    this.records = [...this.records.filter((item) => item.id !== record.id), record].slice(-500);
    const previous = this.queue.catch(() => undefined);
    const next = previous.then(async () => {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      await writeFile(this.filePath, JSON.stringify({ version: 1, records: this.records }, null, 2), "utf8");
    });
    this.queue = next.catch(() => undefined);
    await next;
  }

  listForAccount(accountId: string): ReplayRecord[] {
    return this.records
      .filter((record) => record.participants.some((participant) => participant.accountId === accountId))
      .sort((a, b) => b.endedAt - a.endedAt)
      .map((record) => ({ ...record, initial: undefined as never, frames: [] }));
  }

  getForAccount(id: string, accountId: string): ReplayRecord | undefined {
    const record = this.records.find((item) => item.id === id);
    if (!record || !record.participants.some((participant) => participant.accountId === accountId)) return undefined;
    return record;
  }
}
