/**
 * 生成物区独立物理引擎（浮力 / 重力两套力场 + 按种类分区的碰撞规则）。
 *
 * ══ 为什么**不**复用 physics.ts ════════════════════════════════════════════════════
 * physics.ts 是溶液区的引擎，它的力场只有一个：随机初速度 + 匀速漂移 + 撞墙反弹。
 * 生成物区要的是完全相反的两种「单向外力」：
 *   · 气体必须自己往**上**浮，浮到顶就停住、改成水平游走；
 *   · 沉淀必须自己往**下**沉，沉到底就停住、并且按面积互相挤成整齐的几排。
 * 两者连碰撞都不共用：气体与气体只在 x 轴弹开（y 都被顶边锁死），沉淀与沉淀要按质量分配推力，
 * 气体撞到沉淀则只抬气体、不动沉淀。把这些塞进 SolutionPhysics 会把「匀速漂移」那套假设改烂，
 * 溶液区的行为也会跟着变。所以这里是一份独立实现，**没有一行共享**：
 *   physics.ts   → .solution-zone（离子漂移）
 *   products-physics.ts → .products-zone（浮力 / 重力 / 堆叠）
 *
 * ══ 坐标系与边界（和用户给的公式一一对应） ══════════════════════════════════════════
 *   W, H        生成物区容器的**实测**宽高：每帧 container.clientWidth / clientHeight
 *   w, h        一个生成物实体（= .products-zone 的一个直接子元素）的**实测**宽高
 *   x, y        实体的**中心**坐标（相对容器 padding box 左上角，px）
 *   vx, vy      速度（px/s）。y 轴朝下，所以「向上」= vy < 0。
 *
 * 中心坐标的边界就是「实体不许出容器」：
 *   x ∈ [w/2, W - w/2]          ← 左右两侧
 *   y ∈ [h/2, H - h/2]          ← 顶部（气体停这里）/ 底部（沉淀停这里）
 * 容器比实体还小时（W < w），区间会变成负数，一律用
 *   maxX = Math.max(w/2, W - w/2)   maxY = Math.max(h/2, H - h/2)
 * 兜住，再 `x = clamp(x, w/2, maxX)` 锁死——**永远算不出 NaN / 负区间**。
 *
 * 为什么用 clientWidth / clientHeight 而不是 getBoundingClientRect()：
 *   子元素是 position:absolute，定位基准是容器的 **padding box**（border 以内），
 *   而 clientWidth / clientHeight 正好就是 padding box 的宽高（不含 border、不含滚动条）。
 *   同一个数字既当边界又当定位基准，实体才不会贴着右边框漏出去 1px。
 *   getBoundingClientRect() 会把 border 算进去，这里**不用**它量容器。
 *   实体的宽高反过来用 offsetWidth / offsetHeight：它们含 border / padding、**不含 transform**。
 *   沉淀是带 rotate 画的，rect 量出来是「旋转后的包围盒」（60×84 的牌倾斜 20° 会变成 85×99），
 *   拿它当实体尺寸会让每帧的尺寸比较一直判成「变了」，hw/hh 逐帧自我放大（见 measureItems 注释）。
 *
 * ══ 力（每帧、每子步都要积分） ═══════════════════════════════════════════════════
 *   气体（kind === "gas"）：
 *     vy -= BUOYANCY × dt          持续的向上浮力
 *     vy ∈ [-MAX_UP, MAX_DOWN]     夹住，免得帧率抖动时一次冲出容器
 *     y ≤ h/2                      → y = h/2、vy = 0（到达顶部边界，停止向上）
 *     在顶部时 vx = ±WANDER_SPEED  水平随机游走：撞墙 / 随机计时到点就换方向
 *   沉淀（kind === "solid"，以及 weak/micro/special 这些非气体产物）—— 按「低摩擦水平面上的刚体木块」处理：
 *     vy += GRAVITY × dt           持续的向下重力
 *     vy ≤ MAX_FALL                夹住终端速度
 *     y ≥ H - hh                   → y = H - hh、vy = 0（**不反弹**：触底即刻转为水平滑动）
 *     落地后 vx *= 0.95 / 帧        动摩擦：200px/s 滑进来约 1.1s、66px 停住；低于 6px/s 直接归零
 *     落地后 angle → 0             重力回正力矩 + 角阻尼，平滑躺平（见「倾角」一节）
 *   新生成的沉淀（spawn / 出生提示）：出生点带随机水平初速度 + 随机向下初速度 + 随机倾角，
 *     于是入场就是一条抛物线；停下时按 hh（倾斜后的包围盒半高）算出来的底边仍然准确。
 *
 * ══ 倾角（用户要求：「下坠 / 碰撞时可以有倾斜，落地静止后平滑回正」）══════════════════
 *   · 沉淀抽一次 ±20° 的随机倾角，记进位置缓存（重渲染不会重新转一遍）；
 *   · 画法：transform: translate3d(x - w/2, y - h/2, 0) rotate(a deg)，transform-origin 是中心；
 *   · 边界（墙 / 顶 / 底）按**倾斜后的包围盒** hw / hh 夹 → 斜着的牌也不会被 overflow 裁掉角；
 *   · 两两碰撞按 OBB（倾斜后的**真矩形**）算，见下一节 —— 所以倾斜不会再带来像素级重叠；
 *   · 落地（贴着地面，或被下面那张牌托住）以后受「重力回正力矩」-k·sin(angle) 和角阻尼，
 *     平滑回到 angle = 0 的平躺平衡态，并在 0 附近吸附归零（不留千分之几度的残留）。
 *   · 倾角同时写到 data-product-angle 上：反应特效的克隆体读它，落地那一帧角度不跳。
 *
 * ══ 碰撞（三套规则，按种类分派） ═══════════════════════════════════════════════════
 *   气体 × 气体：AABB 相交 → **只沿 x 轴**互相弹开（各退半个穿透量 + slop，
 *                靠墙那一个不让位、没走完的量补偿给另一个），
 *                并交换水平方向（游走方向一起换，否则下一帧又撞回去）。
 *                两者 y 都被顶边锁死，所以不需要也不能沿 y 推开——那样会把气体顶出容器。
 *   沉淀 × 沉淀：**有向包围盒（OBB）+ 分离轴 SAT** 求最小分离向量（MTV）：
 *                倾斜的牌按倾斜后的矩形算，所以牌与牌之间**不会有像素重叠**（用户红线）；
 *                沿 MTV 按**质量（= 面积 w×h）反比**分开：轻的让得多；
 *                一方被墙 / 地面 / 天花板卡住的那部分补偿给另一方（不会「一半推力撞墙 → 仍然重叠」）；
 *                这条轴根本推不开（容器比牌还窄）就换另一条轴，见 perpendicular；
 *                法线方向的相对速度按完全非弹性冲量抵消（不弹、不抖），切向交给地面摩擦。
 *   气体 × 沉淀：先沿分离向量把**气体**推开（它轻、本来就贴着顶边游走），
 *                头顶被顶边夹住时改横向挤开气体，横向也被墙夹死才让沉淀让位。
 *                旧实现在这里是**无条件 teleport** 再被 lockOne 夹回顶边 ——
 *                沉淀堆到顶边时气体等于原地不动，两块牌像素级重叠、每帧重复（用户报的「量子纠缠」）。
 *   卡死的摞：几轮分离后还压着 > JAM_DEPTH，说明竖直方向已经没解（上顶天花板、下压地面）：
 *                真实木块这时会横向滑开，所以按 JAM_SLIDE/帧 把它们摊开，直到压不着为止。
 *
 * ══ 出生点（为什么不是纯随机） ═══════════════════════════════════════════════════
 *   新沉淀从顶边抛落，横坐标走 spawnX：抽 SPAWN_LANES 个候选，挑与已有实体横向重叠最少的那个。
 *   纯随机会让一起出生的几块落在同一段 x 上（实测横向重叠总量 652px、最大穿透 26px），
 *   拣空位能压到 197px / 9.6px，而且仍然是随机的（同一个 seed 仍然完全可复现）。
 *
 * ══ 降级（和溶液区同一条用户规则：显示总面积 > 70%） ════════════════════════════════
 *   Σ(w_i × h_i) > W × H × 0.7  → 立刻停 rAF、清掉 absolute/transform，退回普通换行排列。
 *   溶液区那条线是 0.6（SOL_FILL_LIMIT），这里是 0.7（用户对生成物区的明确要求），
 *   所以两个常量**故意分开写**，不共享。
 *
 * ══ 性能 ════════════════════════════════════════════════════════════════════════
 *   · 位置更新只用 transform: translate3d(x, y, 0) rotate(a)（不碰 left/top/width，不触发重排）；
 *   · requestAnimationFrame 驱动，单帧 dt 上限 48ms、最多拆 3 个子步（切后台回来不会瞬移）；
 *   · 实体数 > 10 时碰撞每两帧算一次（积分仍然每帧都算，运动不会卡）。
 *
 * ══ 生命周期 ═════════════════════════════════════════════════════════════════════
 *   app.ts 每次 render() 之后调用 attachProductsMotion(容器)，幂等：
 *   先停掉上一轮 → 重新量尺寸 → 重新裁决 → 位置按「实体指纹」从缓存认领（不重新摆一遍）。
 */

/* ─────────────── 常量：调一个数字就能改手感 ─────────────── */

/** 面积降级阈值：生成物总面积 > 容器面积 × 这个比例 → 停物理、退回普通排列。用户要求 70%。 */
export const PRODUCT_FILL_LIMIT = 0.7;
/** 气体受到的向上浮力（px/s²）。 */
const GAS_BUOYANCY = 1500;
/** 气体上升速度上限（px/s）：气泡冲得太快看不出「浮」的过程。 */
const GAS_MAX_UP = 320;
/** 气体向下速度上限（px/s）：被别的实体顶下去时也别自由落体。 */
const GAS_MAX_DOWN = 60;
/** 气体在顶部的水平游走速度（px/s）。 */
const GAS_WANDER_SPEED = 46;
/** 气体水平方向「随机换向」的间隔（ms）：[min, max]。 */
const GAS_FLIP_MIN_MS = 700;
const GAS_FLIP_MAX_MS = 1800;
/** 气体水平方向阻尼（1/s）：被挤开以后不会一直匀速横穿整个容器。 */
const GAS_DRAG = 2.2;
/** 沉淀受到的重力（px/s²）。 */
const SOLID_GRAVITY = 2100;
/** 沉淀终端速度（px/s）。 */
const SOLID_MAX_FALL = 1200;
/** 落地后的**动摩擦**：每帧保留的水平速度（用户指定 0.95）。
 *  按 dt 折算成 0.95^(dt×60)，拆子步不会改变手感。从 200px/s 滑进来约 1.1s、滑出约 66px ——
 *  「慢慢滑停」而不是急刹，也不会一直抽搐。 */
const SOLID_GROUND_FRICTION = 0.95;
/** 空中的水平阻力（每帧）：几乎为零，抛出去的抛物线才不会被压扁。 */
const SOLID_AIR_DRAG = 0.999;
/** 贴地时水平速度低于这个值直接归零（px/s）：防止「永远在滑一点点」的抽搐。 */
const SOLID_STOP_SPEED = 6;
/** 「砸下来」的判定速度（px/s）：只有比它更快地触底，才把水平速度转成旋转。
 *  静止时每帧重力只加 ~11px/s，远低于它 → 不会反复注入旋转（那就是抽搐的来源）。 */
const SOLID_IMPACT_SPEED = 120;
/** 落地冲击把水平速度转成旋转的比例（deg/s per px/s）：滑进来会带一点倾倒感。 */
const SOLID_SPIN_FROM_SPEED = 0.04;
/** 落地后的「重力回正」力矩（1/s²）：平躺（angle = 0）是唯一的稳定平衡，
 *  倾斜时按 -k·sin(angle) 往回转。k = 100 换算成角度制正好是 ω = 10 rad/s
 *  （四分之一周期 0.16s）；配合下面的阻尼实测：20° 起约 0.5s 看着已经躺平、0.8s 吸附归零。 */
const SOLID_TOPPLE = 100;
/** 角阻尼（1/s）：ζ = c/(2ω) = 0.6，稍微欠阻尼 —— 回正有一点「收住」的手感，但不来回摆。 */
const SOLID_ANGULAR_DAMPING = 12;
/** 旋转角速度上限（deg/s）：牌只会「歪一下」，不会翻跟头。 */
const SOLID_SPIN_MAX = 90;
/** 动态倾角的绝对上限（度）：比出生倾角（20°）略大，落地前后都夹得住。 */
const SOLID_TILT_LIMIT = 26;
/** 贴地时 |angle| 和 |角速度| 都低于这两个值就吸附到「完全躺平」，
 *  否则会留下一个永远回不正的千分之几度、paint 每帧都在改写 transform。 */
const SOLID_SETTLE_ANGLE = 0.3;
const SOLID_SETTLE_SPIN = 1.5;
/** 沉淀的随机倾角上限（度）：±这个值。按下标走确定性随机，并且记进位置缓存，重渲染不会重新转一次。 */
const SOLID_TILT_MAX = 20;
/** 新生成的沉淀「被抛出来」的水平初速度上限（px/s，正负对称）。 */
const SOLID_THROW_VX = 170;
/** 新生成的沉淀向下初速度范围（px/s）：让它一出生就是「往下掉」，不是「摆在那儿」。 */
const SOLID_THROW_VY_MIN = 120;
const SOLID_THROW_VY_MAX = 320;
/** 撞左右墙的速度衰减：0.25 = 撞一下掉 3/4 速度。
 *  木块撞墙不该弹回来（原来的 0.55 撞完还在半空中来回晃），滑到底就停住。 */
const WALL_BOUNCE = 0.25;
/** 单帧 dt 上限（ms）：切后台标签页回来时第一帧可能是几秒。 */
const MAX_DT_MS = 48;
/** 一帧最多拆几段子步。 */
const MAX_SUBSTEPS = 3;
/** 同一帧里两两分离最多迭代几轮（一堆实体挤在角落时一轮推不开）。 */
const COLLISION_PASSES = 4;
/** 分离时多推出去的一点点余量（px），防止下一帧又判定成相撞、原地抖动。 */
const SEPARATION_SLOP = 0.05;
/** 边界判定的容差（px）：夹取之后的浮点误差。也用来说明「已经贴在这面墙上了」。 */
const BOUND_EPSILON = 0.5;
/** 「这一侧还有没有余量可走」的探针距离（px）。必须**明显大于** BOUND_EPSILON，
 *  否则贴地 / 顶到天花板的实体会被探针判成「还能走 2px」，位移又被夹回原处 —— 两块牌就永远分不开。 */
const PIN_PROBE = 2;
/** 新沉淀出生时抽几个候选横坐标，挑最不挤的那个（见 spawnX）。 */
const SPAWN_LANES = 5;
/** 几轮分离之后还压着多深（px）算「卡死」，需要横向摊开（见 spreadJammed）。 */
const JAM_DEPTH = 0.5;
/** 摊开时每帧最多横向挪多远（px/帧）：60px/s，看得出来是滑开而不是瞬移。 */
const JAM_SLIDE = 1;
/** 实体数超过这个值，碰撞降频。 */
const COLLISION_STRIDE_LIMIT = 10;
/** 降频时每几帧算一次碰撞。 */
const COLLISION_STRIDE = 2;
/** 「尺寸变了」的判定精度（px）：getBoundingClientRect() 会有 0.1 级亚像素抖动。 */
const SIZE_EPSILON = 0.5;
/** 窗口尺寸变化后的防抖（ms）。 */
const RESIZE_DEBOUNCE_MS = 150;
/** 调试开关：localStorage.ionStormProductsDebug = "1" 时打印裁决过程。 */
const DEBUG_KEY = "ionStormProductsDebug";

/* ─────────────── 类型 ─────────────── */

/** 生成物区的两种受力模型。非气体的一切产物都按 solid 处理（都要往下沉）。 */
export type ProductZoneKind = "gas" | "solid";

export type ProductBodyInit = {
  /** 实体指纹（跨重渲染认领位置用）。 */
  id: string;
  kind: ProductZoneKind;
  w: number;
  h: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  /** 倾角（度）。不给就按种类来：沉淀随机 ±SOLID_TILT_MAX、气体永远是 0。 */
  angle?: number;
  /** 角速度（度/秒）。位置缓存会带上它，重渲染时正在回正的牌不会突然停住。 */
  av?: number;
  /**
   * true = **这次是新生成的实体，由物理决定入场**：沉淀会拿到一个随机出生点（顶边）+ 随机初速度
   * （水平 ±、垂直向下），以抛物线坠入底部；气体照旧从顶边浮起。
   * 缺省 = 用上面给的坐标 / 速度（重渲染、首次接管走这条）。
   * 注意：沉淀只要**没给 x** 就等于 spawn（见 place()）——出生点必须由物理抽，
   * 否则调用方传什么 x 就全挤在什么 x 上。
   */
  spawn?: boolean;
};

export type ProductBody = {
  id: string;
  kind: ProductZoneKind;
  w: number;
  h: number;
  /** 中心坐标（相对容器 padding box）。 */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 倾角（度）：画出来是 rotate(angle)，同时决定 hw / hh（包围盒）和 OBB 碰撞的朝向。 */
  angle: number;
  /** 角速度（度/秒）：掉下来 / 被撞时会转，落地后靠重力力矩 + 阻尼回正到 0。 */
  av: number;
  /** 倾斜后的包围盒半宽 / 半高：边界（墙 / 顶 / 底）按它夹，斜着的牌也不会戳出生成物区。 */
  hw: number;
  hh: number;
  /** 朝向的缓存：cos(angle) / sin(angle)。OBB 的 SAT 每帧要用它算投影半径。 */
  cos: number;
  sin: number;
  /** 质量 = 面积。碰撞按质量反比分配推力。 */
  mass: number;
  /** 气体在顶部的游走方向：+1 向右、-1 向左。 */
  wanderDir: 1 | -1;
  /** 还有多少秒换一次游走方向。 */
  flipIn: number;
};

export type ProductsPlanReason = "ok" | "empty" | "size" | "fill";

export type ProductsPlan = {
  ok: boolean;
  reason: ProductsPlanReason;
  containerWidth: number;
  containerHeight: number;
  itemCount: number;
  /** 所有实体面积之和 ÷ 容器面积（0~1+）。 */
  fillRatio: number;
};

export type ProductsPlanInput = {
  containerWidth: number;
  containerHeight: number;
  items: readonly { w: number; h: number }[];
};

/* ─────────────── 裁决（纯函数，不碰 DOM；单测直接喂数字） ─────────────── */

/**
 * 裁决：这一屏到底跑不跑物理。三条规则，按顺序短路：
 *   1. 没有实体 → empty（没东西要动，何必开表）；
 *   2. 容器或某个实体量不到尺寸 / 实体比容器还大 → size（物理没有意义，直接普通排列）；
 *   3. Σ(w×h) > W×H×0.7 → fill（用户规则：总面积超过 70% 就切成非动画排列）。
 * 故意**没有**「整格排不下」这条：沉淀本来就要一层一层往上叠，
 * 用「格数 < 个数」去否决会把正常的堆叠判成失败（溶液区那条 capacity 规则不适用于这里）。
 */
export function planProductsMotion(input: ProductsPlanInput): ProductsPlan {
  const containerWidth = Math.max(0, input.containerWidth);
  const containerHeight = Math.max(0, input.containerHeight);
  const base = { containerWidth, containerHeight, itemCount: input.items.length, fillRatio: 0 };
  if (input.items.length === 0) return { ...base, ok: false, reason: "empty" };
  if (!(containerWidth > 0) || !(containerHeight > 0)) return { ...base, ok: false, reason: "size" };

  let area = 0;
  for (const item of input.items) {
    if (!(item.w > 0) || !(item.h > 0)) return { ...base, ok: false, reason: "size" };
    // 单个实体比容器还大：怎么摆都会漏出去，别装作能跑物理。
    if (item.w > containerWidth || item.h > containerHeight) return { ...base, ok: false, reason: "size" };
    area += item.w * item.h;
  }
  const fillRatio = area / (containerWidth * containerHeight);
  const plan = { ...base, fillRatio };
  if (fillRatio > PRODUCT_FILL_LIMIT) return { ...plan, ok: false, reason: "fill" };
  return { ...plan, ok: true, reason: "ok" };
}

/* ─────────────── 物理世界（纯数学，不读 DOM、不写 DOM） ─────────────── */

/** SAT 的结果：单位法线（从 a 指向 b）+ 沿法线的穿透深度。 */
type SatHit = { nx: number; ny: number; depth: number };

export class ProductsPhysics {
  readonly bodies: ProductBody[] = [];
  private W: number;
  private H: number;
  private random: () => number;

  constructor(options: { width: number; height: number; bodies: readonly ProductBodyInit[]; seed?: number; random?: () => number }) {
    this.W = Math.max(0, options.width);
    this.H = Math.max(0, options.height);
    this.random = options.random ?? mulberry32(options.seed ?? 0x9e3779b9);
    // 抛落的（没给坐标的沉淀）留到第二轮再摆：它们要靠 spawnX 挑空位，
    // 必须等有确定坐标的先就座（位置缓存 / 出生提示 / 气体），否则会正好砸在还没摆的那块身上。
    const spawns: { body: ProductBody; init: ProductBodyInit }[] = [];
    options.bodies.forEach((init, index) => {
      const w = Math.max(1, init.w);
      const h = Math.max(1, init.h);
      // 倾角：显式给的优先（出生提示 / 位置缓存），否则沉淀随机 ±SOLID_TILT_MAX、气体 0。
      const angle = init.angle ?? (init.kind === "gas" ? 0 : this.nextTilt());
      const body: ProductBody = {
        id: init.id,
        kind: init.kind,
        w,
        h,
        angle,
        av: init.av ?? 0,
        hw: w / 2,
        hh: h / 2,
        cos: 1,
        sin: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        mass: w * h,
        wanderDir: index % 2 === 0 ? 1 : -1,
        flipIn: this.nextFlipDelay(),
      };
      this.updateExtents(body);
      this.bodies.push(body);
      if (body.kind === "solid" && (init.spawn === true || init.x === undefined)) spawns.push({ body, init });
      else this.place(body, init);
    });
    for (const item of spawns) this.place(item.body, item.init);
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

  /** 当前该用的碰撞频率（1 = 每帧，2 = 每两帧）。实体多了碰撞降频，积分不降。 */
  get collisionStride(): number {
    return this.bodies.length > COLLISION_STRIDE_LIMIT ? COLLISION_STRIDE : 1;
  }

  /** 总面积 ÷ 容器面积，和 planProductsMotion 的 fillRatio 同一个定义。 */
  get fillRatio(): number {
    const area = this.bodies.reduce((sum, body) => sum + body.w * body.h, 0);
    const total = this.W * this.H;
    return total > 0 ? area / total : 0;
  }

  /** 容器尺寸变了：换边界并立刻把实体夹回来（位置连续，不重新摆位）。 */
  setBounds(width: number, height: number): void {
    this.W = Math.max(0, width);
    this.H = Math.max(0, height);
    this.lockAll();
  }

  /** 实体尺寸变了（窗口缩放 / 字号变化）：同步宽高、重算质量并夹回边界。 */
  syncSizes(sizes: readonly { w: number; h: number }[]): void {
    this.bodies.forEach((body, index) => {
      const size = sizes[index];
      if (!size || !(size.w > 0) || !(size.h > 0)) return;
      body.w = size.w;
      body.h = size.h;
      body.mass = size.w * size.h;
      // 尺寸变了包围盒也跟着变（倾斜后的 hw / hh 是宽高和角度的函数）。
      this.updateExtents(body);
    });
    this.lockAll();
  }

  /**
   * 推一帧。dtMs 单位毫秒。
   * options.collide = false 时只积分 + 锁边界、跳过两两碰撞（实体多时的降频，见 collisionStride）。
   */
  step(dtMs: number, options?: { collide?: boolean }): void {
    if (this.bodies.length === 0) return;
    const total = Math.max(0, Math.min(MAX_DT_MS, dtMs));
    if (!(total > 0)) return;
    const collide = options?.collide !== false;
    const substeps = Math.max(1, Math.min(MAX_SUBSTEPS, Math.ceil(total / (1000 / 60))));
    const dt = total / 1000 / substeps;
    for (let k = 0; k < substeps; k++) {
      this.integrate(dt);
      this.lockAll();
      if (collide) {
        this.resolvePairs();
        this.lockAll();
      }
    }
  }

  /* ---- 内部：积分 ---- */

  private integrate(dt: number): void {
    for (const body of this.bodies) {
      if (body.kind === "gas") {
        // 气体：持续向上浮力。vy 是「向下为正」，所以向上的加速度是减法。
        body.vy -= GAS_BUOYANCY * dt;
        if (body.vy < -GAS_MAX_UP) body.vy = -GAS_MAX_UP;
        if (body.vy > GAS_MAX_DOWN) body.vy = GAS_MAX_DOWN;
        body.vx *= Math.max(0, 1 - GAS_DRAG * dt);
      } else {
        this.integrateSolid(body, dt);
      }
      body.x += body.vx * dt;
      body.y += body.vy * dt;
    }
    this.wander(dt);
  }

  /**
   * 沉淀 = 低摩擦水平面上滑动的刚体木块。
   *   重力：一直加，直到终端速度；
   *   摩擦：**只有贴地（或被下面的牌托住）才吃动摩擦**（用户指定的 0.95/帧），
   *         空中几乎不减速 —— 不然抛出来的抛物线会被压扁，落地也不会有「滑一段」的惯性；
   *   回正：贴地时重力力矩 -k·sin(angle) 把牌往平躺压，角速度始终受阻尼，
   *         收敛后吸附到 angle = 0（平躺是唯一的受力平衡态）。
   */
  private integrateSolid(body: ProductBody, dt: number): void {
    body.vy += SOLID_GRAVITY * dt;
    if (body.vy > SOLID_MAX_FALL) body.vy = SOLID_MAX_FALL;

    const grounded = this.isSupported(body);
    const frames = dt * 60;
    body.vx *= Math.pow(grounded ? SOLID_GROUND_FRICTION : SOLID_AIR_DRAG, frames);
    if (grounded && Math.abs(body.vx) < SOLID_STOP_SPEED) body.vx = 0;

    // 回正：angle'' = -k·sin(angle)。sin 吃弧度、angle 是度，所以要乘 180/π：
    // 小角度下正好退化成 angle'' = -k·angle（度），ω² = k。
    if (grounded) body.av -= SOLID_TOPPLE * Math.sin((body.angle * Math.PI) / 180) * (180 / Math.PI) * dt;
    body.av *= Math.max(0, 1 - SOLID_ANGULAR_DAMPING * dt);
    body.av = Math.max(-SOLID_SPIN_MAX, Math.min(body.av, SOLID_SPIN_MAX));
    if (body.av !== 0) body.angle += body.av * dt;
    if (grounded && Math.abs(body.angle) < SOLID_SETTLE_ANGLE && Math.abs(body.av) < SOLID_SETTLE_SPIN) {
      body.angle = 0;
      body.av = 0;
    }
    if (body.angle > SOLID_TILT_LIMIT) {
      body.angle = SOLID_TILT_LIMIT;
      body.av = 0;
    } else if (body.angle < -SOLID_TILT_LIMIT) {
      body.angle = -SOLID_TILT_LIMIT;
      body.av = 0;
    }
    // 倾角变了，包围盒跟着变：底边 / 墙面必须按新的 hw / hh 重算，否则回正时会陷进地里
    this.updateExtents(body);
  }

  /**
   * 气体在顶部的水平随机游走。只在「已经贴在顶边」时生效——还在上升的气体走的是浮力抛物线，
   * 这时候改它的 vx 会变成一股莫名其妙的横风。
   * 换向只有两个触发点：计时器到点（0.7~1.8s）、撞到左右墙（由 lockOne 置位）。
   */
  private wander(dt: number): void {
    for (const body of this.bodies) {
      if (body.kind !== "gas") continue;
      if (!this.isAtTop(body)) continue;
      body.flipIn -= dt;
      if (body.flipIn <= 0) {
        body.wanderDir = body.wanderDir === 1 ? -1 : 1;
        body.flipIn = this.nextFlipDelay();
      }
      // 只改速度、不在这里推进位置：位移统一由 integrate() 那一句负责。
      // 这里再 body.x += vx × dt 一次就是双倍横移，气体看起来会以两倍速擦着顶边跑。
      body.vx = body.wanderDir * GAS_WANDER_SPEED;
    }
  }

  private nextFlipDelay(): number {
    return (GAS_FLIP_MIN_MS + this.random() * (GAS_FLIP_MAX_MS - GAS_FLIP_MIN_MS)) / 1000;
  }

  private isAtTop(body: ProductBody): boolean {
    return body.y <= body.hh + 0.5;
  }

  /** 没有给初坐标时：气体从顶上出来，沉淀落在底下（按倾斜后的包围盒算，不会先穿过整个容器再到位）。 */
  private restY(kind: ProductZoneKind, hh: number): number {
    return kind === "gas" ? hh : Math.max(hh, this.H - hh);
  }

  /** 沉淀的随机初始倾角（度）。走 this.random，所以同一个 seed 得到同一串角度。 */
  private nextTilt(): number {
    return (this.random() * 2 - 1) * SOLID_TILT_MAX;
  }

  /** 倾斜后的包围盒：hw / hh 只服务边界夹取，两两碰撞仍旧用未倾斜的 w / h（堆叠更紧）。 */
  private updateExtents(body: ProductBody): void {
    const rad = (body.angle * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    // cos / sin 存下来给 OBB 的 SAT 用（每帧两两碰撞都要算投影半径）
    body.cos = c;
    body.sin = s;
    const cos = Math.abs(c);
    const sin = Math.abs(s);
    body.hw = (body.w * cos + body.h * sin) / 2;
    body.hh = (body.h * cos + body.w * sin) / 2;
  }

  /**
   * 出生点与初速度。
   *   ① 沉淀且**没有 x**（spawn = true，或反应特效只给了速度 / 倾角）→ 顶边落下，
   *      带水平初速度和向下初速度：用户要的「抛物线坠入底部」。
   *      x 必须随机：固定 x 的话所有新沉淀都从同一个点落下，靠两两碰撞分不开，
   *      最后就是贴着左边的一根柱子（线上截图的那个 bug）。
   *   ② 其他情况（位置缓存 / 给了坐标的提示 / 气体）→ 用给的值，没给就落在静止位置。
   */
  private place(body: ProductBody, init: ProductBodyInit): void {
    const thrown = body.kind === "solid" && (init.spawn === true || init.x === undefined);
    if (thrown) {
      body.x = this.spawnX(body);
      body.y = init.y ?? body.hh;
      body.vx = init.vx ?? (this.random() * 2 - 1) * SOLID_THROW_VX;
      body.vy = init.vy ?? SOLID_THROW_VY_MIN + this.random() * (SOLID_THROW_VY_MAX - SOLID_THROW_VY_MIN);
      body.av = init.av ?? 0;
      return;
    }
    body.x = init.x ?? this.W / 2;
    body.y = init.y ?? this.restY(body.kind, body.hh);
    body.vx = init.vx ?? 0;
    body.vy = init.vy ?? 0;
    body.av = init.av ?? 0;
  }

  /**
   * 出生横坐标：随机，但**避开已被占用的横向位置**。
   * 纯随机会让同一次接管里一起出生的牌挤在同一段 x 上（窄容器里直接叠成一团：
   * 8 块 60px 的牌塞进 300px，头几帧能差出 40px 的穿透）；
   * 纯等距又会变成「每次都是同一个图案」，还会把新牌固定扔在某个位置。
   * 折中：抽 SPAWN_LANES 个候选，挑「与已有实体的横向重叠总量」最小的那个 ——
   * 既是随机的，又不会扎堆。已有实体的位置来自 this.bodies（正在摆的这一块还没进去）。
   */
  private spawnX(body: ProductBody): number {
    const min = body.hw;
    const span = Math.max(0, this.maxXFor(body.hw) - min);
    let best = min;
    let bestScore = Infinity;
    for (let lane = 0; lane < SPAWN_LANES; lane++) {
      const x = min + this.random() * span;
      let score = 0;
      for (const other of this.bodies) {
        const overlap = body.hw + other.hw - Math.abs(other.x - x);
        if (overlap > 0) score += overlap;
      }
      if (score < bestScore) {
        bestScore = score;
        best = x;
      }
    }
    return best;
  }

  /* ---- 内部：边界 ---- */

  private maxXFor(halfW: number): number {
    return Math.max(halfW, this.W - halfW);
  }

  private maxYFor(halfH: number): number {
    return Math.max(halfH, this.H - halfH);
  }

  /**
   * 一个实体的边界处理。
   *   水平：撞墙 → 位置锁死在墙上、速度反向并大幅衰减（0.25），小到阈值直接归零。
   *   气体：顶部 y = h/2 停止向上（vy = 0）；底部同理（被顶到最下面时不许再往下）。
   *   沉淀：底部 y = H - h/2 **直接停止垂直运动、不反弹**（用户要求「触底后转为水平滑动」）；
   *         落地那一下把水平速度转一点成旋转，滑进来的牌带一点倾倒感，随后被回正力矩抹平。
   * 最后一行 clamp 是「直接锁死」：容器比实体还小时也不会算出负数区间。
   */
  private lockOne(body: ProductBody): void {
    // 边界按**倾斜后的包围盒**夹：斜着的沉淀边角也不会戳出容器（容器是 overflow:hidden，
    // 戳出去就会被裁掉一个角，看着像「牌插进了墙里」）。
    const halfW = body.hw;
    const halfH = body.hh;
    const maxX = this.maxXFor(halfW);
    const maxY = this.maxYFor(halfH);

    if (body.x < halfW) {
      body.x = halfW;
      body.vx = Math.abs(body.vx) * WALL_BOUNCE;
      if (Math.abs(body.vx) < SOLID_STOP_SPEED) body.vx = 0;
      if (body.kind === "gas") body.wanderDir = 1;
    } else if (body.x > maxX) {
      body.x = maxX;
      body.vx = -Math.abs(body.vx) * WALL_BOUNCE;
      if (Math.abs(body.vx) < SOLID_STOP_SPEED) body.vx = 0;
      if (body.kind === "gas") body.wanderDir = -1;
    }

    if (body.kind === "gas") {
      if (body.y < halfH) {
        body.y = halfH;
        if (body.vy < 0) body.vy = 0;
      } else if (body.y > maxY) {
        body.y = maxY;
        if (body.vy > 0) body.vy = 0;
      }
    } else if (body.y > maxY) {
      // 触底：垂直运动就地结束（不反弹），接下来只剩水平滑动。
      body.y = maxY;
      // 只有「砸下来」的那一次才给旋转；静止时每帧那点重力增量（≈11px/s）不会反复加。
      if (body.vy > SOLID_IMPACT_SPEED && Math.abs(body.vx) > SOLID_STOP_SPEED) {
        body.av += body.vx * SOLID_SPIN_FROM_SPEED;
      }
      if (body.vy > 0) body.vy = 0;
    } else if (body.y < halfH) {
      body.y = halfH;
      if (body.vy < 0) body.vy = 0;
    }

    body.x = Math.max(halfW, Math.min(body.x, maxX));
    body.y = Math.max(halfH, Math.min(body.y, maxY));
  }

  private lockAll(): void {
    for (const body of this.bodies) this.lockOne(body);
  }

  /* ---- 内部：碰撞 ---- */

  private resolvePairs(): void {
    const n = this.bodies.length;
    if (n < 2) return;
    for (let pass = 0; pass < COLLISION_PASSES; pass++) {
      let touching = 0;
      for (let i = 0; i < n; i++) {
        const a = this.bodies[i];
        if (!a) continue;
        for (let j = i + 1; j < n; j++) {
          const b = this.bodies[j];
          if (!b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          // 粗筛：hw / hh 正好是倾斜矩形的 AABB 半径，两者都不重叠就必然没碰（省掉 SAT）
          if (Math.abs(dx) >= a.hw + b.hw || Math.abs(dy) >= a.hh + b.hh) continue;
          if (a.kind === "gas" || b.kind === "gas") {
            touching++;
            if (a.kind === "gas" && b.kind === "gas") {
              this.separateGases(a, b, a.hw + b.hw - Math.abs(dx));
            } else if (a.kind === "gas") {
              this.separateGasSolid(a, b);
            } else {
              this.separateGasSolid(b, a);
            }
            continue;
          }
          // 沉淀 × 沉淀：按**倾斜后的真矩形**求最小分离向量 —— 牌与牌之间不允许像素重叠
          const hit = this.sat(a, b);
          if (!hit) continue;
          touching++;
          this.separateSolids(a, b, hit);
        }
      }
      if (touching === 0) return;
    }
    // 几轮下来还压着 > JAM_DEPTH：竖直方向已经没解了（上面顶天花板、下面压地面，
    // 中间那层又没地方去）。真实的木块这时候会**横向滑开**，而不是互相插着 ——
    // 这里就沿 x 把它们按小步长推开（一帧 JAM_SLIDE，看起来是慢慢滑开，不是瞬移）。
    this.spreadJammed();
  }

  /**
   * 卡死的摞：把**这一帧结束时**还压着 > JAM_DEPTH 的沉淀对沿 x 推开一小步。
   * 判断用收尾后的真实穿透（不是分离过程中的中间值 —— 后面的对会把前面的推回原位）。
   * 只管沉淀对（气体走自己的规则），每帧最多挪 JAM_SLIDE，所以是「慢慢摊开」而不是跳一下；
   * 摊开到压不着了就不再触发 —— 稳定的摞（穿透已经归零）完全不受影响，不会自己漂。
   */
  private spreadJammed(): void {
    const n = this.bodies.length;
    let moved = false;
    for (let i = 0; i < n; i++) {
      const a = this.bodies[i];
      if (!a || a.kind === "gas") continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.bodies[j];
        if (!b || b.kind === "gas") continue;
        if (Math.abs(b.x - a.x) >= a.hw + b.hw || Math.abs(b.y - a.y) >= a.hh + b.hh) continue;
        const hit = this.sat(a, b);
        if (!hit || hit.depth <= JAM_DEPTH) continue;
        const gap = a.hw + b.hw - Math.abs(b.x - a.x);
        if (!(gap > 0)) continue;
        const dir = b.x >= a.x ? 1 : -1;
        const distance = Math.min(JAM_SLIDE, gap);
        const shareA = this.roomAlong(a, -dir, 0) <= PIN_PROBE ? 0 : this.roomAlong(b, dir, 0) <= PIN_PROBE ? 1 : a.mass / (a.mass + b.mass);
        let missing = distance;
        missing -= this.shove(b, dir, 0, distance * (1 - shareA));
        missing -= this.shove(a, -dir, 0, distance * shareA);
        if (missing > 0.01) {
          missing -= this.shove(b, dir, 0, missing);
          if (missing > 0.01) this.shove(a, -dir, 0, missing);
        }
        moved = true;
      }
    }
    if (moved) this.lockAll();
  }

  /**
   * 气体 × 气体：只沿 x 轴弹开，并交换水平方向。
   * 两者 y 都被顶边锁死，沿 y 推开没有意义（推完下一帧又被锁回来，只会抖）。
   * 交换的是 wanderDir 而不只是 vx：vx 每帧都会被 wander() 按 wanderDir 重写，
   * 只换 vx 的话两个气体会立刻用回原来方向、继续对着撞。
   * 位置这边和沉淀用同一套「推不动的部分补偿给另一方」：靠墙的那一个夹住以后，
   * 另一个要退完整份穿透量，不能只退一半 —— 否则两只气体贴着墙会一直重叠着一半。
   */
  private separateGases(a: ProductBody, b: ProductBody, overlapX: number): void {
    const dir = b.x >= a.x ? 1 : -1;
    const moveA = this.canMove(a, -dir, 0);
    const moveB = this.canMove(b, dir, 0);
    if (moveA || moveB) {
      const shareA = !moveA ? 0 : !moveB ? 1 : 0.5;
      const total = overlapX + SEPARATION_SLOP;
      let missing = total;
      missing -= this.shove(b, dir, 0, total * (1 - shareA));
      missing -= this.shove(a, -dir, 0, total * shareA);
      if (missing > 0.01) {
        missing -= this.shove(b, dir, 0, missing);
        if (missing > 0.01) this.shove(a, -dir, 0, missing);
      }
    }
    const direction = a.wanderDir;
    a.wanderDir = b.wanderDir;
    b.wanderDir = direction;
    const speed = a.vx;
    a.vx = b.vx;
    b.vx = speed;
    this.lockOne(a);
    this.lockOne(b);
  }

  /**
   * 气体 × 沉淀。
   *   ① 分离向量基本竖直、而且**头顶 / 脚下真的有地方** → 让气体竖着飘出去（最自然的那个动作）；
   *   ② 竖直方向进无可进（典型：气体贴着顶边、沉淀也堆到了顶边）→ **只改横向**。
   *      横向哪怕穿透更深也不许改成「把沉淀整块往下推」：那是一记几十像素的瞬移，
   *      会直接砸穿下面整摞牌（实测会把 73px 高的一块送到下一块牌中间，整摞全乱）。
   *      气体本来就在顶边横向游走，挤它一下完全看不出来；横向也夹住时让沉淀往反方向让。
   *   ③ 横向两边都没地方（气体被顶边 + 侧墙夹在角落，顶边又塞满）：这时沉淀是唯一能动的一方，
   *      才允许沿分离向量推它 —— 也就是说「把沉淀挪走」是最后手段，不是第一反应。
   *
   * 旧实现在这里是**无条件 teleport**：gas.y = solid.y ± (h_gas + h_solid)/2，
   * 算完再被 lockOne 夹回顶边 —— 沉淀堆到顶边时气体等于原地不动，
   * 两块牌像素级重叠、每帧重复一遍，屏幕上就是气体框和沉淀框叠在一起（用户报的「量子纠缠」）。
   */
  private separateGasSolid(gas: ProductBody, solid: ProductBody): void {
    const hit = this.sat(gas, solid);
    if (!hit) return;
    const need = hit.depth + SEPARATION_SLOP;
    // 沿 -n = 背离沉淀的方向推气体；落到容器外就不许这么推
    if (Math.abs(hit.ny) >= 0.5) {
      const tx = gas.x - hit.nx * need;
      const ty = gas.y - hit.ny * need;
      if (this.insideX(gas, tx) && this.insideY(gas, ty)) {
        gas.x = tx;
        gas.y = ty;
        // 往上飘出去的别带着向下速度，被挤到下边的别带着向上速度
        if (hit.ny > 0) gas.vy = Math.min(gas.vy, 0);
        else if (hit.ny < 0) gas.vy = Math.max(gas.vy, 0);
        this.lockOne(gas);
        return;
      }
    }
    // 横向分离：需要的距离 = 两个包围盒在 x 上还差多少
    const gap = gas.hw + solid.hw - Math.abs(solid.x - gas.x) + SEPARATION_SLOP;
    if (gap > 0) {
      const dir = gas.x >= solid.x ? 1 : -1;
      let missing = gap;
      missing -= this.shove(gas, dir, 0, gap);
      if (missing > 0.01) {
        // 气体被侧墙 / 别的牌夹住：让沉淀朝反方向让开
        missing -= this.shove(solid, -dir, 0, missing);
      }
      if (missing <= 0.01) {
        // 被挤开以后朝那个方向继续游走，别下一帧又自己走回来
        gas.wanderDir = dir;
        this.lockOne(gas);
        this.lockOne(solid);
        return;
      }
    }
    // ③ 竖向没空间、横向也被堵死（气体被顶边和侧墙夹在角落里）：这时沉淀是唯一能动的一方，
    //    交给两两求解器 —— 气体那一侧的余量已经是 0（roomAlong ≈ 0），整份位移会落到沉淀身上。
    this.separateSolids(gas, solid, hit);
  }

  /**
   * 沉淀 × 沉淀：沿 SAT 给的**最小分离向量（MTV）**把两块推开，再消掉法线方向的相对速度。
   *   · 位置按质量（面积）反比分配 —— 轻的让得多，重的少挪；
   *   · 某一侧沿自己的推开方向**已经没有余量**（贴着地面 / 顶到天花板 / 靠着墙）时它不让位，
   *     整份位移归另一方：否则「一半推力压进地里 / 顶进天花板 → 下一帧被夹回来」，
   *     两块牌会永远压在一起 —— 旧实现的穿模就是这么来的；
   *   · 被墙卡住时同理：没走完的那部分补偿给另一方（见 shove 的返回值）；
   *   · **这条轴根本推得开吗？** 容器比牌还窄时 x 轴永远推不出那么多（两个中心的最大距离
   *     只有 W - w），屏幕窄到只容得下一列的时候，只认 MTV 就会永远重叠。
   *     所以先量一下这条轴上两边各还有多少余量，不够就换另一条轴（见 perpendicular）；
   *   · 速度按**完全非弹性**冲量抵消（法线方向 vn → 0，不反弹），所以贴着也不会抖。
   * 沉淀对走这里；气体只在「竖向和横向都没地方」的最后手段里借道（见 separateGasSolid ③）。
   */
  private separateSolids(a: ProductBody, b: ProductBody, hit: SatHit): void {
    let nx = hit.nx;
    let ny = hit.ny;
    let need = hit.depth + SEPARATION_SLOP;
    if (!this.fitsAlong(a, b, nx, ny, need)) {
      // 这条轴推不开：换另一条轴（横向推不开就纵向推，反之亦然）
      const alt = this.perpendicular(a, b, nx, ny);
      if (this.fitsAlong(a, b, alt.nx, alt.ny, alt.need)) {
        nx = alt.nx;
        ny = alt.ny;
        need = alt.need;
      }
    }
    // a 沿 -n 推、b 沿 +n 推。谁那一侧没有余量，谁就是「钉住的」那一方
    const roomA = this.roomAlong(a, -nx, -ny);
    const roomB = this.roomAlong(b, nx, ny);
    const shareA = roomA <= PIN_PROBE ? 0 : roomB <= PIN_PROBE ? 1 : b.mass / (a.mass + b.mass);
    const shareB = 1 - shareA;

    const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (vn < 0) {
      const impulse = -vn;
      a.vx -= impulse * nx * shareA;
      a.vy -= impulse * ny * shareA;
      b.vx += impulse * nx * shareB;
      b.vy += impulse * ny * shareB;
      // 正面撞上的那一下顺带给一点旋转（侧面接触才算，上下叠着不算）
      if (Math.abs(ny) < 0.5) {
        const kick = impulse * SOLID_SPIN_FROM_SPEED * 0.5;
        a.av -= kick * shareA;
        b.av += kick * shareB;
      }
    }

    let missing = need;
    missing -= this.shove(b, nx, ny, need * shareB);
    missing -= this.shove(a, -nx, -ny, need * shareA);
    if (missing > 0.01) {
      // 一方被墙 / 地面卡住：把剩下的量全给另一方。两边都卡死时这一点残余下一轮继续推。
      missing -= this.shove(b, nx, ny, missing);
      if (missing > 0.01) this.shove(a, -nx, -ny, missing);
    }
    this.lockOne(a);
    this.lockOne(b);
  }

  /**
   * 和 MTV 垂直的那条轴（都取轴对齐方向，法线仍然从 a 指向 b）。
   * MTV 是横向的就改纵向、是纵向的就改横向，需要的距离按那条轴上的包围盒重叠量算
   * （倾斜后的 hw / hh 是包围盒半径，按它分开一定不会留下重叠）。
   */
  private perpendicular(a: ProductBody, b: ProductBody, nx: number, ny: number): { nx: number; ny: number; need: number } {
    if (Math.abs(nx) >= Math.abs(ny)) {
      const dir = b.y >= a.y ? 1 : -1;
      return { nx: 0, ny: dir, need: a.hh + b.hh - Math.abs(b.y - a.y) + SEPARATION_SLOP };
    }
    const dir = b.x >= a.x ? 1 : -1;
    return { nx: dir, ny: 0, need: a.hw + b.hw - Math.abs(b.x - a.x) + SEPARATION_SLOP };
  }

  /** 沿这条法线把两块分开，所需要的距离两边加起来够不够（不够就得换轴）。 */
  private fitsAlong(a: ProductBody, b: ProductBody, nx: number, ny: number, need: number): boolean {
    return this.roomAlong(a, -nx, -ny) + this.roomAlong(b, nx, ny) >= need - 0.01;
  }

  /**
   * OBB × OBB 的分离轴测试（SAT）。
   * 两个矩形的候选分离轴 = 各自的边法线（u、v 两个方向，共 4 条）：
   * 只要在某一轴上投影不重叠 → 真的分开了（可以提前返回）；否则取**重叠最小**的那条轴当 MTV。
   * 返回的法线从 a 指向 b，depth 是沿这条轴的穿透深度。
   */
  private sat(a: ProductBody, b: ProductBody): SatHit | undefined {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const axes = [
      [a.cos, a.sin],
      [-a.sin, a.cos],
      [b.cos, b.sin],
      [-b.sin, b.cos],
    ];
    let best: SatHit | undefined;
    for (const axis of axes) {
      const ax = axis[0] ?? 0;
      const ay = axis[1] ?? 1;
      const radius = this.projection(a, ax, ay) + this.projection(b, ax, ay);
      const distance = dx * ax + dy * ay;
      const depth = radius - Math.abs(distance);
      if (depth <= 0) return undefined;
      if (!best || depth < best.depth) {
        const sign = distance >= 0 ? 1 : -1;
        best = { nx: ax * sign, ny: ay * sign, depth };
      }
    }
    return best;
  }

  /** 矩形在单位轴 (ax, ay) 上的投影半径：w/2·|u·axis| + h/2·|v·axis|。 */
  private projection(body: ProductBody, ax: number, ay: number): number {
    return (body.w / 2) * Math.abs(body.cos * ax + body.sin * ay) + (body.h / 2) * Math.abs(-body.sin * ax + body.cos * ay);
  }

  /** 沿单位方向 (nx, ny) 推 distance，返回**实际推开**的距离（被墙 / 地面截断时更小）。 */
  private shove(body: ProductBody, nx: number, ny: number, distance: number): number {
    if (!(distance > 0)) return 0;
    const fromX = body.x;
    const fromY = body.y;
    body.x = this.clampX(body, fromX + nx * distance);
    body.y = this.clampY(body, fromY + ny * distance);
    return (body.x - fromX) * nx + (body.y - fromY) * ny;
  }

  private clampX(body: ProductBody, x: number): number {
    const half = body.hw;
    return Math.max(half, Math.min(x, this.maxXFor(half)));
  }

  private clampY(body: ProductBody, y: number): number {
    const half = body.hh;
    return Math.max(half, Math.min(y, this.maxYFor(half)));
  }

  /** 这个 x 还在容器里吗（按倾斜后的包围盒）。 */
  private insideX(body: ProductBody, x: number): boolean {
    return x >= body.hw - BOUND_EPSILON && x <= this.maxXFor(body.hw) + BOUND_EPSILON;
  }

  /** 这个 y 还在容器里吗（按倾斜后的包围盒）。 */
  private insideY(body: ProductBody, y: number): boolean {
    return y >= body.hh - BOUND_EPSILON && y <= this.maxYFor(body.hh) + BOUND_EPSILON;
  }

  /**
   * 沿单位方向 (nx, ny) 还能走多远（px）—— 边界之前剩下的距离。
   * 这是「这条轴推不推得动」的唯一判据：容器比牌还窄时，x 方向两边加起来也不够一个身位，
   * 只有换轴才有解（见 separateSolids 的 perpendicular 分支）。
   */
  private roomAlong(body: ProductBody, nx: number, ny: number): number {
    let room = Infinity;
    if (nx > 1e-6) room = Math.min(room, (this.maxXFor(body.hw) - body.x) / nx);
    else if (nx < -1e-6) room = Math.min(room, (body.x - body.hw) / -nx);
    if (ny > 1e-6) room = Math.min(room, (this.maxYFor(body.hh) - body.y) / ny);
    else if (ny < -1e-6) room = Math.min(room, (body.y - body.hh) / -ny);
    return Number.isFinite(room) ? Math.max(0, room) : 0;
  }

  /**
   * 沿 (nx, ny) 方向上还有没有余量可走：贴着地面 / 顶到天花板 / 靠着侧墙就是没有。
   * 门槛走 PIN_PROBE（2px）而不是 0：夹取之后的浮点误差和「只差半像素」都算「没有空间」，
   * 这样分离时才会把整份位移交给另一方，而不是各走一半、然后被 clamp 原样弹回来。
   */
  private canMove(body: ProductBody, nx: number, ny: number): boolean {
    return this.roomAlong(body, nx, ny) > PIN_PROBE;
  }

  /** 是不是踩在底边上（容差 0.5px：夹取之后的浮点误差）。 */
  private isOnFloor(body: ProductBody): boolean {
    return body.y >= this.maxYFor(body.hh) - BOUND_EPSILON;
  }

  /**
   * 有没有东西托住它：贴着底边，或者下面压着另一个非气体实体（在它下面、水平方向有重叠、贴得上）。
   * 纯几何判定、不存状态 —— 碰撞降频的帧也不会读到过期标记。
   */
  private isSupported(body: ProductBody): boolean {
    if (this.isOnFloor(body)) return true;
    for (const other of this.bodies) {
      if (other === body || other.kind === "gas") continue;
      if (other.y <= body.y) continue; // 必须在我下面
      if (other.y - other.hh > body.y + body.hh + 1) continue; // 离得远，没托住
      if (Math.abs(other.x - body.x) >= body.hw + other.hw) continue; // 水平方向没重叠
      return true;
    }
    return false;
  }
}

/** 确定性伪随机（mulberry32）：同一个 seed 一定得到同一串数，单测才能断言「随机游走」的结果。 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ─────────────── DOM 适配层：把上面的纯数学接到 .products-zone 上 ─────────────── */

type RunningMotion = {
  container: HTMLElement;
  items: HTMLElement[];
  physics: ProductsPhysics;
  /** 只取消 rAF，不动行内样式。 */
  stop: () => void;
};

let running: RunningMotion | undefined;
/** 最后一次交给 attachProductsMotion 的容器：resize 后靠它自己重新裁决。 */
let lastContainer: HTMLElement | undefined;
/** 最后一次裁决结果（调试 / 单测用）。 */
let lastPlan: ProductsPlan | undefined;
/** 跨重渲染的续跑缓存：位置按「实体指纹」认领，倒计时重渲染不会让生成物重新摆一遍。
 *  angle 也一起缓存：倾斜是「生成时抽一次定终身」，重渲染不能重新转一遍（否则整堆牌每帧都在扭）。 */
let positionCache = new Map<string, { x: number; y: number; vx: number; vy: number; angle: number; av: number }>();
let resizeTimer: number | undefined;
let resizeListenerBound = false;
/** 接管时如果容器高度塌了（子元素全 absolute 导致内容高度 0），用这个兜住的 min-height。 */
let pinnedMinHeight = 0;
/**
 * 反应特效预置的「出生信息」队列（一次 attach 消费一次，见 seedProductSpawns）。
 * 新产物在 render() 之前就把「从哪儿落、带什么速度、斜多少度」交过来，
 * 这样真实牌的第一帧和特效克隆体的飞行轨迹是同一条抛物线。
 */
let pendingSpawns: ProductSpawnHint[] = [];

/** 生成物区里「即将新出现」的一个实体该怎么入场。 */
export type ProductSpawnHint = {
  kind: ProductZoneKind;
  /**
   * 出生点（容器局部坐标，x / y 是中心点）。**建议不传**：
   * 传了就会被原样采用 —— 调用方要是不知道生成物区里的合理位置（例如拿另一个区域的坐标投影过来），
   * 一颗颗产物就会全落在同一个点。不传时沉淀的出生点由物理抽（顶边随机横坐标），气体走顶边等距铺开。
   */
  x?: number;
  y?: number;
  /** 初速度（px/s，向下为正）。不给就按种类随机。 */
  vx?: number;
  vy?: number;
  /** 初始倾角（度）；不给就按种类默认（沉淀随机 ±20°、气体 0）。 */
  angle?: number;
};

/**
 * 给即将渲染出来的产物预置出生点 / 初速度 / 倾角。**必须在 render() 之前调用**：
 * 下一次 attachProductsMotion 建实体时会按种类认领，认领不到的新实体退回「随机抛落」。
 * 用完即弃：attach 结束时队列会清空，不会漏到下一批产物身上。
 */
export function seedProductSpawns(hints: readonly ProductSpawnHint[]): void {
  pendingSpawns = hints.map((hint) => ({ ...hint }));
}

/** 取一条同种类的出生提示（找到就移出队列）。 */
function takeSpawnHint(kind: ProductZoneKind): ProductSpawnHint | undefined {
  const index = pendingSpawns.findIndex((hint) => hint.kind === kind);
  if (index < 0) return undefined;
  return pendingSpawns.splice(index, 1)[0];
}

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

function logProducts(message: string, plan?: ProductsPlan): void {
  if (!debugEnabled()) return;
  console.info(`[生成物物理] ${message}`, plan ?? {});
}

/** 生成物区里的实体：容器的直接子元素（.product 组 / .product-single 单张 / 裸 .card 兜底）。 */
export function productItems(container: HTMLElement): HTMLElement[] {
  return Array.from(container.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child.matches(".product, .product-single, .card"),
  );
}

/** 实体种类：app.ts 在 .product / .product-single 上写了 data-product-kind，认不出来的一律当沉淀。 */
function itemKind(item: HTMLElement): ProductZoneKind {
  return item.dataset.productKind === "gas" ? "gas" : "solid";
}

/** 量每个实体的**实际**尺寸。
 *  用 offsetWidth / offsetHeight 而不是 rect：**rect 含 transform**，沉淀是带 rotate 画的，
 *  倾斜 20° 时 rect 会量出「旋转后的包围盒」（60×84 的牌变成 85×99）。拿它当实体尺寸有两个后果：
 *  ① 每帧的 sizesChanged 都会判成「尺寸变了」→ syncSizes 把 hw/hh 再算大一圈 → 逐帧自我放大；
 *  ② 位置和边界全部按放大后的尺寸算，牌会明显偏离底边。
 *  offsetWidth / offsetHeight 是布局尺寸（含 border / padding，不含 transform），正是物理要的那个。
 *  量到 0（display:none / 还没上屏）时才退回 rect。 */
function measureItems(items: readonly HTMLElement[]): { sizes: { w: number; h: number }[] } {
  return {
    sizes: items.map((item) => {
      const rect = item.getBoundingClientRect();
      return { w: item.offsetWidth || rect.width, h: item.offsetHeight || rect.height };
    }),
  };
}

/**
 * 实体指纹：种类 + 组标题 / 牌面公式 + 同指纹里的第几个。跨重渲染认领位置靠它，
 * 反应特效（reaction-fx.ts）也靠它分辨「这次新出现的产物是哪几个」。
 * 导出的原因就在这：两处必须用**同一套**指纹，否则特效飞过去的那张牌和物理认领的那张对不上。
 */
export function productKeys(items: readonly HTMLElement[]): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const label = item.querySelector("strong")?.textContent?.trim() ?? item.querySelector(".formula")?.innerHTML?.trim() ?? "";
    const base = `${itemKind(item)}|${label.replace(/\s+/g, "")}`;
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    return `${base}#${index}`;
  });
}

function sizesChanged(bodies: readonly ProductBody[], sizes: readonly { w: number; h: number }[]): boolean {
  if (bodies.length !== sizes.length) return true;
  return bodies.some((body, index) => {
    const size = sizes[index];
    if (!size) return true;
    return Math.abs(body.w - size.w) > SIZE_EPSILON || Math.abs(body.h - size.h) > SIZE_EPSILON;
  });
}

/** 对当前容器做一次裁决（不产生副作用）。挂载前和每一帧都调它。 */
function evaluatePlan(container: HTMLElement, sizes: readonly { w: number; h: number }[]): ProductsPlan {
  return planProductsMotion({
    containerWidth: container.clientWidth,
    containerHeight: container.clientHeight,
    items: sizes,
  });
}

/* ---- 行内样式：接管时怎么改，停表时怎么还原 ---- */

function applyMotionStyles(container: HTMLElement, items: readonly HTMLElement[]): void {
  const beforeHeight = container.clientHeight;
  container.style.position = "relative";
  container.style.display = "block";
  container.style.overflow = "hidden";
  container.scrollLeft = 0;
  container.scrollTop = 0;
  for (const item of items) {
    item.style.position = "absolute";
    item.style.left = "0";
    item.style.top = "0";
    item.style.margin = "0";
  }
  // 子元素全变成 absolute 以后就不再撑开容器。正常情况这里的高度来自 .zone 的 1fr 行，
  // 不会变；但窄屏下 .shell 是 height:auto 时这一行会退化成「按内容算」→ 直接塌成 0。
  // 判据只认「塌了」这件事：接管后比接管前矮了 4px 以上才兜底，正常布局一个像素都不动。
  if (beforeHeight > 0 && container.clientHeight < beforeHeight - 4) {
    pinnedMinHeight = beforeHeight;
    container.style.minHeight = `${beforeHeight}px`;
  }
}

/** 还原成普通的 .card-grid 排列（flex 换行 + 滚动），并清掉所有 transform。 */
function restoreMotionStyles(container: HTMLElement, items: readonly HTMLElement[]): void {
  container.style.position = "";
  container.style.display = "";
  container.style.overflow = "";
  if (pinnedMinHeight > 0) {
    container.style.minHeight = "";
    pinnedMinHeight = 0;
  }
  container.scrollLeft = 0;
  container.scrollTop = 0;
  for (const item of items) {
    item.style.position = "";
    item.style.left = "";
    item.style.top = "";
    item.style.margin = "";
    item.style.transform = "";
    delete item.dataset.productAngle;
  }
}

/* ---- 生命周期 ---- */

function stopMotion(restoreStyles: boolean): void {
  const current = running;
  if (!current) return;
  running = undefined;
  current.stop();
  if (restoreStyles) restoreMotionStyles(current.container, current.items);
  const next = new Map<string, { x: number; y: number; vx: number; vy: number; angle: number; av: number }>();
  for (const body of current.physics.bodies) {
    next.set(body.id, { x: body.x, y: body.y, vx: body.vx, vy: body.vy, angle: body.angle, av: body.av });
  }
  positionCache = next;
}

/**
 * 降级保底：立刻停掉 rAF、清掉 absolute / translate，回到 .card-grid 的普通换行排列。
 * 挂载前的裁决不通过、以及运行中面积超过 70%，走的都是这一个函数。
 */
function degrade(plan: ProductsPlan | undefined, message: string): void {
  stopMotion(true);
  positionCache = new Map();
  lastPlan = plan;
  logProducts(message, plan);
}

export function isProductsMotionActive(): boolean {
  return running !== undefined;
}

/** 最近一次裁决结果（调试 / 单测用）。 */
export function lastProductsMotionPlan(): ProductsPlan | undefined {
  return lastPlan;
}

/** 停掉当前的运动循环并还原实体的行内样式。 */
export function detachProductsMotion(): void {
  stopMotion(true);
}

/** 清空跨渲染的状态缓存（换局 / 单测用）。 */
export function resetProductsMotion(): void {
  detachProductsMotion();
  positionCache = new Map();
  pendingSpawns = [];
  lastPlan = undefined;
}

/**
 * 初始摆放（确定性，没有随机数）：只负责**气体**——全部摆在顶边，x 在可用宽度里等距铺开
 * （n 个气体 → 第 k 个在 (k+1)/(n+1) 处），刚接管那一帧就已经浮在顶上，不会看见它们从中间飞出去。
 * 沉淀不在这里摆：按用户要求，新生成的沉淀要带着随机初速度「抛物线坠入底部」，
 * 出生点由 ProductsPhysics.place() 的 spawn 分支给，所以这里对它返回 undefined（= 交给物理）。
 */
function seedGasPositions(
  width: number,
  bodies: readonly { kind: ProductZoneKind; w: number; h: number }[],
): ({ x: number; y: number } | undefined)[] {
  const gases: number[] = [];
  bodies.forEach((body, index) => {
    if (body.kind === "gas") gases.push(index);
  });
  const positions: ({ x: number; y: number } | undefined)[] = bodies.map(() => undefined);
  gases.forEach((index, order) => {
    const body = bodies[index];
    if (!body) return;
    const halfW = body.w / 2;
    const maxX = Math.max(halfW, width - halfW);
    const slot = (order + 1) / (gases.length + 1);
    positions[index] = { x: halfW + (maxX - halfW) * slot, y: body.h / 2 };
  });
  return positions;
}

/**
 * 真正接管：量尺寸 → 裁决 → 认领位置（缓存 / 出生提示 / 新产物抛落）→ 每帧积分 / 碰撞 / 落笔。
 * 调用前容器必须已经通过裁决。
 */
function startMotion(container: HTMLElement): void {
  let items = productItems(container);
  let measured = measureItems(items);
  let plan = evaluatePlan(container, measured.sizes);
  lastPlan = plan;
  if (!plan.ok) {
    degrade(plan, "裁决不通过，保持普通排列");
    return;
  }

  applyMotionStyles(container, items);
  // 换成 absolute 之后再量一次：flex 会把 .product 压窄，脱离文档流才恢复成 CSS 给的宽度。
  items = productItems(container);
  measured = measureItems(items);
  plan = evaluatePlan(container, measured.sizes);
  lastPlan = plan;
  if (!plan.ok) {
    restoreMotionStyles(container, items);
    degrade(plan, "接管后放不下，退回普通排列");
    return;
  }

  const kinds = items.map(itemKind);
  const keys = productKeys(items);
  const seeded = seedGasPositions(
    plan.containerWidth,
    items.map((_, index) => {
      const size = measured.sizes[index] ?? { w: 1, h: 1 };
      return { w: size.w, h: size.h, kind: kinds[index] ?? "solid" };
    }),
  );
  const bodies: ProductBodyInit[] = items.map((_, index) => {
    const size = measured.sizes[index] ?? { w: 1, h: 1 };
    const id = keys[index] ?? `product#${index}`;
    const kind = kinds[index] ?? "solid";
    // ① 见过这个指纹（重渲染 / 尺寸变化）→ 接着上次的位置和倾角跑，绝不重新摆一遍。
    const cached = positionCache.get(id);
    if (cached) {
      return { id, kind, w: size.w, h: size.h, x: cached.x, y: cached.y, vx: cached.vx, vy: cached.vy, angle: cached.angle, av: cached.av };
    }
    // ② 反应特效在 render() 之前递过来的出生参数：速度 / 倾角照用，坐标没给就由 place() 抽。
    const hint = takeSpawnHint(kind);
    if (hint) {
      return { id, kind, w: size.w, h: size.h, x: hint.x, y: hint.y, vx: hint.vx, vy: hint.vy, angle: hint.angle };
    }
    // ③ 第一次见到、也没有提示 = 这次新生成的产物：
    //    气体照旧从顶边等距浮起（seeded），沉淀交给物理随机抛落（spawn → 抛物线坠到底部）。
    if (kind === "gas") {
      const start = seeded[index] ?? { x: plan.containerWidth / 2, y: plan.containerHeight / 2 };
      return { id, kind, w: size.w, h: size.h, x: start.x, y: start.y };
    }
    return { id, kind, w: size.w, h: size.h, spawn: true };
  });

  const physics = new ProductsPhysics({ width: plan.containerWidth, height: plan.containerHeight, bodies });
  const motions = items.map((element, index) => ({ element, body: physics.bodies[index] }));

  /** 中心坐标 + 倾角 → CSS：translate3d(x - w/2, y - h/2, 0) rotate(a deg)。只改 transform，不触发重排。
   *  顺带把倾角写到 data-product-angle 上：反应特效（reaction-fx.ts）要让克隆体和真实牌一样斜，
   *  落地那一帧才不会「跳一下角度」。 */
  const paint = (): void => {
    for (const motion of motions) {
      const body = motion.body;
      if (!body) continue;
      const angleText = body.angle.toFixed(2);
      const next = `translate3d(${(body.x - body.w / 2).toFixed(2)}px, ${(body.y - body.h / 2).toFixed(2)}px, 0) rotate(${angleText}deg)`;
      if (motion.element.style.transform !== next) motion.element.style.transform = next;
      if (motion.element.dataset.productAngle !== angleText) motion.element.dataset.productAngle = angleText;
    }
  };
  paint();

  let raf = 0;
  let last = 0;
  let frame = 0;

  const tick = (timestamp: number): void => {
    if (last && timestamp - last < 30 && Math.min(innerWidth,innerHeight) < 768) {
      raf = requestAnimationFrame(tick);
      return;
    }
    raf = 0;
    if (!container.isConnected) {
      stopMotion(true);
      return;
    }
    // 每帧重新量：容器宽高 + 每个实体的实际宽高（用户要求，一个数字都不写死）
    const live = measureItems(items);
    const livePlan = evaluatePlan(container, live.sizes);
    lastPlan = livePlan;
    if (!livePlan.ok) {
      // 面积超过 70% / 容器被挤得放不下：这一帧立刻停表并退回普通排列
      degrade(livePlan, "运行中面积超过 70%，停止物理并退回普通排列");
      return;
    }
    if (sizesChanged(physics.bodies, live.sizes)) physics.syncSizes(live.sizes);
    if (livePlan.containerWidth !== physics.width || livePlan.containerHeight !== physics.height) {
      physics.setBounds(livePlan.containerWidth, livePlan.containerHeight);
    }
    const dt = last === 0 ? 1000 / 60 : timestamp - last;
    last = timestamp;
    frame++;
    // 实体 > 10：碰撞每两帧算一次（积分每帧都算，运动不降频）
    const collide = physics.collisionStride === 1 || frame % physics.collisionStride === 0;
    physics.step(dt, { collide });
    paint();
    raf = window.requestAnimationFrame(tick);
  };
  const stop = (): void => {
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
  };

  running = { container, items, physics, stop };
  logProducts("接管生成物区", plan);
  raf = window.requestAnimationFrame(tick);
}

/** 窗口 / 容器尺寸变了：重新裁决并重启（位置走 positionCache，不会重新摆一遍）。 */
function relayout(): void {
  const container = running?.container ?? lastContainer;
  if (!container || !container.isConnected) return;
  attachProductsMotion(container);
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
 * 把生成物区容器变成「气体上浮 / 沉淀下沉 + 分区碰撞」的运动场。
 * 幂等：每次 render() 之后都会调一次，先停掉上一轮、再按当前 DOM 重新裁决。
 * 70% 面积降级判断就在这里的裁决里，运行中则每帧再判一次（见 tick）。
 */
export function attachProductsMotion(container: HTMLElement | null | undefined): void {
  if (!container) {
    detachProductsMotion();
    lastContainer = undefined;
    return;
  }
  lastContainer = container;
  bindResizeListener();
  stopMotion(true);
  if (prefersReducedMotion()) {
    lastPlan = undefined;
    pendingSpawns = [];
    logProducts("跳过：系统要求减少动态效果");
    return;
  }
  startMotion(container);
  // 出生提示只在「紧接着的那一次接管」有效：没被认领的（例如这次没多出产物）一律作废，
  // 否则它们会挂到下一次新产物身上，把牌从莫名其妙的位置扔出来。
  pendingSpawns = [];
}
