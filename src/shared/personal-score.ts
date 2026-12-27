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
export function calculateAwards(game: Pick<AnyGameState, 'players' | 'scoring'>): Award[] {
  const people = game.players.filter(p => !p.bot);
  const count = people.length;
  const hands = people.reduce((sum, p) => sum + p.hand.length, 0);
  const ratings = people.map(p => p.profile?.rating ?? 1000);
  const turns = game.scoring?.turns ?? 1;
  const result = people.map((player, i) => {
    const stats = game.scoring?.individual?.[player.id] ?? blank();
    const rating = ratings[i];
    // The reciprocal is undefined at -1000 and negative beyond it.
    const factor = count < 2 ? 0 : ratings.reduce((sum, other, j) => {
      const denominator = 1 + (rating - other) / 1000;
      return sum + (i === j ? 0 : denominator > 0 ? 1 / denominator : 1);
    }, 0) / (count - 1);
    const base = 5 * (stats.reactions + stats.functions) * Math.sqrt(stats.bombs + 1) + Math.sqrt(turns) * (count - 1) ** 2;
    return { id: player.id, accountId: player.accountId, stats, factor, rating, delta: 0,
      points: round(base * hands / (player.hand.length + 1) * factor) };
  });
  const total = result.reduce((sum, p) => sum + p.points, 0);
  if (total) for (const p of result) {
    p.delta = Math.max(-p.rating, (p.points / total - 1 / count) * 100);
  }
  return result;
}
