import type { AnyGameState, GameScoringState } from './types.js';

export type Metrics = { reactions: number; functions: number; bombs: number; cards: Record<string, number> };
export type Award = { id: string; accountId?: string; points: number; rating: number; delta: number; factor: number; stats: Metrics };
const blank = (): Metrics => ({ reactions: 0, functions: 0, bombs: 0, cards: {} });
export function metrics(score: GameScoringState, id: string) {
  return (score.individual ??= {})[id] ??= blank();
}
export function used(score: GameScoringState | undefined, id: string, card: string, count = 1) {
  if (!score) return;
  const cards = metrics(score, id).cards;
  const key = ':' + card;
  cards[key] = (cards[key] ?? 0) + count;
}
export function reaction(score: GameScoringState | undefined, id: string, ions: number, groups = 1) {
  if (score && ions) metrics(score, id).reactions += groups * ((ions / groups) ** 2 + 1) / 2;
}
export function affected(score: GameScoringState | undefined, id: string, ions: number) {
  if (!score) return;
  metrics(score, id).functions += ions ** 2;
  score.lastAffected = ions;
}
export const round = (n: number) => Math.round(n * 100) / 100;
export function calculateAwards(game: Pick<AnyGameState, 'players' | 'scoring' | 'winnerId'>): Award[] {
  const people = game.players.filter(p => !p.bot);
  const opponents = people.length - 1;
  const hands = people.reduce((sum,p) => sum + p.hand.length, 0);
  const turns = game.scoring?.turns ?? 1;
  const rows = people.map(player => {
    const stats = game.scoring?.individual?.[player.id] ?? blank();
    const base = (5 * (stats.reactions + stats.functions) * Math.sqrt(stats.bombs + 1) + Math.sqrt(turns) * opponents ** 2) * hands / (player.hand.length + 1);
    return {id:player.id, accountId:player.accountId, stats, base, won:player.id === game.winnerId, rating:player.profile?.rating ?? 1000};
  });
  return rows.map(({base,won,...player},i) => {
    if (!opponents) return {...player, points:0, factor:0, delta:0};
    let correction = 0, difference = 0;
    for (const [j,other] of rows.entries()) {
      if (i === j) continue;
      const gap = other.rating - player.rating;
      correction += Math.tanh(gap / 800);
      // Compare raw performance, never the handicap-adjusted currency payout.
      const actual = won ? 1 : other.won ? 0 : base === other.base ? 0.5 : Number(base > other.base);
      const expected = Math.min(.85, Math.max(.15, 1 / (1 + 10 ** (gap / 1000))));
      difference += actual - expected;
    }
    const factor = 1 + .25 * correction / opponents;
    return {...player, factor, delta:24 * difference / opponents, points:round(base * factor * (won ? 1.5 : .8))};
  });
}
