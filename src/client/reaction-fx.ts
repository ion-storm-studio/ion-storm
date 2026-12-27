/**
 * 反应特效（阶段一）：投掷 → 磁铁吸拢 → 冷暖金光 → 产物抛物入场。
 *
 * ══ 时序：状态更新被**严格推迟**到光晕结束那一刻（用户要求，修「沉淀瞬移 + 闪烁」）═════════
 *   ① 投掷     280ms  手牌替身飞向目标旁边（目标左上偏左 35%、偏上 10% 处）
 *   ② 吸拢     170ms  两张替身互相加速靠拢，在两点中点重叠（ease-in = 越近越快）
 *   ③ 金光     200ms  气体 → 青白冷光；沉淀 → 暖金强光。scale 放大 + 峰值后淡出
 *   ── 到这里为止：**一行游戏状态都没改、一次 render() 都没跑** ──
 *   ④ 落地     同步   commit()：改状态 + 整页重渲染；同一帧里把新产物藏起来（浏览器没画过那一帧）
 *   ⑤ 入场     420ms  产物替身从光晕中心以抛物线飞向它**真实的**位置，落地那一帧真实牌现身
 *
 * 旧实现的顺序是「t=0 就 applyAction + render()，然后放光晕」，所以沉淀会先出现在最终位置、
 * 再闪金光、再消失一次重新飞进去 —— 那三个现象全是同一个原因：状态比动画早到了 650ms。
 * 现在状态只在 ④ 落地，玩家看到的产物第一次出现就是替身飞进去的那一下。
 *
 * ══ 为什么动画跑在「克隆体」上，而不是真实节点 ══════════════════════════════════════
 * 溶液区的每张真实牌每帧都被 physics.ts 写 transform 占着，生成物区的每张真实牌每帧都被
 * products-physics.ts 写 transform 占着；谁再往同一张牌上写 transform 都会打架（牌原地抖）。
 * 所以这里的每一张牌都是 document.body 上的 position:fixed 替身：
 *   · 目标替身：调用那一刻按目标的实测矩形拍一张，和真牌逐像素重合；
 *   · 手牌替身：出牌平移动画（play-anim.ts）造的那颗克隆体，原样接手（见 app.ts 的接线）；
 *   · 产物替身：④ 之后按**真实产物节点**克隆（牌面、尺寸、倾角全一致），只把它藏起来。
 *
 * ══ 和主流程的耦合只有三条 ═══════════════════════════════════════════════════════
 *   1) 返回 true 表示「这一颗手牌克隆体我接手了」，调用方据此撤掉平移落点动画；
 *   2) commit 回调由调用方提供：本地模式在那里才 applyAction + render()（严格串行）；
 *      联机模式状态在服务端，没有 commit，退化成 DOM 指纹轮询（产物可能晚一帧才藏得住）；
 *   3) 产物不是按游戏状态找的，而是按 DOM 指纹差集找（products-physics.ts 的 productKeys）：
 *      ④ 之前记一遍、之后记一遍，**新出现的指纹**就是本次产物。
 *      代价：产物和场上已有的一组同牌面同种类被渲染合并成一张「×N」时 DOM 不新增节点，
 *      这一组就没有飞入（会直接并进已有那堆里，见文件末尾说明）。
 */

import { festivalBlast } from './festival-fx.js';
import { productItems, productKeys, seedProductSpawns, type ProductSpawnHint } from "./products-physics.js";

/* ─────────────── 时序与常量 ─────────────── */

/** ① 手牌替身飞到目标旁边。 */
const FLY_MS = 280;
/** ② 两张替身磁铁式吸拢重叠。 */
const MAGNET_MS = 170;
/** ③ 金光持续时间（用户要求 0.2s）。 */
const GLOW_MS = 200;
/** ⑤ 产物飞入时长。 */
const PRODUCT_FLY_MS = 420;
/** 多个产物依次起飞，每个错开的间隔。 */
const PRODUCT_STAGGER_MS = 70;
/** 没有 commit（联机）时，等产物出现最多等多少帧（≈700ms @60fps）：要留出服务端往返时间。 */
const PRODUCT_POLL_FRAMES = 42;
/** 光球基准直径（px）：真正的放大靠 transform: scale()，见 GLOW_SCALE_*。 */
const GLOW_SIZE = 132;
/** 光球的缩放区间：0.34 → 1.45，即 45px → 191px（比旧版的 140px 更大）。 */
const GLOW_SCALE_MIN = 0.34;
const GLOW_SCALE_MAX = 1.45;
/** 气体上凸抛物线的拱高上限（px）。 */
const GAS_ARC = 90;
/** 沉淀横向「被抛出去」的最大偏移（px）：中段鼓出去、末端收回来，看着才像抛物线。 */
const SOLID_DRIFT = 54;
/** 新沉淀入场的初始下落速度（px/s）：和 products-physics.ts 的 SOLID_THROW_* 同一量级，
 *  这样替身飞完、真实牌接手时速度是连着的。 */
const SOLID_THROW_VY_MIN = 220;
const SOLID_THROW_VY_MAX = 400;
/** 新沉淀入场的水平初速度上限（px/s，正负对称）。 */
const SOLID_THROW_VX = 200;
/** 新沉淀的随机倾角上限（度）：和 products-physics.ts 的 SOLID_TILT_MAX 一致。 */
const SOLID_TILT_MAX = 20;
/** 克隆体、光球的 z-index（压在弹窗之上，低于 play-anim 的 9999 也不冲突）。 */
const Z_CLONE = 9998;
const Z_GLOW = 9999;
/** 调试开关：localStorage.ionStormFxDebug = "1"。 */
const DEBUG_KEY = "ionStormFxDebug";

export type FxRect = { left: number; top: number; width: number; height: number };
export type FxPoint = { x: number; y: number };
/** 光晕色系 / 产物受力模型：气体=冷光上浮，沉淀=暖金下坠。 */
export type ReactionFxKind = "gas" | "solid";

export type ReactionFxInput = {
  /** 手牌克隆体：起飞矩形 + 节点本体（会被原样接手）。
   *  hide 是手牌区里那张**真实**的牌；hideSelector 是它的选择器（重渲染换节点后依然生效）。 */
  source?: { rect: FxRect; node: HTMLElement; hide?: HTMLElement; hideSelector?: string };
  /** 目标：溶液区里的那张离子牌，或生成物区里被消耗的那一组。 */
  target: HTMLElement;
  /** 多张同类离子反应时的目标牌。target 仍作为兼容的首目标。 */
  targets?: readonly HTMLElement[];
  /** 出牌数量，用来把一颗手牌替身拆成多颗分别飞向目标。 */
  sourceCount?: number;
  /** 没有参与反应、应进入溶液区的出牌数量。 */
  leftoverCount?: number;
  /** 未反应牌的落点容器，通常是溶液区。 */
  leftoverTarget?: HTMLElement;
  /**
   * 这次会新出现的产物各自是什么（一个元素一项）。只用来决定两件事：
   * 光晕色系（全是气体 → 冷光；有沉淀 / 未知 → 暖金）和出生速度的方向。
   */
  productKinds?: readonly ReactionFxKind[];
  /**
   * 光晕结束那一刻调用一次：调用方在这里才改游戏状态 + render()。
   * 本模块会在**同一个同步任务**里把新产物藏起来（浏览器来不及画那一帧），
   * 所以玩家永远看不到产物「先出现在终点、再消失、再飞一次」。
   * 联机模式拿不到结果，省略即可（退回 DOM 轮询）。
   */
  commit?: () => void;
};

export type ReactionFxRun = {
  /** 整个序列（含产物飞入）跑完时 resolve；不会 reject。 */
  done: Promise<void>;
};

/** 一颗替身：节点 + 实测宽高 + 当前左上角（视口坐标）。 */
type Ghost = { node: HTMLElement; w: number; h: number; x: number; y: number };

type RunContext = {
  cancelled: boolean;
  ghosts: Set<Ghost>;
  hidden: Set<HTMLElement>;
  /** 临时样式表：按选择器藏住真实节点（见 hideByRule）。 */
  rules: Set<HTMLElement>;
  /** 还没执行的「落地提交」：flush / cancel 会立刻把它跑掉，出过的牌不会因为动画被取消而丢。 */
  commit?: () => void;
  committed: boolean;
  /** done Promise 的 resolve。 */
  settle: () => void;
};

let currentRun: RunContext | undefined;
let runSeq = 0;

/* ─────────────── 小工具 ─────────────── */

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function debugEnabled(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

function logFx(message: string, detail?: unknown): void {
  if (!debugEnabled()) return;
  console.info(`[反应特效] ${message}`, detail ?? "");
}

function rectOf(el: HTMLElement): FxRect | undefined {
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return undefined;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function centerOf(rect: FxRect): FxPoint {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 等到下一帧（用 rAF，不用 setTimeout：标签页在后台时两者行为不一样，这里要的是「真的画了一帧」）。 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * 一段 rAF 动画：onFrame 收到 0~1 的进度，到 1 时 resolve。
 * 兜底：标签页切到后台时 rAF 会被暂停，光晕/飞入会永远等不到帧；
 * 所以额外挂一个 setTimeout，到点强制收尾（把最后一帧补上，画面不会停在半路）。
 */
function animate(durationMs: number, onFrame: (t: number) => void, run: RunContext): Promise<void> {
  return new Promise((resolve) => {
    let started = 0;
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      resolve();
    };
    const guard = window.setTimeout(() => {
      if (settled) return;
      try {
        onFrame(1);
      } finally {
        finish();
      }
    }, durationMs + 400);
    const frame = (now: number): void => {
      if (settled) return;
      if (run.cancelled) {
        finish();
        return;
      }
      if (started === 0) started = now;
      const t = durationMs <= 0 ? 1 : Math.max(0, Math.min(1, (now - started) / durationMs));
      onFrame(t);
      if (t >= 1) finish();
      else window.requestAnimationFrame(frame);
    };
    window.requestAnimationFrame(frame);
  });
}

/* ─────────────── 替身（克隆体） ─────────────── */

/**
 * 按实测矩形造一颗 position:fixed 替身挂到 body 上。
 * 必须显式钉死 width/height/left/top：替身不在 .solution-zone / .products-zone 里了，
 * 那些区域给的 --card-width / --sol-card-size 都不再生效，尺寸会被别的区域的值带跑。
 * 牌内字号全是 calc(var(--card-width) × 系数)，所以把 --card-width / --card-height /
 * --product-card-size 从源元素的计算样式里抄过来，替身上的字才不会突然变大或变小。
 */
function makeClone(source: HTMLElement, rect: FxRect, run: RunContext, stackCount = 1): Ghost | undefined {
  if (!document.body) return undefined;
  const node = source.cloneNode(true) as HTMLElement;
  node.classList.add("reaction-fx-clone");
  node.removeAttribute("id");
  for (const attr of ["data-card", "data-card-index", "data-card-description", "data-card-description-key"]) node.removeAttribute(attr);
  // 手牌可能是合并显示的整叠牌。反应动画会按目标拆分替身，不能把原牌堆的 ×N
  // 原样复制到每一个目标上；每个替身只显示它实际分配到的数量。
  if (node.classList.contains("card-stack")) {
    node.querySelectorAll(".stack-layer").forEach((layer) => layer.remove());
    node.style.setProperty("--stack-size", String(Math.max(1, stackCount)));
    const badge = node.querySelector<HTMLElement>(".stack-count");
    if (badge) {
      if (stackCount <= 1) badge.remove();
      else badge.textContent = `${stackCount}×`;
    }
  }
  node.style.cssText = [
    "position:fixed",
    "left:0",
    "top:0",
    `width:${rect.width}px`,
    `height:${rect.height}px`,
    "margin:0",
    `z-index:${Z_CLONE}`,
    "pointer-events:none",
    // 旋转要绕自身中心：产物替身是带倾角的，origin 在左上角的话一转身整张牌就甩出去了。
    "transform-origin:center center",
    "will-change:transform",
    "animation:none",
    "transition:none",
    "box-sizing:border-box",
  ].join(";");
  try {
    const computed = window.getComputedStyle?.(source);
    for (const name of ["--card-width", "--card-height", "--product-card-size"]) {
      const value = computed?.getPropertyValue(name)?.trim();
      if (value) node.style.setProperty(name, value);
    }
  } catch {
    // 量不到就只靠上面钉死的 width/height：位置是对的，只有牌内字体会偏大/偏小。
  }
  const ghost: Ghost = { node, w: rect.width, h: rect.height, x: rect.left, y: rect.top };
  place(ghost, rect.left, rect.top);
  document.body.append(node);
  run.ghosts.add(ghost);
  return ghost;
}

/** 只改 transform（不动 left/top）：位置更新永远走 translate3d，不触发重排。 */
function place(ghost: Ghost, x: number, y: number): void {
  ghost.x = x;
  ghost.y = y;
  ghost.node.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
}

/** 按**中心 + 倾角**摆一颗替身（产物替身专用：真实牌是中心坐标 + rotate 画的）。 */
function placeCenter(ghost: Ghost, cx: number, cy: number, angle: number): void {
  const x = cx - ghost.w / 2;
  const y = cy - ghost.h / 2;
  ghost.x = x;
  ghost.y = y;
  const rotate = angle !== 0 ? ` rotate(${angle.toFixed(2)}deg)` : "";
  ghost.node.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)${rotate}`;
}

function removeGhost(run: RunContext, ghost: Ghost | undefined): void {
  if (!ghost) return;
  run.ghosts.delete(ghost);
  ghost.node.remove();
}

/** 藏一个真实节点（产物 / 手牌）：记在 run.hidden 里，取消或收尾时统一还原。 */
function hideElement(run: RunContext, element: HTMLElement): void {
  element.style.visibility = "hidden";
  run.hidden.add(element);
}

function revealElement(run: RunContext, element: HTMLElement): void {
  run.hidden.delete(element);
  if (element.isConnected) element.style.visibility = "";
}

/**
 * 按选择器藏住真实节点：插一条临时样式规则（收尾时删掉）。
 * 为什么不能只藏节点：状态要到光晕结束才落地，这 650ms 里手牌还在手里 —— 万一有别的重渲染
 * （玩家又点了另一张牌之类），节点会被整块换掉，只藏旧节点的话新节点会「啪」地冒出来。
 * 藏选择器就没这个问题：重渲染之后同一条规则依然命中。
 */
function hideByRule(run: RunContext, selector: string): void {
  if (!document.head) return;
  const style = document.createElement("style");
  style.setAttribute("data-reaction-fx-hide", "1");
  style.textContent = `${selector}{visibility:hidden !important}`;
  document.head.append(style);
  run.rules.add(style);
}

function clearHideRules(run: RunContext): void {
  for (const style of run.rules) style.remove();
  run.rules.clear();
}

/* ─────────────── 三个阶段 ─────────────── */

/** ① 投掷：手牌替身从起飞矩形飞向目标旁边（ease-out）。 */
async function throwToTarget(run: RunContext, ghost: Ghost, from: FxPoint, to: FxPoint): Promise<void> {
  await animate(
    FLY_MS,
    (t) => {
      const eased = easeOutCubic(t);
      place(ghost, lerp(from.x, to.x, eased), lerp(from.y, to.y, eased));
      ghost.node.style.opacity = "1";
    },
    run,
  );
}

/** ② 吸拢：两张替身一起加速冲向中点，最后一帧完全重叠（ease-in = 越靠近越快，像磁铁吸住）。 */
async function magnet(run: RunContext, a: Ghost, b: Ghost, mid: FxPoint): Promise<void> {
  const aFrom = { x: a.x, y: a.y };
  const bFrom = { x: b.x, y: b.y };
  const aTo = { x: mid.x - a.w / 2, y: mid.y - a.h / 2 };
  const bTo = { x: mid.x - b.w / 2, y: mid.y - b.h / 2 };
  await animate(
    MAGNET_MS,
    (t) => {
      const eased = t * t;
      place(a, lerp(aFrom.x, aTo.x, eased), lerp(aFrom.y, aTo.y, eased));
      place(b, lerp(bFrom.x, bTo.x, eased), lerp(bFrom.y, bTo.y, eased));
      // 吸得越紧越亮一点点：给「磁铁」一个光感上的回应。
      const glow = 1 + eased * 0.06;
      a.node.style.filter = `brightness(${glow.toFixed(3)})`;
      b.node.style.filter = `brightness(${glow.toFixed(3)})`;
    },
    run,
  );
  a.node.style.filter = "";
  b.node.style.filter = "";
}

/**
 * ③ 金光爆发：中心点一颗光球，0.2s 内按 scale 放大到约 191px 后淡出。
 * 颜色 / 光晕大小（box-shadow）全在 styles.css 的 .reaction-glow--gas / --solid 里：
 *   气体 → 青白冷光；沉淀 → 耀眼暖金。几何尺寸由 JS 给（唯一来源，见 GLOW_SIZE）。
 */
async function burst(run: RunContext, center: FxPoint, kind: ReactionFxKind): Promise<void> {
  if (!document.body || festivalBlast(center.x, center.y)) {
    await animate(GLOW_MS, () => {}, run);
    return;
  }
  const glow = document.createElement("div");
  glow.className = kind === "gas" ? "reaction-glow reaction-glow--gas" : "reaction-glow reaction-glow--solid";
  glow.setAttribute("aria-hidden", "true");
  glow.style.zIndex = String(Z_GLOW);
  glow.style.width = `${GLOW_SIZE}px`;
  glow.style.height = `${GLOW_SIZE}px`;
  document.body.append(glow);
  await animate(
    GLOW_MS,
    (t) => {
      const scale = lerp(GLOW_SCALE_MIN, GLOW_SCALE_MAX, easeOutCubic(t));
      glow.style.transform = `translate3d(${(center.x - GLOW_SIZE / 2).toFixed(2)}px, ${(center.y - GLOW_SIZE / 2).toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
      // 前 22% 起亮、之后线性淡出：峰值在吸拢刚结束那一瞬，视觉上「炸」一下就收。
      const opacity = t < 0.22 ? t / 0.22 : 1 - (t - 0.22) / 0.78;
      glow.style.opacity = clamp(opacity, 0, 1).toFixed(3);
    },
    run,
  );
  glow.remove();
  logFx("金光结束", { center, kind });
}

/* ─────────────── ④ 落地提交 + ⑤ 产物入场 ─────────────── */

/** .products-zone 当前的实体指纹集合。每次现查：整页重渲染会把容器本身换掉。 */
function productKeySet(): Set<string> {
  const zone = document.querySelector<HTMLElement>(".products-zone");
  if (!zone) return new Set();
  return new Set(productKeys(productItems(zone)));
}

/** 和 before 比，生成物区里多出来的实体（= 本次产物）。 */
function freshProducts(before: ReadonlySet<string>): HTMLElement[] {
  const zone = document.querySelector<HTMLElement>(".products-zone");
  if (!zone) return [];
  const items = productItems(zone);
  const keys = productKeys(items);
  return items.filter((_, index) => {
    const key = keys[index];
    return key !== undefined && !before.has(key);
  });
}

/**
 * 没有 commit（联机模式）时的兜底：轮询到产物出现为止，最多 PRODUCT_POLL_FRAMES 帧。
 * 一帧都没等到就静默结束：宁可少一段动画，也不能把界面卡住。
 * 注意这条路藏不住「产物已经画出来」的那一帧（状态是服务端推回来的，本地不知道什么时候推回）。
 */
async function waitForNewProducts(run: RunContext, before: ReadonlySet<string>): Promise<HTMLElement[]> {
  for (let attempt = 0; attempt <= PRODUCT_POLL_FRAMES; attempt++) {
    if (run.cancelled) return [];
    const fresh = freshProducts(before);
    if (fresh.length > 0) return fresh;
    if (attempt === PRODUCT_POLL_FRAMES) break;
    await nextFrame();
  }
  return [];
}

/**
 * 把这次产物的入场参数交给生成物区物理引擎（**必须在 commit 之前**）：
 * 新沉淀带着随机的水平 / 向下初速度和随机倾角从生成物区顶边落下，之后真实牌和替身走的是同一条抛物线。
 *
 * ══ 为什么这里**只给速度 / 倾角、不给坐标** ═══════════════════════════════════════════
 * 光晕发生在溶液区，把它的坐标投影进生成物区（`center.x - zoneRect.left`）永远是**负数**
 * ——溶液区在生成物区左边，两个区不重叠——clamp 之后恒等于 0。于是每一颗产物都从同一条左墙
 * 以同样的横坐标落下，两两碰撞又只能沿 y 分开，最后就是「贴着左边的一根柱子」
 * （用户截图：735px 宽的生成物区里 3 组产物挤在左侧 85px 内、右边全空）。
 * 出生点交给物理抽（顶边随机横坐标 + 随机水平速度），产物才会沿底部铺开。
 * 气体的坐标本来也不该由这里定：seedGasPositions 会把它沿顶边等距摆好，所以这里只处理沉淀。
 */
function seedHints(kinds: readonly ReactionFxKind[]): void {
  const solids = kinds.filter((kind) => kind === "solid");
  if (solids.length === 0) return;
  const hints: ProductSpawnHint[] = solids.map(() => ({
    kind: "solid",
    vx: (Math.random() * 2 - 1) * SOLID_THROW_VX,
    vy: SOLID_THROW_VY_MIN + Math.random() * (SOLID_THROW_VY_MAX - SOLID_THROW_VY_MIN),
    // 倾角在这里定下来：clone 从 data-product-angle 读同一个数字，落地不会跳角度。
    angle: (Math.random() * 2 - 1) * SOLID_TILT_MAX,
  }));
  seedProductSpawns(hints);
  logFx("产物出生提示", hints);
}

/** 跑掉还没执行的提交（幂等）。 */
function runCommit(run: RunContext): void {
  const commit = run.commit;
  run.commit = undefined;
  if (!commit) return;
  run.committed = true;
  try {
    commit();
  } catch (error) {
    logFx("提交状态失败", error);
  }
}

/**
 * ④ 落地：先递出生提示 → 再 commit（改状态 + render）→ 同一帧里把新产物藏起来。
 * 藏的动作和 render 在同一个同步任务里，浏览器还没画这一帧，所以「产物先出现在终点」这一帧
 * 从来不存在。这是整个修复的关键一句，不要挪到 await 之后。
 */
function commitAndHide(run: RunContext, kinds: readonly ReactionFxKind[], before: ReadonlySet<string>): HTMLElement[] {
  seedHints(kinds);
  runCommit(run);
  const fresh = freshProducts(before);
  for (const element of fresh) hideElement(run, element);
  return fresh;
}

/** 真实产物当前的倾角：物理引擎会把 data-product-angle 每帧写一遍。 */
function currentAngle(element: HTMLElement): number {
  return Number(element.dataset.productAngle ?? "0") || 0;
}

/**
 * ⑤ 一颗产物入场：从光晕中心飞向它**真实的**位置（每帧重新量，因为物理引擎正在动它）。
 *   气体：上凸抛物线（sin 拱形），落点是生成物区上半区（那正是气体浮上去的地方）；
 *   沉淀：水平先就位（ease-out）+ 横向随机抛出后收回（sin 拱），垂直按 t² 加速下坠 —— 合起来是抛物线。
 * 替身带和真实牌一样的倾角（data-product-angle）；**每帧重读**，因为真实牌落地后会被
 * 「重力回正」慢慢压平，替身跟着转，落地那一帧角度才不会跳。
 */
async function flyProductIn(run: RunContext, element: HTMLElement, from: FxPoint, delayMs: number): Promise<void> {
  if (delayMs > 0) {
    await animate(delayMs, () => {}, run);
    if (run.cancelled) return;
  }
  const live = rectOf(element);
  if (!live) {
    revealElement(run, element);
    return;
  }
  // rect 是「旋转后的包围盒」，替身的宽高要未旋转的布局尺寸，否则会大一圈。
  const w = element.offsetWidth || live.width;
  const h = element.offsetHeight || live.height;
  const angle = Number(element.dataset.productAngle ?? "0") || 0;
  const kind: ReactionFxKind = element.dataset.productKind === "gas" ? "gas" : "solid";
  const ghost = makeClone(element, { left: live.left + (live.width - w) / 2, top: live.top + (live.height - h) / 2, width: w, height: h }, run);
  if (!ghost) {
    revealElement(run, element);
    return;
  }
  const start = { x: from.x, y: from.y };
  const drift = kind === "solid" ? (Math.random() * 2 - 1) * SOLID_DRIFT : 0;
  placeCenter(ghost, start.x, start.y, angle);
  await animate(
    PRODUCT_FLY_MS,
    (t) => {
      const now = rectOf(element);
      const target = now ? centerOf(now) : centerOf(live);
      let x: number;
      let y: number;
      if (kind === "gas") {
        const eased = easeOutCubic(t);
        x = lerp(start.x, target.x, eased);
        y = lerp(start.y, target.y, eased) - Math.sin(Math.PI * t) * GAS_ARC;
      } else {
        const horizontal = easeOutCubic(Math.min(1, t * 1.7));
        x = lerp(start.x, target.x, horizontal) + drift * Math.sin(Math.PI * horizontal);
        y = lerp(start.y, target.y, t * t);
      }
      placeCenter(ghost, x, y, currentAngle(element));
    },
    run,
  );
  removeGhost(run, ghost);
  revealElement(run, element);
  logFx("产物落地", { kind, angle });
}

/* ─────────────── 对外接口 ─────────────── */

/** 把上一次还没跑完的特效全部收摊（换局 / 新反应插队 / detach 时用）。 */
export function cancelReactionFx(): void {
  const run = currentRun;
  currentRun = undefined;
  if (!run) return;
  run.cancelled = true;
  // 提交还没跑过就补上：牌已经从手里拿走了，状态不能因为动画被取消而丢掉。
  runCommit(run);
  for (const ghost of run.ghosts) ghost.node.remove();
  run.ghosts.clear();
  for (const element of run.hidden) if (element.isConnected) element.style.visibility = "";
  run.hidden.clear();
  clearHideRules(run);
}

/**
 * 立刻把「还没落地的状态」提交掉（幂等）。
 * submit() 的第一件事就是调它：上一段反应的 650ms 还没走完时状态是**故意**没更新的，
 * 不先补上，这一次出牌就会拿同一个旧状态去校验。
 */
export function flushReactionFx(): void {
  const run = currentRun;
  if (!run) return;
  runCommit(run);
}

export function isReactionFxRunning(): boolean {
  return currentRun !== undefined;
}

/**
 * 开始一次反应特效。**必须在 applyAction + render() 之前调用**：目标替身、手牌替身、
 * 「哪些产物是旧的」三件事都只能在旧 DOM 还在的时候拍快照。
 *
 * 返回值：undefined = 这次不是可表现的反应（没目标 / 系统要求减少动态效果 / 目标量不到尺寸），
 * 主流程照旧、什么都不会发生；否则返回一个 run，`done` 在整段序列跑完时 resolve。
 */
export function startReactionFx(input: ReactionFxInput): ReactionFxRun | undefined {
  if (prefersReducedMotion()) {
    logFx("跳过：系统要求减少动态效果");
    return undefined;
  }
  if (!input.target?.isConnected) return undefined;
  const targetElements = [input.target, ...(input.targets ?? [])].filter((el, index, all) => all.indexOf(el) === index && el.isConnected);
  const targetRects = targetElements.map((el) => rectOf(el)).filter((rect): rect is FxRect => Boolean(rect));
  if (targetRects.length === 0) return undefined;

  let settle: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const stub: RunContext = {
    cancelled: false,
    ghosts: new Set(),
    hidden: new Set(),
    rules: new Set(),
    commit: input.commit,
    committed: false,
    settle,
  };

  // 替身必须在 render()/ghost.cancel() 之前造好：目标节点下一行就会被替换掉，
  // 手牌那颗克隆体下一行就会被 cancel 从 DOM 里摘掉。这里同步拍完。
  const targetGhosts = targetElements.map((el, index) => makeClone(el, targetRects[index], stub)).filter((ghost): ghost is Ghost => Boolean(ghost));
  if (targetGhosts.length === 0) {
    logFx("跳过：量不到 body / 目标尺寸");
    return undefined;
  }
  const sourceRect = input.source?.rect;
  const sourceTotal = Math.max(1, input.sourceCount ?? 1);
  const allocations = targetGhosts.map((_, index) => {
    const base = Math.floor(sourceTotal / targetGhosts.length);
    return base + (index < sourceTotal % targetGhosts.length ? 1 : 0);
  }).filter((count) => count > 0);
  const handGhosts = input.source && sourceRect
    ? allocations.map((count) => makeClone(input.source!.node, sourceRect, stub, count)).filter((ghost): ghost is Ghost => Boolean(ghost))
    : [];
  const leftoverRect = input.leftoverTarget ? rectOf(input.leftoverTarget) : undefined;
  const leftoverGhosts = input.source && sourceRect && leftoverRect && (input.leftoverCount ?? 0) > 0
    ? [makeClone(input.source.node, sourceRect, stub, input.leftoverCount ?? 0)].filter((ghost): ghost is Ghost => Boolean(ghost))
    : [];
  // 手牌区里那张**真实**的牌：状态要到光晕结束才落地，在那之前它不会消失，先藏起来。
  if (input.source?.hide) hideElement(stub, input.source.hide);
  if (input.source?.hideSelector) hideByRule(stub, input.source.hideSelector);

  cancelReactionFx();
  currentRun = stub;
  // 「旧产物基线」在 cancelReactionFx() 之后记：上一段特效的提交会重渲染生成物区，
  // 早于它记的基线会把上一段的产物误算成本次的新产物。
  const beforeKeys = productKeySet();
  const runId = ++runSeq;
  const kinds = input.productKinds ?? [];
  logFx("接管", { runId, hasHand: handGhosts.length > 0, targets: targetRects.length, kinds });

  void sequence(stub, targetGhosts, handGhosts, leftoverGhosts, targetRects, leftoverRect, beforeKeys, kinds);
  return { done };
}

async function sequence(
  run: RunContext,
  targetGhosts: Ghost[],
  handGhosts: Ghost[],
  leftoverGhosts: Ghost[],
  targetRects: FxRect[],
  leftoverRect: FxRect | undefined,
  beforeKeys: Set<string>,
  kinds: readonly ReactionFxKind[],
): Promise<void> {
  const targetCenters = targetRects.map(centerOf);
  const targetCenter = targetCenters[0];
  try {
    if (handGhosts.length) {
      // 多张出牌时每颗替身使用同一个目标索引，错开一点弧线，避免视觉上叠成一张牌。
      await Promise.all(handGhosts.map((handGhost, index) => {
        const targetRect = targetRects[Math.min(index, targetRects.length - 1)];
        const targetGhost = targetGhosts[Math.min(index, targetGhosts.length - 1)];
        const target = targetCenters[Math.min(index, targetCenters.length - 1)];
        const from = { x: handGhost.x, y: handGhost.y };
        const spread = index - (handGhosts.length - 1) / 2;
        const beside = { x: targetRect.left - targetRect.width * 0.35, y: targetRect.top - targetRect.height * 0.1 + spread * 12 };
        return throwToTarget(run, handGhost, from, beside).then(() => {
          if (run.cancelled) return;
          const mid = { x: (beside.x + handGhost.w / 2 + target.x) / 2, y: (beside.y + handGhost.h / 2 + target.y) / 2 };
          return magnet(run, handGhost, targetGhost, mid);
        });
      }));
      if (run.cancelled) return;
    }
    if (leftoverGhosts.length && leftoverRect) {
      const destination = {
        x: leftoverRect.left + leftoverRect.width * 0.45,
        y: leftoverRect.top + leftoverRect.height * 0.35,
      };
      await Promise.all(leftoverGhosts.map((ghost, index) =>
        throwToTarget(run, ghost, { x: ghost.x, y: ghost.y }, {
          x: destination.x - ghost.w / 2 + index * 10,
          y: destination.y - ghost.h / 2,
        }),
      ));
      if (run.cancelled) return;
    }
    // ③ 冷暖金光。到这里为止状态一行没改、render() 一次没跑。
    await burst(run, targetCenter, glowKind(kinds));
    // 光晕消失的同一刻，原有的离子 / 被打出的那张牌的替身一起退场。
    targetGhosts.forEach((ghost) => removeGhost(run, ghost));
    handGhosts.forEach((ghost) => removeGhost(run, ghost));
    leftoverGhosts.forEach((ghost) => removeGhost(run, ghost));
    if (run.cancelled) return;
    // ④ 状态落地（严格在这一刻）+ 同一帧藏起新产物。
    const fresh = run.commit ? commitAndHide(run, kinds, beforeKeys) : await adoptPolledProducts(run, beforeKeys);
    if (run.cancelled) return;
    if (fresh.length === 0) {
      logFx("没有找到新产物（可能被渲染合并进已有的组），本次不飞入");
      return;
    }
    // ⑤ 逐个入场。
    await Promise.all(fresh.map((element, index) => flyProductIn(run, element, targetCenter, index * PRODUCT_STAGGER_MS)));
    logFx("完成", { count: fresh.length });
  } catch (error) {
    // 任何 DOM 意外都不许把主流程拖挂（这里是 fire-and-forget 的 async 链，
    // 抛出去就是一个没人接的 rejection）。替身和藏起来的真实牌在 finally 里统一还原。
    logFx("中断", error);
  } finally {
    // 走到这里说明中途抛错 / 被取消：状态照样要落地，否则这张牌等于白打了。
    if (!run.committed) runCommit(run);
    targetGhosts.forEach((ghost) => removeGhost(run, ghost));
    handGhosts.forEach((ghost) => removeGhost(run, ghost));
    leftoverGhosts.forEach((ghost) => removeGhost(run, ghost));
    for (const element of run.hidden) if (element.isConnected) element.style.visibility = "";
    run.hidden.clear();
    clearHideRules(run);
    if (currentRun === run) currentRun = undefined;
    run.settle();
  }
}

/** 光晕色系：全是气体 → 冷光；有沉淀 / 完全不知道产物是什么 → 暖金。 */
function glowKind(kinds: readonly ReactionFxKind[]): ReactionFxKind {
  if (kinds.length === 0) return "solid";
  return kinds.every((kind) => kind === "gas") ? "gas" : "solid";
}

/** 联机兜底：轮询到产物 → 立刻藏起来（可能晚一帧，但不会再晚更多）。 */
async function adoptPolledProducts(run: RunContext, before: ReadonlySet<string>): Promise<HTMLElement[]> {
  const fresh = await waitForNewProducts(run, before);
  for (const element of fresh) hideElement(run, element);
  return fresh;
}
