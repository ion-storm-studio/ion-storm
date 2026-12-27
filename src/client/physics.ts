/**
 * 溶液区物理（严格数学版）。
 *
 * ── 坐标约定（和用户给的公式一一对应） ───────────────────────────────────────────
 *   W, H        溶液区容器的**实测**宽高：每帧 container.clientWidth / clientHeight
 *   w, h        一张牌的**实测**宽高：每帧 card.getBoundingClientRect()
 *   x_i, y_i    第 i 张牌的**中心**坐标（相对容器左上角，px）
 *   vx_i, vy_i  第 i 张牌的速度（px/s）
 *
 * ── 三条硬规则（全是闭式公式，没有任何「随机撒点 / 重试」） ────────────────────────
 *   1) 边界：中心恒满足 x_i ∈ [w/2, W - w/2]、y_i ∈ [h/2, H - h/2]。
 *      越界就把该轴速度取反（撞墙反弹），再用 Math.max(w/2, Math.min(x_i, W - w/2)) 锁死。
 *   2) 碰撞：|x_i - x_j| < (w_i + w_j)/2 且 |y_i - y_j| < (h_i + h_j)/2 即判定重叠
 *      （两张牌同尺寸时正好是 |x_i - x_j| < w 且 |y_i - y_j| < h）。
 *      取穿透较浅的那一轴当法线，两张牌各退半个穿透量，并交换该轴的速度分量。
 *   3) 降级：w * h * N > W * H * 0.6（面积超过容器 60%）立刻 stopMotion：
 *      取消 requestAnimationFrame、清掉 absolute / left / top / transform，
 *      回到 .card-grid 的普通 flex 换行排列（见 degrade()）。
 *
 * ── 尺寸 ────────────────────────────────────────────────────────────────────
 *   --sol-card-size 由 JS 按牌数算：电脑基准 72px、手机基准 56px；
 *   N > 10 时 × (10 / N)，下限 40px。高度由 CSS 写成 宽 × 1.4（physics 只认 DOM 实测值）。
 *
 * ── 生命周期（降级判断写在哪） ────────────────────────────────────────────────
 *   render() → bind() → attachSolutionMotion(容器)  ← 第一次裁决（挂载前）
 *   rAF 的 tick()                                   ← 每帧再裁决一次（运行中）
 *   两处都调用同一个 evaluatePlan()；任何一处 ok=false 都走 degrade() 停表 + 还原排版。
 */

/* ─────────────── 常量：所有魔法数字集中在这里，方便对着公式核 ─────────────── */

/** 电脑端基准牌宽（px）。 */
export const SOL_BASE_DESKTOP = 72;
/** 手机端基准牌宽（px）。 */
export const SOL_BASE_MOBILE = 56;
/** 牌宽下限（px）：缩到比这更小就看不清牌面了。 */
export const SOL_MIN_SIZE = 40;
/** 超过这么多张牌才开始按 10 / N 缩放。 */
export const SOL_FIT_COUNT = 10;
/** 高 = 宽 × 这个系数（styles.css 里的 calc 必须和它一致）。 */
export const SOL_ASPECT = 1.4;
/** 面积降级阈值：牌总面积 > 容器面积 × 这个比例就停物理。 */
export const SOL_FILL_LIMIT = 0.6;
/** 视口窄于这个值算手机端（只影响基准牌宽，和「开不开物理」无关）。 */
const MOBILE_MAX_VIEWPORT = 768;

/** 漂移速度区间（px/s）。 */
const MIN_SPEED = 22;
const MAX_SPEED = 40;
/** 单帧 dt 上限（ms）：切后台标签页回来时第一帧可能是几秒。 */
const MAX_DT_MS = 48;
/** 一帧最多拆几段子步。 */
const MAX_SUBSTEPS = 3;
/** 同一帧里两两分离最多迭代几轮（一串牌挤在一起时，一轮推不开）。 */
const COLLISION_PASSES = 4;
/** 分离时多推出去的一点点余量（px），防止下一帧又判定成相撞、原地抖动。 */
const SEPARATION_SLOP = 0.05;
/** 黄金角：给每张牌一个确定性的、互不相同的初速度方向（不是随机数）。 */
const GOLDEN_ANGLE = 2.399963229728653;
/** 「牌尺寸变了」的判定精度（px）：getBoundingClientRect() 会有 0.1 级亚像素抖动。 */
const SIZE_EPSILON = 0.5;
/** 窗口尺寸变化后的防抖（ms）。 */
const RESIZE_DEBOUNCE_MS = 150;
/** 出牌落点有效期（ms）。 */
const LANDING_TTL_MS = 1500;
/** 「等落地」状态有效期（ms）：比落点长一点，防止某次 release 没回来把牌永久藏住。 */
const HOLD_TTL_MS = 2000;
/** 调试开关：localStorage.ionStormMotionDebug = "1" 时打印裁决过程。 */
const DEBUG_KEY = "ionStormMotionDebug";

/* ─────────────── 类型 ─────────────── */

export type SolutionBodyInit = {
  id: string;
  w: number;
  h: number;
  /** 中心坐标（px，相对容器左上角）；不给就放在容器正中。 */
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
};

export type SolutionBody = {
  id: string;
  w: number;
  h: number;
  /** 中心坐标（px）。 */
  x: number;
  y: number;
  /** 速度（px/s）。 */
  vx: number;
  vy: number;
  /** 钉住：不积分、不参与碰撞（出牌动画落地前那一张）。 */
  pinned: boolean;
};

export type MotionReason = "ok" | "empty" | "size" | "fill" | "capacity";

export type MotionPlan = {
  ok: boolean;
  /** 不能开物理的原因；ok 时是 "ok"。 */
  reason: MotionReason;
  /** 仅记录，不参与裁决：手机端也跑物理。 */
  viewportWidth: number;
  /** 容器实测宽高（clientWidth / clientHeight）。 */
  containerWidth: number;
  containerHeight: number;
  /** 实测牌宽高（取最大的一张）。 */
  cardWidth: number;
  cardHeight: number;
  count: number;
  /** 整格排列能放下的列 / 行 / 总格数（严格 floor，不留缝）。 */
  cols: number;
  rows: number;
  slots: number;
  /** 牌总面积 / 容器面积。 */
  fill: number;
};

export type MotionPlanInput = {
  viewportWidth: number;
  containerWidth: number;
  containerHeight: number;
  cardWidth: number;
  cardHeight: number;
  count: number;
};

/* ─────────────── 纯数学 1：尺寸公式 ─────────────── */

/**
 * 按牌数算溶液区牌宽（px）。**这是 --sol-card-size 的唯一来源。**
 *
 *   base = 手机（视口 < 768px）56px，电脑 72px
 *   N > 10 时 size = base × (10 / N)，最小值锁在 40px
 */
export function solutionCardSize(count: number, viewportWidth: number): number {
  const base = viewportWidth > 0 && viewportWidth < MOBILE_MAX_VIEWPORT ? SOL_BASE_MOBILE : SOL_BASE_DESKTOP;
  const scale = count > SOL_FIT_COUNT ? SOL_FIT_COUNT / count : 1;
  return Math.max(SOL_MIN_SIZE, Math.round(base * scale));
}

/* ─────────────── 纯数学 2：裁决（含 60% 面积降级） ─────────────── */

/**
 * 裁决：这一屏到底跑不跑物理。
 *
 *   1. 没牌 → empty；量不到尺寸（容器或牌有一边是 0）→ size；牌比容器还大 → size；
 *   2. w × h × N > W × H × 0.6 → fill（用户规则：立刻降级成普通排列）；
 *   3. 整格都排不下（floor(W/w) × floor(H/h) < N）→ capacity（排不下就必然重叠，也降级）。
 *
 * 注意：**不看屏幕宽度**。手机端只要面积没超就照样跑物理。
 */
export function planSolutionMotion(input: MotionPlanInput): MotionPlan {
  const { viewportWidth, containerWidth: W, containerHeight: H, cardWidth: w, cardHeight: h, count: N } = input;
  const cols = w > 0 && W > 0 ? Math.max(0, Math.floor(W / w)) : 0;
  const rows = h > 0 && H > 0 ? Math.max(0, Math.floor(H / h)) : 0;
  const slots = cols * rows;
  const area = W * H;
  const fill = area > 0 ? (N * w * h) / area : Number.POSITIVE_INFINITY;
  const base: MotionPlan = {
    ok: false,
    reason: "ok",
    viewportWidth,
    containerWidth: W,
    containerHeight: H,
    cardWidth: w,
    cardHeight: h,
    count: N,
    cols,
    rows,
    slots,
    fill,
  };
  if (N <= 0) return { ...base, reason: "empty" };
  if (!(w > 0) || !(h > 0) || !(W > 0) || !(H > 0)) return { ...base, reason: "size" };
  if (w > W || h > H) return { ...base, reason: "size" };
  if (fill > SOL_FILL_LIMIT) return { ...base, reason: "fill" };
  if (slots < N) return { ...base, reason: "capacity" };
  return { ...base, ok: true };
}

/* ─────────────── 纯数学 3：确定性摆放（不是随机撒点） ─────────────── */

/**
 * 初始摆放：把容器切成 cols × rows 的整格网，第 i 张牌放在第 (i / cols, i % cols) 格的正中，
 * 整块网格在容器里居中（左右 / 上下留白各一半）。
 *
 *   x_i = offsetX + w/2 + col × w
 *   y_i = offsetY + h/2 + row × h
 *
 * 完全确定性：同样的 N / W / H / w / h 一定得到同一组坐标，而且**没有两张牌重叠**。
 */
export function placeCardsOnGrid(
  containerWidth: number,
  containerHeight: number,
  cardWidth: number,
  cardHeight: number,
  count: number,
): { x: number; y: number }[] {
  if (count <= 0 || !(cardWidth > 0) || !(cardHeight > 0)) return [];
  const cols = Math.max(1, Math.floor(containerWidth / cardWidth));
  const rows = Math.max(1, Math.floor(containerHeight / cardHeight));
  const offsetX = Math.max(0, (containerWidth - cols * cardWidth) / 2);
  const offsetY = Math.max(0, (containerHeight - rows * cardHeight) / 2);
  const placed: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    // 牌数超过格数时（裁决已经挡掉，这里只是兜底）压到最后一行，靠碰撞把它们挤开
    const row = Math.min(Math.floor(i / cols), rows - 1);
    placed.push({
      x: offsetX + cardWidth / 2 + col * cardWidth,
      y: offsetY + cardHeight / 2 + row * cardHeight,
    });
  }
  return placed;
}

/* ─────────────── 物理世界（纯数学，不碰 DOM） ─────────────── */

/**
 * 中心坐标版的溶液区物理。
 *
 * 每帧：积分 → 锁边界（撞墙反弹）→ 两两 AABB 分离（推开 + 交换法向速度）→ 再锁边界。
 * 不读 DOM、不写 DOM：宽高都是外部量好传进来的，所以可以脱离浏览器直接单测。
 */
export class SolutionPhysics {
  readonly bodies: SolutionBody[] = [];
  private W: number;
  private H: number;

  constructor(options: { width: number; height: number; bodies: readonly SolutionBodyInit[] }) {
    this.W = Math.max(0, options.width);
    this.H = Math.max(0, options.height);
    options.bodies.forEach((init, index) => {
      const w = Math.max(1, init.w);
      const h = Math.max(1, init.h);
      const speed = MIN_SPEED + ((index * 7) % 5) * ((MAX_SPEED - MIN_SPEED) / 4);
      const angle = index * GOLDEN_ANGLE;
      this.bodies.push({
        id: init.id,
        w,
        h,
        x: init.x === undefined ? this.W / 2 : init.x,
        y: init.y === undefined ? this.H / 2 : init.y,
        vx: init.vx === undefined ? Math.cos(angle) * speed : init.vx,
        vy: init.vy === undefined ? Math.sin(angle) * speed : init.vy,
        pinned: false,
      });
    });
    this.lockAll();
  }

  get width(): number {
    return this.W;
  }

  get height(): number {
    return this.H;
  }

  get count(): number {
    return this.bodies.length;
  }

  /** 容器尺寸变了：换边界并立刻把牌夹回来（不重新摆位，位置连续）。 */
  setBounds(width: number, height: number): void {
    this.W = Math.max(0, width);
    this.H = Math.max(0, height);
    this.lockAll();
  }

  /** 牌尺寸变了（N 变了 / 窗口变了）：同步宽高并夹回边界。 */
  syncSizes(sizes: readonly { w: number; h: number }[]): void {
    this.bodies.forEach((body, index) => {
      const size = sizes[index];
      if (!size || !(size.w > 0) || !(size.h > 0)) return;
      body.w = size.w;
      body.h = size.h;
    });
    this.lockAll();
  }

  /** 钉住（不积分、不参与碰撞）。 */
  pin(id: string): void {
    const body = this.bodies.find((item) => item.id === id);
    if (body) body.pinned = true;
  }

  /** 松开钉子。 */
  unpin(id: string): void {
    const body = this.bodies.find((item) => item.id === id);
    if (body) body.pinned = false;
  }

  /** 给某个 body 一个确定性的初速度并松开（出牌动画落地那一下）。 */
  launch(id: string): void {
    const index = this.bodies.findIndex((item) => item.id === id);
    if (index < 0) return;
    const body = this.bodies[index];
    const angle = index * GOLDEN_ANGLE + Math.PI / 3;
    body.vx = Math.cos(angle) * MAX_SPEED;
    body.vy = Math.sin(angle) * MAX_SPEED;
    body.pinned = false;
    this.lockOne(body);
  }

  /** 推一帧。dt 单位 ms。 */
  step(dtMs: number): void {
    if (this.bodies.length === 0) return;
    const total = Math.max(0, Math.min(MAX_DT_MS, dtMs));
    if (!(total > 0)) return;
    const substeps = Math.max(1, Math.min(MAX_SUBSTEPS, Math.ceil(total / (1000 / 60))));
    const dt = total / 1000 / substeps;
    for (let k = 0; k < substeps; k++) {
      for (const body of this.bodies) {
        if (body.pinned) continue;
        body.x += body.vx * dt;
        body.y += body.vy * dt;
      }
      this.lockAll();
      this.resolvePairs();
      this.lockAll();
    }
  }

  /**
   * 边界：撞墙反弹 + 锁死。
   *
   *   if (x < w/2)  { x = w/2;  vx = -vx }
   *   if (x > W-w/2){ x = W-w/2; vx = -vx }
   *   x = Math.max(w/2, Math.min(x, Math.max(w/2, W - w/2)))
   *
   * 最后一行就是用户要求的那句「直接锁死」：即使容器比牌还小（W < w），也不会算出负数区间。
   */
  private lockOne(body: SolutionBody): void {
    const halfW = body.w / 2;
    const halfH = body.h / 2;
    const maxX = Math.max(halfW, this.W - halfW);
    const maxY = Math.max(halfH, this.H - halfH);
    if (body.x < halfW) {
      body.x = halfW;
      body.vx = -body.vx;
    } else if (body.x > maxX) {
      body.x = maxX;
      body.vx = -body.vx;
    }
    if (body.y < halfH) {
      body.y = halfH;
      body.vy = -body.vy;
    } else if (body.y > maxY) {
      body.y = maxY;
      body.vy = -body.vy;
    }
    body.x = Math.max(halfW, Math.min(body.x, maxX));
    body.y = Math.max(halfH, Math.min(body.y, maxY));
  }

  private lockAll(): void {
    for (const body of this.bodies) this.lockOne(body);
  }

  /**
   * 两两 AABB 分离。多张牌叠在一起时靠「多轮」收敛：
   * 一轮里所有重叠对都各推半个穿透量，串在一起的牌推一轮往往还有残余重叠，所以跑 COLLISION_PASSES 轮。
   */
  private resolvePairs(): void {
    const n = this.bodies.length;
    if (n < 2) return;
    for (let pass = 0; pass < COLLISION_PASSES; pass++) {
      let touching = 0;
      for (let i = 0; i < n; i++) {
        const a = this.bodies[i];
        if (!a || a.pinned) continue;
        for (let j = i + 1; j < n; j++) {
          const b = this.bodies[j];
          if (!b || b.pinned) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const halfX = (a.w + b.w) / 2;
          const halfY = (a.h + b.h) / 2;
          // 用户给的判定：|x_i - x_j| < w 且 |y_i - y_j| < h（同尺寸时等价）
          if (Math.abs(dx) >= halfX || Math.abs(dy) >= halfY) continue;
          touching++;
          const overlapX = halfX - Math.abs(dx);
          const overlapY = halfY - Math.abs(dy);
          // 法线取「穿透浅」的那一轴：沿着它推开，牌只需要走最短的距离
          if (overlapX <= overlapY) {
            this.pushApart(a, b, dx >= 0 ? 1 : -1, 0, overlapX / 2 + SEPARATION_SLOP);
          } else {
            this.pushApart(a, b, 0, dy >= 0 ? 1 : -1, overlapY / 2 + SEPARATION_SLOP);
          }
        }
      }
      if (touching === 0) return;
    }
  }

  /**
   * 沿法线 (nx, ny) 把两张牌各推开 distance，并交换该轴的速度分量（等质量弹性碰撞）。
   *
   * 推力：每张牌走 distance = 半个穿透量 + SEPARATION_SLOP，
   *       两张牌合计正好推开「穿透量 + 2×slop」，所以叠住的牌下一帧一定是分离状态。
   * 速度：只交换法线方向的分量，而且只在**相互接近**时才换；
   *       否则一张牌被挤进另一张后，会被它自己刚换出去的速度再顶回来，看起来就是原地抖。
   */
  private pushApart(a: SolutionBody, b: SolutionBody, nx: number, ny: number, distance: number): void {
    a.x -= nx * distance;
    a.y -= ny * distance;
    b.x += nx * distance;
    b.y += ny * distance;
    if (nx !== 0) {
      const closing = (a.vx - b.vx) * nx > 0;
      if (closing) {
        const swap = a.vx;
        a.vx = b.vx;
        b.vx = swap;
      }
    } else {
      const closing = (a.vy - b.vy) * ny > 0;
      if (closing) {
        const swap = a.vy;
        a.vy = b.vy;
        b.vy = swap;
      }
    }
    this.lockOne(a);
    this.lockOne(b);
  }
}

/* ─────────────── DOM 适配层 ─────────────── */

type RunningMotion = {
  container: HTMLElement;
  cards: HTMLElement[];
  physics: SolutionPhysics;
  /** 只取消 rAF，不动行内样式。 */
  stop: () => void;
};

let running: RunningMotion | undefined;
/** 最后一次交给 attachSolutionMotion 的容器：resize 后靠它自己重新裁决。 */
let lastContainer: HTMLElement | undefined;
/** 最后一次裁决结果（调试 / 单测用）。 */
let lastPlan: MotionPlan | undefined;
/** 跨重渲染的续跑缓存：位置按「牌面指纹」认领，倒计时重渲染不会让牌重新摆一遍。 */
let motionCache = new Map<string, { x: number; y: number; vx: number; vy: number }>();
let resizeTimer: number | undefined;
let resizeListenerBound = false;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** 视口宽度。只用来挑「手机基准 56 / 电脑基准 72」，不参与「开不开物理」。 */
function viewportWidth(): number {
  return typeof window === "undefined" ? 0 : Number(window.innerWidth) || 0;
}

function motionDebugEnabled(): boolean {
  try {
    return window.localStorage?.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

function logMotion(message: string, plan?: MotionPlan): void {
  if (!motionDebugEnabled() || typeof console === "undefined") return;
  if (!plan) {
    console.info(`[溶液区物理] ${message}`);
    return;
  }
  console.info(
    `[溶液区物理] ${message}｜原因=${plan.reason} 容器=${Math.round(plan.containerWidth)}×${Math.round(plan.containerHeight)} 牌=${plan.count}张 ${Math.round(plan.cardWidth)}×${Math.round(plan.cardHeight)} 格=${plan.cols}×${plan.rows} 占比=${(plan.fill * 100).toFixed(1)}%`,
  );
}

/** 牌面标识：取 .formula 的 innerHTML（带上下标的 HTML，必须用 innerHTML 才对得上）。 */
function cardFormulaMarkup(card: HTMLElement): string {
  return card.querySelector(".formula")?.innerHTML?.trim() || "?";
}

/** 牌的内容指纹：牌面公式 + 同公式里的出现序号。 */
function bodyKeys(cards: readonly HTMLElement[]): string[] {
  const seen = new Map<string, number>();
  return cards.map((card) => {
    const formula = cardFormulaMarkup(card);
    const index = seen.get(formula) ?? 0;
    seen.set(formula, index + 1);
    return `${formula}#${index}`;
  });
}

/** 溶液区里的牌：容器的直接子元素里 class 含 card 的那些。 */
function solutionCards(container: HTMLElement): HTMLElement[] {
  return Array.from(container.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains("card"),
  );
}

/** 量每张牌的**实际**尺寸（rect 含 transform:scale，offsetWidth 不含）。 */
function measureCards(cards: readonly HTMLElement[]): { width: number; height: number; sizes: { w: number; h: number }[] } {
  const sizes = cards.map((card) => {
    const rect = card.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  });
  let width = 0;
  let height = 0;
  for (const size of sizes) {
    width = Math.max(width, size.w);
    height = Math.max(height, size.h);
  }
  return { width, height, sizes };
}

/** 量到的尺寸和物理世界里记的是否已经不一样（亚像素抖动不算）。 */
function sizesChanged(bodies: readonly SolutionBody[], sizes: readonly { w: number; h: number }[]): boolean {
  for (const [index, body] of bodies.entries()) {
    const size = sizes[index];
    if (!size || !(size.w > 0) || !(size.h > 0)) continue;
    if (Math.abs(body.w - size.w) > SIZE_EPSILON || Math.abs(body.h - size.h) > SIZE_EPSILON) return true;
  }
  return false;
}

/** 对当前容器做一次裁决（不产生副作用）。挂载前和每一帧都调它。 */
function evaluatePlan(container: HTMLElement, count: number, cardWidth: number, cardHeight: number): MotionPlan {
  return planSolutionMotion({
    viewportWidth: viewportWidth(),
    containerWidth: container.clientWidth,
    containerHeight: container.clientHeight,
    cardWidth,
    cardHeight,
    count,
  });
}

/** 把按牌数算出来的 --sol-card-size 写到溶液区容器上（CSS 里 --card-width / --card-height 吃它）。 */
function applySolutionCardSize(container: HTMLElement, count: number): void {
  container.style.setProperty("--sol-card-size", `${solutionCardSize(count, viewportWidth())}px`);
}

/* ---- 行内样式：接管时怎么改，停表时怎么还原 ---- */

function applyMotionStyles(container: HTMLElement, cards: readonly HTMLElement[]): void {
  container.style.position = "relative";
  container.style.display = "block";
  container.style.overflow = "hidden";
  container.scrollLeft = 0;
  container.scrollTop = 0;
  for (const card of cards) {
    card.style.position = "absolute";
    card.style.left = "0";
    card.style.top = "0";
    card.style.margin = "0";
  }
}

/** 还原成普通的 .card-grid 排列（flex 换行 + 滚动），并清掉所有 transform。 */
function restoreMotionStyles(container: HTMLElement, cards: readonly HTMLElement[]): void {
  container.style.position = "";
  container.style.display = "";
  container.style.overflow = "";
  container.scrollLeft = 0;
  container.scrollTop = 0;
  for (const card of cards) {
    card.style.position = "";
    card.style.left = "";
    card.style.top = "";
    card.style.margin = "";
    card.style.transform = "";
  }
}

/* ---- 出牌落地交接：克隆体飞过来之前先把真实牌钉在落点上 ---- */

export type LandingPoint = { x: number; y: number };

type PendingLanding = { x: number; y: number; formula?: string; at: number; hold: boolean };
type HeldLanding = { x: number; y: number; formula?: string; at: number; physics?: SolutionPhysics; element?: HTMLElement; bodyId?: string };

let pendingLanding: PendingLanding | undefined;
let heldLanding: HeldLanding | undefined;

/**
 * 出牌动画起飞时调用：把「这张牌会落在溶液区的哪个点」记下来（容器内的左上角坐标）。
 * 必须赶在 render() 之前调用——render → bind → attachSolutionMotion 会当场消费它。
 */
export function primeSolutionLanding(point: LandingPoint | undefined, formula?: string, options?: { hold?: boolean }): void {
  if (!point) {
    pendingLanding = undefined;
    return;
  }
  pendingLanding = { x: point.x, y: point.y, formula, at: Date.now(), hold: options?.hold === true };
}

/** 克隆体落地时调用：松开钉子、让这张牌现身并开始漂移。 */
export function releaseSolutionLanding(): void {
  const held = heldLanding;
  heldLanding = undefined;
  pendingLanding = undefined;
  if (!held) return;
  if (held.element) held.element.style.visibility = "";
  if (held.physics && held.bodyId) {
    held.physics.unpin(held.bodyId);
    held.physics.launch(held.bodyId);
  }
}

function takePendingLanding(): PendingLanding | undefined {
  if (!pendingLanding) return undefined;
  const alive = Date.now() - pendingLanding.at <= LANDING_TTL_MS;
  const point = alive ? pendingLanding : undefined;
  pendingLanding = undefined;
  return point;
}

function dropHeldLanding(): void {
  const held = heldLanding;
  heldLanding = undefined;
  pendingLanding = undefined;
  if (held?.element) held.element.style.visibility = "";
}

/** 把「等落地」的那张牌藏起来、钉在落点上（中心坐标 = 落点 + 半张牌）。 */
function holdPendingCard(physics: SolutionPhysics, cards: readonly HTMLElement[], landing: PendingLanding | undefined): void {
  const now = Date.now();
  if (landing?.hold) {
    heldLanding = { x: landing.x, y: landing.y, formula: landing.formula, at: now };
  } else if (heldLanding && now - heldLanding.at > HOLD_TTL_MS) {
    heldLanding = undefined;
  }
  const held = heldLanding;
  if (!held) return;

  let index = -1;
  if (held.formula === undefined) {
    index = cards.length - 1;
  } else {
    for (let i = cards.length - 1; i >= 0; i--) {
      if (cardFormulaMarkup(cards[i]) === held.formula) {
        index = i;
        break;
      }
    }
  }
  if (index < 0) {
    heldLanding = { ...held, physics, bodyId: undefined, element: undefined };
    return;
  }
  const body = physics.bodies[index];
  if (!body) return;
  body.x = Math.max(body.w / 2, Math.min(held.x + body.w / 2, Math.max(body.w / 2, physics.width - body.w / 2)));
  body.y = Math.max(body.h / 2, Math.min(held.y + body.h / 2, Math.max(body.h / 2, physics.height - body.h / 2)));
  physics.pin(body.id);
  const element = cards[index];
  element.style.visibility = "hidden";
  heldLanding = { ...held, physics, bodyId: body.id, element };
}

/* ---- 生命周期 ---- */

function stopMotion(restoreStyles: boolean): void {
  const current = running;
  if (!current) return;
  running = undefined;
  current.stop();
  if (restoreStyles) restoreMotionStyles(current.container, current.cards);
  const next = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  for (const body of current.physics.bodies) next.set(body.id, { x: body.x, y: body.y, vx: body.vx, vy: body.vy });
  motionCache = next;
}

/**
 * 降级保底：立刻停掉 rAF、清掉 absolute / translate，回到 .card-grid 的普通换行排列。
 * 挂载前的裁决不通过、以及运行中面积超限，走的都是这一个函数。
 */
function degrade(plan: MotionPlan | undefined, message: string): void {
  stopMotion(true);
  running = undefined;
  // 降级 = 彻底收摊：位置 / 速度缓存一并清掉（用户要求「清除所有绝对定位、translate 和速度变量」），
  // 下次重新接管时从确定性网格重新摆一遍，不会带着上一次的乱位置回来。
  motionCache = new Map();
  lastPlan = plan;
  dropHeldLanding();
  logMotion(message, plan);
}

export function isSolutionMotionActive(): boolean {
  return running !== undefined;
}

/** 最近一次裁决结果（调试 / 单测用）。 */
export function lastSolutionMotionPlan(): MotionPlan | undefined {
  return lastPlan;
}

/** 停掉当前的运动循环并还原卡牌的行内样式。 */
export function detachSolutionMotion(): void {
  stopMotion(true);
  dropHeldLanding();
}

/** 清空跨渲染的状态缓存与待消费落点（换局 / 单测用）。 */
export function resetSolutionMotion(): void {
  detachSolutionMotion();
  motionCache = new Map();
  lastPlan = undefined;
}

/**
 * 真正接管：量尺寸 → 裁决 → 确定性摆放 → 每帧积分 / 碰撞 / 落笔。
 * 调用前容器必须已经通过裁决。
 */
function startMotion(container: HTMLElement): void {
  const cards = solutionCards(container);
  let measured = measureCards(cards);
  let plan = evaluatePlan(container, cards.length, measured.width, measured.height);
  lastPlan = plan;
  if (!plan.ok) {
    degrade(plan, "裁决不通过，保持普通排列");
    return;
  }

  applyMotionStyles(container, cards);
  // 换成 absolute 之后再量一次：flex 会把牌压窄，脱离文档流才恢复成 CSS 给的满宽。
  measured = measureCards(cards);
  plan = evaluatePlan(container, cards.length, measured.width, measured.height);
  lastPlan = plan;
  if (!plan.ok) {
    restoreMotionStyles(container, cards);
    degrade(plan, "接管后放不下，退回普通排列");
    return;
  }

  const landing = takePendingLanding();
  const keys = bodyKeys(cards);
  let landingIndex = -1;
  if (landing) {
    if (landing.formula === undefined) {
      landingIndex = cards.length - 1;
    } else {
      for (let index = cards.length - 1; index >= 0; index--) {
        if (cardFormulaMarkup(cards[index]) === landing.formula) {
          landingIndex = index;
          break;
        }
      }
    }
  }

  // 初始位置：确定性整格摆放；刚落地的用落点；重渲染的用缓存（位置连续，不跳）。
  const seeded = placeCardsOnGrid(plan.containerWidth, plan.containerHeight, plan.cardWidth, plan.cardHeight, cards.length);
  const sizeOf = (index: number): { w: number; h: number } => {
    const size = measured.sizes[index];
    return { w: size && size.w > 0 ? size.w : plan.cardWidth, h: size && size.h > 0 ? size.h : plan.cardHeight };
  };
  const bodies: SolutionBodyInit[] = cards.map((_, index) => {
    const size = sizeOf(index);
    const id = keys[index] ?? `card#${index}`;
    if (landing && index === landingIndex) {
      return { id, ...size, x: landing.x + size.w / 2, y: landing.y + size.h / 2 };
    }
    const cached = motionCache.get(id);
    if (cached) return { id, ...size, x: cached.x, y: cached.y, vx: cached.vx, vy: cached.vy };
    const cell = seeded[index];
    return { id, ...size, x: cell ? cell.x : plan.containerWidth / 2, y: cell ? cell.y : plan.containerHeight / 2 };
  });

  const physics = new SolutionPhysics({ width: plan.containerWidth, height: plan.containerHeight, bodies });
  holdPendingCard(physics, cards, landing);

  const motions = cards.map((element, index) => ({ element, body: physics.bodies[index] }));
  /** 中心坐标 → CSS 位移：translate3d(x - w/2, y - h/2, 0)。 */
  const paint = (): void => {
    for (const motion of motions) {
      const body = motion.body;
      if (!body) continue;
      const next = `translate3d(${(body.x - body.w / 2).toFixed(2)}px, ${(body.y - body.h / 2).toFixed(2)}px, 0)`;
      if (motion.element.style.transform !== next) motion.element.style.transform = next;
    }
  };
  paint();

  let raf = 0;
  let last = 0;

  const tick = (timestamp: number): void => {
    if (last && timestamp - last < 30 && Math.min(innerWidth,innerHeight) < 768) {
      raf = requestAnimationFrame(tick);
      return;
    }
    if (!container.isConnected) {
      stopMotion(true);
      return;
    }
    // 每帧重新量：容器宽高 + 每张牌的实际宽高（用户要求，一个数字都不写死）
    const liveSizes = measureCards(cards);
    const livePlan = evaluatePlan(container, cards.length, liveSizes.width, liveSizes.height);
    lastPlan = livePlan;
    if (!livePlan.ok) {
      // 面积超过 60% / 容器被挤得放不下：这一帧立刻停表并退回普通排列
      degrade(livePlan, "运行中面积超限，停止物理并退回普通排列");
      return;
    }
    if (sizesChanged(physics.bodies, liveSizes.sizes)) physics.syncSizes(liveSizes.sizes);
    if (livePlan.containerWidth !== physics.width || livePlan.containerHeight !== physics.height) {
      physics.setBounds(livePlan.containerWidth, livePlan.containerHeight);
    }
    const dt = last === 0 ? 1000 / 60 : timestamp - last;
    last = timestamp;
    physics.step(dt);
    paint();
    raf = window.requestAnimationFrame(tick);
  };
  const stop = (): void => {
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
  };

  running = { container, cards, physics, stop };
  logMotion("接管溶液区", plan);
  raf = window.requestAnimationFrame(tick);
}

/** 窗口 / 容器尺寸变了：重新裁决并重启（位置走 motionCache，不会重新摆一遍）。 */
function relayout(): void {
  const container = running?.container ?? lastContainer;
  if (!container || !container.isConnected) return;
  attachSolutionMotion(container);
}

function scheduleRelayout(): void {
  if (resizeTimer !== undefined) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    resizeTimer = undefined;
    relayout();
  }, RESIZE_DEBOUNCE_MS);
}

function bindResizeListener(): void {
  if (resizeListenerBound) return;
  resizeListenerBound = true;
  window.addEventListener("resize", scheduleRelayout);
  window.addEventListener("orientationchange", scheduleRelayout);
}

/**
 * 把溶液区容器变成「边界反弹 + AABB 弹性碰撞」的运动场。
 *
 * 幂等：每次 render() 之后都会调一次，先停掉上一轮、再按当前 DOM 重新裁决。
 * 降级判断（面积 > 60%）就在这里的裁决里，运行中则每帧再判一次（见 tick）。
 */
export function attachSolutionMotion(container: HTMLElement | null | undefined): void {
  stopMotion(true);
  if (container) lastContainer = container;
  const target = container ?? lastContainer;
  bindResizeListener();
  if (!target || !target.isConnected) return;

  // 先按牌数把 --sol-card-size 写进容器，再量尺寸（量之前写、量的时候浏览器已经重排完了）。
  const cards = solutionCards(target);
  applySolutionCardSize(target, cards.length);

  if (prefersReducedMotion()) {
    // 系统要求减少动态效果：不建物理世界，牌保持整齐排列。
    degrade(lastPlan, "系统要求减少动态效果，保持静态排列");
    return;
  }
  startMotion(target);
}
