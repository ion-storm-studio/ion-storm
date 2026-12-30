/**
 * 出牌平移动画：手牌 → 溶液区里的某个随机落点。
 *
 * 这个模块只管视觉，不认识任何游戏状态，也不判断「这张牌会不会反应」。
 * 对外只有一个入口 startPlayGhost()，它把动画拆成「先定坐标、再飞」两段：
 *   ① 拿点牌时的快照量矩形（getBoundingClientRect）
 *   ② 在溶液区的**安全区域**里随机挑一个落点（溶液区矩形减去**溶液区那张牌**的宽高，
 *      牌不会一半卡在墙外），Math.random() 算，两个坐标都随机
 *   ③ 立刻克隆一张牌挂到 body 上（position:fixed / z-index:9999 / pointer-events:none），
 *      requestAnimationFrame 每帧只改 transform（translate3d + scale，不碰 left/top/width，
 *      不触发重排）。scale 负责把克隆体从「手牌尺寸」缩到「溶液区尺寸」（两者已经脱钩：
 *      手牌 72-76px、溶液区 40-72px（按牌数缩）），落地那一帧尺寸正好和真实牌一致。
 * 落点在**起飞之前**就已经确定并交回调用方了，所以调用方可以在改状态之前就把它交给物理引擎
 * （physics.ts 的 primeSolutionLanding），真实牌一出现就被摆在落点上、藏起来等着；
 * 约 0.3s 后克隆体自删，调用方 releaseSolutionLanding()，真实牌在同一坐标现身并开始漂移。
 *
 * 为什么要有 PlayOrigin 快照：
 *   从「点下手牌」到「真正执行出牌」之间，界面上可能插入一次整页重渲染（操作弹窗那条路径就是
 *   先 render() 再 submit()）。那种情况下原来那个 <div class="card"> 已经被替换掉了，
 *   拿元素引用去量矩形会量到 0×0，动画就只能静默跳过 —— 表现出来的就是「牌瞬间闪现」。
 *   所以点牌那一刻就把矩形和一份深拷贝存下来（capturePlayOrigin），
 *   出牌时再优先找当前 DOM 里的同一张手牌（findLiveHandCard），找不到就用快照，动画永远飞得起来。
 *
 * 唯一和 DOM 的约定：溶液区容器带 class="solution-zone"（或 data-zone="solution"）。
 * 生成物区完全不在本模块视野里，不会被碰到。
 */

/** 飞行时长（ms）。用户要求「约 0.3s」。 */
const FLY_DURATION_MS = 300;
/** 收尾淡出的起点（0~1 的进度）：最后这一小段淡出，避免克隆体消失、真卡出现时"啪"地跳一下。 */
const FADE_FROM = 0.85;

export type AnimPoint = { x: number; y: number };
export type AnimRect = { left: number; top: number; width: number; height: number };

/**
 * 「这张牌是从手里哪个位置打出去的」——点下手牌那一刻拍下的快照。
 * rect / node 在元素已经被重渲染掉之后依然可用，见文件头的说明。
 */
export type PlayOrigin = {
  /** 牌面 id（CardId，这里只当字符串用，不 import 游戏类型）。 */
  cardId: string;
  /** 同名多张牌时的手牌下标；渲染里没有这个属性时是 undefined。 */
  cardIndex?: number;
  /** 点牌那一刻的视口矩形。 */
  rect: AnimRect;
  /** 点牌那一刻的深拷贝，元素已经不在 DOM 里时用它当克隆体。 */
  node: HTMLElement;
};

/** 溶液区容器：优先 .solution-zone，退到 data-zone="solution"（renderBoard 里两个都挂了）。 */
export function solutionAreaElement(): HTMLElement | undefined {
  return (
    document.querySelector<HTMLElement>(".solution-zone") ??
    document.querySelector<HTMLElement>('[data-zone="solution"]') ??
    undefined
  );
}

/** 溶液区容器的矩形（视口坐标）。量不到 / 尺寸为 0 时返回 undefined。 */
export function solutionAreaRect(): AnimRect | undefined {
  const el = solutionAreaElement();
  if (!el) return undefined;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  return rect;
}

/**
 * 溶液区里一张牌的**实际尺寸**（视口像素）。
 *
 * 为什么要单独量：手牌和溶液区已经不是同一个尺码了（手牌 72-76px，溶液区 40-72px（按牌数缩）），
 * 而克隆体是从手牌起飞的。飞行途中按这个尺寸把克隆体等比缩下去，落地那一刻真实牌的大小
 * 正好接上 —— 否则「一张牌飞过去、落地突然缩一半」会明显跳一下。
 *
 * 量法：往溶液区里塞一张隐藏的 .card，量完立刻删掉。position:absolute 不参与布局、
 * 不改变容器尺寸，所以不会触发 ResizeObserver、也不会把溶液区挤动一下；
 * 溶液区空着（刚开局一张牌都还没打出去）时同样能量到，不依赖「里面已经有一张牌」。
 * 量不到（容器不在 / 尺寸为 0）时返回 undefined，调用方退化成「不缩放」。
 */
function solutionCardSize(zone: HTMLElement | undefined): { width: number; height: number } | undefined {
  if (!zone) return undefined;
  const probe = document.createElement("div");
  probe.className = "card";
  probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;margin:0";
  zone.append(probe);
  const rect = probe.getBoundingClientRect();
  probe.remove();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  return { width: rect.width, height: rect.height };
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function toAnimRect(rect: { left: number; top: number; width: number; height: number }): AnimRect {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/**
 * 在溶液区里随机挑一个落点。
 *   x ∈ [rect.left, rect.left + rect.width  - cardW]
 *   y ∈ [rect.top,  rect.top  + rect.height - cardH]
 * 溶液区比牌还小（极端窄屏 / 刚布局完）时，两个区间退化为贴左上角，不会算出负数区间。
 * 返回视口坐标的左上角，以及它在容器内的坐标（左上角）。
 * 注意：新版物理引擎用**中心**坐标（见 physics.ts），primeSolutionLanding 收到左上角后会自己加半张牌。
 */
export function randomLandingInSolution(
  card: { width: number; height: number },
  rect: AnimRect = solutionAreaRect() ?? { left: 0, top: 0, width: 0, height: 0 },
): { left: number; top: number; x: number; y: number } {
  const spanX = Math.max(0, rect.width - card.width);
  const spanY = Math.max(0, rect.height - card.height);
  const x = Math.random() * spanX;
  const y = Math.random() * spanY;
  return { left: rect.left + x, top: rect.top + y, x, y };
}

/**
 * 克隆体的全部行内样式。手牌那张牌在 .card-grid 里是 flex 项，脱离容器挂到 body 上以后
 * flex 那套不再生效，所以宽高按当前矩形钉死；position:fixed / z-index:9999 / pointer-events:none
 * 三件套保证它浮在所有界面之上、又不抢点击。
 * transform-origin 用 0 0：左上角永远压在位移后的落点上，缩放也绕左上角做
 * （溶液区的牌比手牌小，飞行末段要等比缩下去，见 flightScale），和物理引擎的 body 坐标严格对齐。
 */
function cloneStyle(rect: AnimRect): string {
  return [
    "position:fixed",
    `left:${rect.left}px`,
    `top:${rect.top}px`,
    `width:${rect.width}px`,
    `height:${rect.height}px`,
    "margin:0",
    "z-index:9999",
    "pointer-events:none",
    "transform:translate3d(0,0,0)",
    "transform-origin:0 0",
    "will-change:transform,opacity",
    // 克隆体是静态一帧：把入场 / 高亮这一类动画全停掉，否则手牌上的 dealing-card、
    // card-playable-highlight（呼吸外发光在 ::after 上）会被一起克隆过来。
    "animation:none",
    "transition:none",
    "box-sizing:border-box",
  ].join(";");
}

/** 克隆体只负责好看：摘掉所有交互 / 身份属性，免得它被 [data-card] 这套选择器再选中一次。 */
function stripClone(clone: HTMLElement): void {
  for (const attr of ["data-card", "data-card-index", "data-card-description", "data-card-description-key", "id"]) {
    clone.removeAttribute(attr);
  }
  for (const cls of ["selected", "same-card-hint", "card-playable-highlight", "dealing-card", "fly-clone"]) {
    clone.classList.remove(cls);
  }
  clone.classList.add("fly-clone");
  clone.setAttribute("aria-hidden", "true");
  clone.tabIndex = -1;
}

/**
 * 点下手牌时调用：把「从哪起飞」这件事**固化下来**。
 * 之后无论中间发生多少次整页重渲染，都还能拿这份快照飞。
 */
export function capturePlayOrigin(el: Element | null | undefined): PlayOrigin | undefined {
  if (!el || !(el instanceof HTMLElement) || !el.isConnected) return undefined;
  const cardId = el.dataset.card;
  if (!cardId) return undefined;
  const rect = toAnimRect(el.getBoundingClientRect());
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  const index = el.dataset.cardIndex;
  return {
    cardId,
    cardIndex: index === undefined ? undefined : Number(index),
    rect,
    node: el.cloneNode(true) as HTMLElement,
  };
}

/** 当前 DOM 里的同一张手牌（如果它还在）：位置重新量、隐身也只隐它。 */
function findLiveHandCard(origin: PlayOrigin): HTMLElement | undefined {
  const card = `[data-card="${CSS.escape(origin.cardId)}"]`;
  const index = origin.cardIndex === undefined ? "" : `[data-card-index="${origin.cardIndex}"]`;
  const selector = `.handbar ${card}${index}`;
  const found = document.querySelector<HTMLElement>(selector);
  if (found) return found;
  // 下标对不上（手牌增删让它变了）时，退一步认「手牌区里的同名牌」里第一张还在的。
  return document.querySelector<HTMLElement>(`.handbar ${card}`) ?? undefined;
}

/**
 * 一次出牌的「幽灵卡牌」句柄。创建之后它就已经挂在 body 上、正在朝落点飞，
 * 调用方可以放心地去改游戏状态、整页重渲染——克隆体不在 #app 里，重渲染碰不到它。
 */
export type PlayGhost = {
  /** 这张牌是谁（物理引擎靠它认牌面公式）。 */
  cardId: string;
  /** 克隆体（position:fixed + z-index:9999）。 */
  element: HTMLElement;
  /** 起飞时在视口中的矩形。 */
  from: AnimRect;
  /** 落点（溶液区容器内坐标，物理引擎直接吃这个）。 */
  landing: AnimPoint;
  /** 飞行动画：落地时 resolve（克隆体已经自删）；被 cancel() 时 resolve undefined。 */
  flight: Promise<AnimPoint | undefined>;
  /** 取消：立刻删掉克隆体，不飞（动作被引擎拒绝时用；发生在同一帧内，人眼看不到）。 */
  cancel(): void;
};

/**
 * 创建幽灵卡牌并立刻起飞。**必须在改状态之前调用**（这是整个动画时序的第一颗扣子）：
 *   ① 拿点牌时的快照量矩形 → ② 在溶液区里先算好随机落点 → ③ 克隆一张牌挂到 body 上、马上开始飞
 * 之后调用方再去 applyAction + render()：真实的那张牌已经进溶液区了，按落点钉住、藏在克隆体下面，
 * 等 flight resolve，克隆体消失、真实牌现身并拿到随机速度。
 *
 * 返回 undefined 的两种情况（都静默：没有克隆体就没人需要等它）：
 *   - 溶液区不存在 / 尺寸为 0（起始界面、非对局画面）；
 *   - 系统里开了「减少动态效果」（prefers-reduced-motion: reduce）。
 */
export function startPlayGhost(origin: PlayOrigin | null | undefined, fromHand = true): PlayGhost | undefined {
  if (!origin) return undefined;
  const area = solutionAreaRect();
  if (!area || prefersReducedMotion()) return undefined;

  // 起点优先用当前 DOM 里的那张手牌：位置是最新的（手牌区可能被滚动过）。
  // 找不到（中间被整页重建掉了，比如「多条合法操作 → 弹窗 → 选中」这条路径）就用点牌时的快照。
  const live = fromHand ? findLiveHandCard(origin) : undefined;
  const from = live ? toAnimRect(live.getBoundingClientRect()) : origin.rect;
  if (from.width <= 0 || from.height <= 0) return undefined;

  // 落点按**溶液区那张牌**的尺寸算（不是手牌的尺寸）：牌缩小以后可用的落点范围更大，
  // 也和物理引擎真正夹取的范围一致（body 的宽高就是溶液区那张牌的宽高）。
  const target = solutionCardSize(solutionAreaElement());
  const landing = randomLandingInSolution(target ?? { width: from.width, height: from.height }, area);
  // 飞行末段把克隆体等比缩到溶液区尺寸：真实牌在落点上是 target.width × target.height，
  // 克隆体落地那一帧也必须正好这么大，否则「大牌飞过去 → 小牌突然出现」就穿帮了。
  // 量不到 target 时两个系数都是 1，行为和以前完全一样（纯位移，不缩放）。
  const scaleX = target ? target.width / from.width : 1;
  const scaleY = target ? target.height / from.height : 1;

  const clone = (live ?? origin.node).cloneNode(true) as HTMLElement;
  stripClone(clone);
  clone.style.cssText = cloneStyle(from);
  document.body.append(clone);

  // 位移量就是「落点左上角 − 起飞时左上角」：克隆体用 left/top 钉在原位，
  // 所以 transform 只承担相对位移，落点即 from.left + dx。
  const dx = landing.left - from.left;
  const dy = landing.top - from.top;
  const startedAt = performance.now();

  let settled = false;
  let guard = 0;
  let settle: (value: AnimPoint | undefined) => void = () => undefined;
  const flight = new Promise<AnimPoint | undefined>((resolve) => {
    settle = resolve;
  });
  const finish = (value: AnimPoint | undefined): void => {
    if (settled) return;
    settled = true;
    window.clearTimeout(guard);
    clone.remove();
    settle(value);
  };

  const frame = (now: number): void => {
    if (settled) return;
    // 进度夹在 [0,1]：正常不会越界，但万一 rAF 的时间戳比 performance.now() 的起点还小
    // （时钟被调整之类），负数进度会让动画永远停不下来。
    const progress = Math.max(0, Math.min(1, (now - startedAt) / FLY_DURATION_MS));
    const eased = easeOutCubic(progress);
    const opacity = progress < FADE_FROM ? 1 : 1 - (progress - FADE_FROM) / (1 - FADE_FROM);
    // 位移 + 缩放写在同一行 transform 里（transform-origin 是 0 0，缩放绕左上角做，
    // 所以左上角始终压在「位移后的落点」上，和物理引擎的 body 坐标严格对齐）。
    // progress = 1 时 scale 正好等于 scaleX / scaleY，克隆体的大小 = 真实牌的大小。
    const scale = `${(1 + (scaleX - 1) * eased).toFixed(4)}, ${(1 + (scaleY - 1) * eased).toFixed(4)}`;
    clone.style.transform = `translate3d(${(dx * eased).toFixed(2)}px, ${(dy * eased).toFixed(2)}px, 0) scale(${scale})`;
    clone.style.opacity = opacity.toFixed(3);
    if (progress < 1) {
      window.requestAnimationFrame(frame);
      return;
    }
    finish({ x: landing.x, y: landing.y });
  };
  // 兜底：标签页切到后台时 rAF 会被浏览器暂停，调用方还等着 flight 收尾（真实牌会一直被藏着）。
  // 到点没等到帧就直接收尾，让牌现身、物理接手。
  guard = window.setTimeout(() => finish(undefined), FLY_DURATION_MS + 500);
  window.requestAnimationFrame(frame);

  return {
    cardId: origin.cardId,
    element: clone,
    from,
    landing: { x: landing.x, y: landing.y },
    flight,
    cancel: () => finish(undefined),
  };
}
