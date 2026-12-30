import { createGame, applyAction, currentPlayer, enumerateActions } from './engine.js';
import { balance, checkpoint, type Economy } from './economy.js';
import { calculateAwards, round } from './personal-score.js';
import type { ActionIntent, GameState, ProductGroup } from './types.js';

export const teachers = [['拉瓦锡'], ['波义耳'], ['阿伏伽德罗'], ['皮埃尔·居里', '玛丽·居里'], ['门捷列夫']];
export const topics = ['离子与配平', '基础功能牌', '足量与抵挡', '特殊物质与多人局', '终极挑战'];
const ag = 'Ag^+',
  cl = 'Cl^-',
  cu = 'Cu^{2+}',
  oh = 'OH^-',
  h = 'H^+',
  na = 'Na^+',
  ba = 'Ba^{2+}',
  so = 'SO_4^{2-}';
const solid: ProductGroup = { id: 's', kind: 'solid', cards: [ag, cl], label: 'AgCl' };
const gas: ProductGroup = { id: 'g', kind: 'gas', cards: [h, h, 'CO_3^{2-}'], label: 'CO₂' };
type Puzzle = {
  hand: string[];
  ions: string[];
  products?: ProductGroup[];
  steps: [string, string][];
  attack?: boolean;
  reply?: string;
  teacher?: number;
};
const single = (
  card: string,
  line: string,
  ions: string[] = [],
  products: ProductGroup[] = [],
  hand = [card, na],
): Puzzle => ({ hand, ions, products, steps: [[card, line]] });
const lessons: Puzzle[][] = [
  [
    {
      hand: [na, cl, oh, oh],
      ions: [],
      reply: ag,
      steps: [
        [na, '实验台交给你了！先点钠离子，选出牌。它暂时找不到搭档，我再往溶液里加一点银离子。'],
        [cl, '瞧，银离子来了。打出氯离子，看看能不能让这杯清水里飘起白雪？'],
      ],
    },
    single(oh + '2', '天平的两边得一样重，电荷也得配平。铜离子带两个正电荷，选一次打出两张氢氧根，试试一手赢下这局！', [cu], [], [oh, oh]),
  ],
  [
    single('Ban', '我已经卷起袖子准备出牌了。现在打出「禁」，让我白等一轮吧！'),
    single('Reverse', '这次把出牌方向倒过来。桌旁只有我们两个，猜猜「逆转」会让谁再出一次？'),
    single('Impurity', '试剂瓶没洗干净！打出「杂质」会随机翻出一张离子。悄悄告诉你，这次牌堆里只有氯离子。', [ag]),
    single('Acid', '用强酸提供虚拟 H⁺，清除两张 OH⁻。移除两张，就向下家发起两张加牌。', [oh, oh]),
    single('Alkali', '反过来，强碱提供虚拟 OH⁻。不必消耗手里的氢氧根。', [h, h]),
    single('Filter', '用过滤带走沉淀，普通沉淀每组让下家加一张。气体会留下。', [], [solid, gas]),
    single('AirWashing', '用洗气移除气体，每组让下家加两张。', [], [gas]),
    single('Distill', '没有沉淀、气体或特殊物质阻碍时，蒸馏可以清空溶液，按离子张数加牌。', [na, cl]),
    single('Fade', '用褪色移走有色离子。蓝色的铜离子会让下家加两张，无色钠离子留下。', [na, cu]),
    {
      ...single('Fade', '我也打出了褪色。跟出同名牌，你只需摸一张，原来的加牌效果会传回给我。', [cu]),
      attack: true,
    },
  ],
  [
    {
      hand: ['Enough', ag, na],
      ions: [cl, cl],
      steps: [
        ['Enough', '数一数，杯里有两张氯离子，手上却只有一张银离子。够吗？打出「足量」，先摸一张。'],
        [ag, '现在选银离子。它是真牌，会留在溶液里。两张氯离子都被带走，你多两步，我一张也不用摸！'],
      ],
    },
    single('Acid', '再对照强酸：虚拟试剂不留场，移除的数量转为下家的加牌，而不是你的步数。', [oh, oh]),
    single('AddSodium', '主动加钠：两个区域同时清空，每人摸一张。', [na], [solid]),
    single('wang-zha', '强酸和强碱一起打就是王炸。选择组合技，别单出。', [na], [solid], ['Acid', 'Alkali', na]),
    ...['AddSodium', 'WangZha'].map((method) => ({
      ...single(
        'counter-' + method,
        '我用褪色让你加牌。用' +
          (method === 'AddSodium' ? '加钠' : '王炸') +
          '抵挡，取消这次加牌，仍会清场并各摸一张。',
        [cu, na],
        [solid],
        method === 'AddSodium' ? [method, cl] : ['Acid', 'Alkali', cl],
      ),
      attack: true,
    })),
  ],
  [
    single('Reverse', '我和玛丽都想先做实验。原本轮到我，打出「逆转」，把下一棒交给玛丽吧！'),
    {
      hand: ['Reverse', 'Au', 'Filter', na],
      ions: [],
      teacher: 1,
      steps: [
        ['Reverse', '谢谢皮埃尔让位！再打一次「逆转」，盯住我们俩的头像，看看谁先放入氯离子。'],
        ['Au', '现在轮到你。放出金，它会留在生成物区，不参与普通离子反应。'],
        ['Filter', '过滤掉金会触发共同富裕：所有人摸一张，手牌最少者还要额外摸牌。'],
      ],
    },
    { ...single('U', '准备计数！打出铀，每次轮到一位玩家，辐射就让那个人摸一张。数到第三次，铀就消失了。'), teacher: 1 },
    single(
      'Filter',
      '提前过滤掉还没衰变完的铀会触发核泄漏，全员摸牌。',
      [],
      [{ id: 'u', kind: 'special', inert: true, cards: ['U'], label: '铀', radiationLeft: 2 }],
    ),
  ],
];
function key(a: ActionIntent) {
  if (a.type === 'counter-draw') return 'counter-' + a.method;
  if ('card' in a) return a.card + ('count' in a && a.count > 1 ? a.count : '');
  return a.type;
}
function play(g: GameState, a: ActionIntent) {
  const result = applyAction(g, currentPlayer(g).id, a);
  if (!result.ok) throw Error(result.message);
  return result.game;
}
const replies = [
  ['白色的氯化银！银和氯没消失，只是搬到了生成物区。两张牌参与反应，奖励你一步。'],
  ['我连试管都没拿起来就被跳过了。机会又回到你手里。', '方向倒了，我还是没轮上！有第三个人时，逆转就能真正改变顺序了。',
   '瓶底的氯离子和银离子碰了个正着！杂质也能帮忙，不过下次翻到什么就难说了。', '两张氢氧根不见了，留给我的是两张加牌。杯里可没有多余的氢离子。',
   '这回酸碱互换，还是我得加两张牌。看来我得换个座位了。', '滤纸拦住了氯化银，气体却溜走了。瞧，它还在生成物区。',
   '气泡没了！一组气体就能让我加两张，比普通沉淀多一张。', '烧瓶清空了。两张离子，两张加牌，账算得真清楚。', '蓝色退去了，钠离子还在。褪色认颜色，可不认正负号。'],
  ['一张银离子办了两份差事。记住，足量给你步数，不给我加牌。', '这回我可躲不过了。强酸和强碱用的是虚拟试剂，清掉几张，我就得加几张。',
   '砰！两个区都空了。别忘了，点火的人也得摸一张。', '两张牌合成王炸！手里没有加钠，也能把实验台收拾干净。', '我打出的褪色被挡住了！原来的加牌取消，改成每人摸一张。'],
  ['看，轮到玛丽了。这就是三人局和双人局的区别。', '金子分完了，大家都有份。刚才手牌最少的那位还多领了一份！', '一、二、三，辐射停了。等它自然衰变完，就不用担心核泄漏。'],
];
const victories = ['蓝色沉淀出现，手牌也出完了！这份实验记录，我愿意签名。', '我的褪色居然被你跟回来了！只摸一张就把剩下的压力推了回来。', '连王炸都留作后手了！下次出功能牌前，我得先数数你的手牌。', '警报响了！提前过滤铀会触发核泄漏，全员摸牌。实验结束，记得看清衰变次数。', '我给周期表留了空格，你却一张牌都没留。漂亮的收官！'];

function setup(stage: number, username: string, p?: Puzzle) {
  // The final opponent is a scoring seat, controlled here rather than by the room bot scheduler.
  const g = createGame({
    mode: 'online',
    players: [username, ...teachers[stage - 1]].map((nickname) => ({ nickname, bot: false })),
    seed: 913,
    startingSeat: p?.attack ? 1 : 0,
  });
  g.players[0].hand = p ? [...p.hand] : [ag, cl, ba, so, 'Filter', 'Ban', 'Reverse'];
  for (const other of g.players.slice(1))
    other.hand = p ? [p.attack ? 'Fade' : (p.reply ?? na), na, cl] : [so, na, 'Ban', cl, ba, 'Filter', ag, h];
  g.zones.solution = p ? [...p.ions] : [cl, so];
  g.zones.products = structuredClone(p?.products ?? []);
  g.zones.drawPile = p?.hand.includes('Impurity')
    ? [cl]
    : Array.from({ length: 48 }, (_, i) => [na, cl, h, oh][i % 4]);
  return g;
}
export type LessonFrame = { action: ActionIntent; game: GameState };
type LessonCursor = { game: GameState; index: number; step: number; moveCount: number };

// The client continues from the displayed board. Settlement always replays from scratch.
export function lesson(stage: number, moves: number[], {cursor, frames, username}: {cursor?:LessonCursor; frames?:LessonFrame[]; username?:string} = {}) {
  if (!Number.isInteger(stage) || stage < 1 || stage > 5 || !Array.isArray(moves) || (cursor?.moveCount ?? 0) + moves.length > 60)
    throw Error('无效教程记录');
  const moveCount = (cursor?.moveCount ?? 0) + moves.length;
  const puzzles = lessons[stage - 1];
  let opening: { before: GameState; action: ActionIntent } | undefined;
  function startPuzzle(p?: Puzzle) {
    const before = setup(stage, cursor?.game.players[0].nickname ?? username ?? '游客', p);
    if (!p?.attack) return before;
    opening = { before, action: { type: 'play-function', card: 'Fade' } };
    return play(before, opening.action);
  }
  let index = cursor?.index ?? 0,
    step = cursor?.step ?? 0,
    g = cursor?.game ?? startPuzzle(puzzles?.[0]),
    last: GameState | undefined;
  function perform(action: ActionIntent) {
    const game = play(g, action);
    frames?.push({ action, game });
    return game;
  }
  for (const move of moves) {
    opening = undefined;
    const p = puzzles?.[index];
    const a = enumerateActions(g)[move];
    if (!Number.isInteger(move) || !a || g.currentPlayer !== 0 || (puzzles && (!p || key(a) !== p.steps[step][0])))
      throw Error('再读一下提示，换一种出牌方式。');
    g = perform(a);
    if (p) {
      if (p.reply && g.currentPlayer === 1) g = perform({ type: 'play-ion', card: p.reply, count: 1 });
      if (p.hand.includes('Au') && step < 2) {
        for (let n = 0; n < 2; n++) {
          const card = step === 0 && g.currentPlayer === 2 ? cl : na;
          g = perform({ type: 'play-ion', card, count: 1 });
        }
      }
      if (p.hand.includes('U')) for (let i = 0; i < 2; i++) g = perform({ type: 'pass' });
      if (++step === p.steps.length) {
        last = g;
        step = 0;
        index++;
        if (puzzles[index]) g = startPuzzle(puzzles[index]);
      }
    } else {
      for (let n = 0; g.status === 'playing' && g.currentPlayer !== 0; n++) {
        if (n > 32) throw Error('对局过长');
        const choices = enumerateActions(g);
        const ai = choices.find((c) => c.type === 'play-ion' && c.targetId) ?? choices[0];
        g = perform(ai);
      }
    }
  }
  const p = puzzles?.[index],
    won = puzzles ? !p : g.winnerId === g.players[0].id;
  const done = won || (!puzzles && (g.status === 'ended' || moveCount === 60));
  const actions = done ? [] : enumerateActions(g);
  return {
    game: g,
    opening,
    step,
    moveCount,
    last,
    actions,
    won,
    done,
    index,
    total: puzzles?.length,
    teacher: teachers[stage - 1][p?.teacher ?? 0],
    reply: replies[stage-1]?.[index] ?? '',
    hint: p ? actions.findIndex((a) => key(a) === p.steps[step][0]) : -1,
    line:
      p?.steps[step][1] ??
      (done
        ? won
          ? victories[stage-1]
          : '我先交卷了！再来一局？试试把能连续反应的牌留在一起。'
        : g.players[1].hand.length <= 2 ? '我的牌快出完了。你打算让我停一轮，还是抢先连出几手？'
        : g.actionPoints > 1 ? '反应给了你额外步数！别急着收试管，看看还能接上哪一步。'
        : moveCount ? '现在轮到你了。我的下一张牌，可能正等着你往杯里放东西呢。' : '我排过元素，今天来排手牌。没有高亮提示了，看看咱们谁先出完！'),
    score: won ? (puzzles ? 20 : calculateAwards(g)[0].points) : 0,
  };
}
export function finishLesson(
  u: Economy & { points?: number; gamesPlayed: number; gamesWon: number },
  stage: number,
  moves: number[],
) {
  const result = lesson(stage, moves);
  if (!result.won) throw Error('尚未通关');
  const progress = (u.tutorial ??= { completed: [], best: 0, bonus: false });
  const first = !progress.completed.includes(stage);
  let reward = stage === 5 ? Math.max(0, round(result.score - progress.best)) : first ? 20 : 0;
  if (first) progress.completed.push(stage);
  if (stage === 5) progress.best = Math.max(progress.best, result.score);
  const bonus = progress.completed.length === 5 && !progress.bonus;
  if (bonus) {
    progress.bonus = true;
    reward = round(reward + 20);
  }
  if (reward) {
    const at = Date.now();
    checkpoint(u, at - 1);
    u.auCents = balance(u) + Math.round(reward * 100);
    u.points = round((u.points ?? 0) + reward);
    checkpoint(u, at);
  }
  return { reward, bonus, progress };
}
