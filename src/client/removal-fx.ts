import { cardIdOf, renderCard } from "./cards.js";
import { festivalBlast } from './festival-fx.js';
import type { ClientGame, DealTargetPoint, RemovalOrigin } from "./types.js";

type RemovalCard = RemovalOrigin["card"];
export const DRAW_FLIGHT_MS = 1500;
const SWEEP_MS = 1180;
const GRAY_WIPE_MS = 380;
const FLASH_AT = GRAY_WIPE_MS + 300;
const FLASH_MS = 300;
const FADE_MS = FLASH_AT + FLASH_MS + 70;

let pending: RemovalOrigin | undefined;
const exitLayers = new Set<{ element: HTMLElement; selector: string; revision: number; entering: number[] }>();
let pile: HTMLElement | undefined;
let burst: HTMLElement | undefined;
let shake: Animation | undefined;
let burstUntil = 0;
let promptAfter = 0;

export function resetRemovalFx(): void {
  for (const layer of exitLayers) layer.element.remove();
  exitLayers.clear();
  pile?.remove();
  pile = undefined;
  burst?.remove();
  burst = undefined;
  shake?.cancel();
  shake = undefined;
  burstUntil = 0;
  pending = undefined;
  promptAfter = 0;
}

export function drawReadyAt(): number {
  return burstUntil;
}

export function removalReadyAt(): number {
  return Math.max(promptAfter, burstUntil);
}

export function flightDelay(index: number): number {
  return Math.min(Math.max(0, index) * 85, 360);
}

function overlay(name: string): HTMLElement {
  const layer = document.createElement("div");
  layer.className = name;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  return layer;
}

function blastTable(method: "AddSodium" | "WangZha", counter: boolean): void {
  const board = document.querySelector(".board")?.getBoundingClientRect();
  if (!board) return;
  const layer = burst = overlay("sodium-burst");
  const x = innerWidth / 2;
  const y = innerHeight / 2;
  const distance = Math.hypot(innerWidth, innerHeight);
  const radius = Math.max(board.width, board.height) * .82;
  const sources = method === "WangZha" ? ["Acid", "Alkali"] : counter ? ["AddSodium"] : [];
  const impact = sources.length ? 420 : 0;
  // 抵挡时在加牌堆上引爆；即使场上已空，也能看到实际打出的牌。
  sources.forEach((id, i) => {
    const source = document.createElement("div");
    source.className = "blast-source";
    source.style.left = `${x}px`;
    source.style.top = `${y}px`;
    source.innerHTML = renderCard(id);
    layer.append(source);
    const side = sources.length === 1 ? 0 : i === 0 ? -1 : 1;
    source.animate([
      { transform: `translate(${side * 38}vw,${side ? -8 : -30}vh) rotate(${side * 35}deg) scale(.65)`, opacity: 0 },
      { transform: `translateX(${side * 62}px) rotate(${side * 10}deg) scale(1.1)`, opacity: 1, offset: .38 },
      { transform: `translateX(${side * 54}px) rotate(${side * 6}deg)`, opacity: 1, offset: .6 },
      { transform: "scale(1.1)", opacity: 1, offset: .75 },
      { transform: "scale(1.65)", opacity: 0 },
    ], { duration: 560, fill: "both" });
  });
  const festive = festivalBlast(x, y, true, impact);
  for (const delay of festive ? [] : [impact, impact + 125]) {
    const wave = document.createElement("div");
    wave.className = "sodium-wave";
    wave.style.left = `${x}px`;
    wave.style.top = `${y}px`;
    layer.append(wave);
    wave.animate([
      { scale: .12, opacity: 0 }, { scale: .85, opacity: 1, offset: .1 },
      { scale: radius / 100, opacity: .9, offset: .55 }, { scale: radius / 55, opacity: 0 },
    ], { duration: 680, delay, easing: "ease-out", fill: "both" });
  }
  // #app 在出牌后的整页重绘中仍然保留，飞散的牌则继续沿各自的轨迹运动。
  shake = document.querySelector("#app")?.animate([
    "0 0", "-9px 5px", "8px -6px", "-7px -3px", "5px 4px", "-4px 2px", "3px -2px", "-1px 1px", "0 0",
  ].map(translate => ({ translate })), { duration: 390, delay: impact });
  document.querySelectorAll<HTMLElement>(".solution-zone > .card, .products-zone .card").forEach((card, i) => {
    const rect = card.getBoundingClientRect();
    const copies = card.closest<HTMLElement>("[data-stack-ids]")?.dataset.stackIds?.split(" ").length ?? 1;
    for (let n = 0; n < copies; n++) {
      const clone = card.cloneNode(true) as HTMLElement;
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      Object.assign(clone.style, { position: "absolute", transform: "none", left: `${cx - card.offsetWidth / 2}px`, top: `${cy - card.offsetHeight / 2}px` });
      clone.style.setProperty("--card-width", `${card.offsetWidth}px`);
      clone.style.setProperty("--card-height", `${card.offsetHeight}px`);
      layer.append(clone);
      const angle = Math.atan2(cy - y, cx - x) + Math.sin(i * 7 + n * 3.7) * .65;
      const dx = Math.cos(angle) * distance, dy = Math.sin(angle) * distance;
      const spin = (i + n) % 2 ? 420 : -420;
      clone.animate([
        { transform: "scale(1)" },
        { transform: `translate(${dx * .07}px,${dy * .07 - 36}px) rotate(${spin * .14}deg) scale(1.2)`, offset: .23 },
        { transform: `translate(${dx}px,${dy}px) rotate(${spin}deg) scale(.6)` },
      ], { duration: 780, delay: impact + (i * 17 + n * 21) % 80, easing: "ease-in", fill: "both" });
    }
  });
  burstUntil = Date.now() + impact + 860;
  window.setTimeout(() => layer.remove(), impact + 870);
}

function pileCount(layer: HTMLElement, delta: number): void {
  if (!layer.isConnected) return;
  const badge = layer.querySelector<HTMLElement>(".draw-pile-count")!;
  const count = Number(badge.textContent) + delta;
  if (count <= 0) return layer.remove();
  badge.textContent = String(count);
  badge.animate([{ scale: 1.24 }, { scale: 1 }], { duration: 140 });
}

function gather(origin: RemovalOrigin, total: number): void {
  if (!total) return;
  const layer = pile = overlay("draw-pile-fx");
  layer.innerHTML = '<span class="draw-pile-count"></span>';
  const start = origin.readyAt;
  const stagger = Math.min(105, 360 / Math.max(1, total - 1));
  for (let i = 0; i < total; i++) {
    const point = origin.positions[i % origin.positions.length];
    const card = document.createElement("div");
    card.className = "pile-card";
    layer.append(card);
    const delay = start - Date.now() + i * stagger;
    const x = point.x - innerWidth / 2, y = point.y - innerHeight / 2;
    card.animate([
      { transform: `translate(${x}px,${y}px) scale(.25)`, opacity: 0 },
      { transform: `translate(${x * .75}px,${y * .75 - 25}px) scale(.8)`, opacity: 1, offset: .3 },
      { transform: `rotate(${[0, -6, 5, -3][i % 4]}deg)`, opacity: 1 },
    ], { duration: 400, delay, easing: "ease-in-out", fill: "both" });
    window.setTimeout(() => pileCount(layer, 1), delay + 400);
  }
  origin.readyAt = start + 400 + stagger * (total - 1);
  promptAfter = origin.readyAt + 340;
}

function release(origin: RemovalOrigin, amount: number): void {
  const layer = pile;
  if (!layer) return;
  const start = Math.max(0, origin.readyAt - Date.now());
  for (let i = 0; i < amount; i++) {
    window.setTimeout(() => {
      layer.querySelector(".pile-card:last-child")?.remove();
      pileCount(layer, -1);
    }, start + DRAW_FLIGHT_MS * .49 + flightDelay(i));
  }
}

function waterfall(layer: HTMLElement, box: DOMRect, reagent: string): void {
  const columns = Math.max(3, Math.min(10, Math.round(box.width / 70)));
  const width = Math.min(70, box.width / columns * .9);
  const template = document.createElement("template");
  template.innerHTML = renderCard(reagent, false, "sweep-card");
  for (let i = 0; i < columns * 3; i++) {
    const card = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const column = i % columns;
    const row = Math.floor(i / columns);
    card.style.setProperty("--card-width", `${width}px`);
    card.style.setProperty("--card-height", `${width * 1.4}px`);
    card.style.left = `${(column + .5) * box.width / columns - width / 2}px`;
    layer.append(card);
    const drift = (i % 2 ? 1 : -1) * width * .14;
    const animation = card.animate([
      { translate: `${drift}px -115%`, rotate: `${-drift}deg`, opacity: .5 },
      { translate: `0px ${box.height * .38 - width * .7}px`, rotate: "0deg", opacity: .85 },
      { translate: `${-drift}px ${box.height + width * .2}px`, rotate: `${drift}deg`, opacity: .45 },
    ], { duration: 700, delay: row * 175 + (column * 43 % 120), fill: "both", easing: "ease-in" });
    if (document.timeline.currentTime !== null) animation.startTime = document.timeline.currentTime;
  }
}

// 用独立的 translate 退场，保留物理引擎写入的 transform 和倾角。
function startExit(card: RemovalCard, before: ClientGame, after: ClientGame, selector: string): DealTargetPoint[] {
  const zone = document.querySelector(selector);
  if (!zone) return [];
  const box = zone.getBoundingClientRect();
  if (!box.width || !box.height) return [];
  const ions = zone.classList.contains("solution-zone");
  const sweep = card === "Enough" ? after.tableFx?.reagent : card === "Acid" || card === "Alkali" ? card : undefined;
  if (card === "Enough" && !sweep) return [];
  const gas = card === "AirWashing";
  const kept = new Set(after.zones.products.map((group) => group.id));
  const keptIons = new Map<string, number>();
  for (const ion of after.zones.solution) {
    const id = typeof ion === "string" ? ion : ion.instanceId;
    keptIons.set(id, (keptIons.get(id) ?? 0) + 1);
  }
  const items = Array.from(zone.children).filter((el, index): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    if (!ions) return !!el.dataset.productId && !kept.has(el.dataset.productId) && (!!sweep || (el.dataset.productKind === "gas") === gas);
    const ion = before.zones.solution[index];
    if (!ion) return false;
    const id = typeof ion === "string" ? ion : ion.instanceId;
    const count = keptIons.get(id) ?? 0;
    if (count) keptIons.set(id, count - 1);
    return !count;
  });
  const fade = card === "Fade";
  if (!items.length && !sweep && !fade) return [];

  const layer = document.createElement("div");
  layer.className = "removal-fx";
  layer.style.setProperty("--exit-height", `${box.height}px`);
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  if (fade) {
    // 只滤掉下方实时漂移的牌；随后添加的有色离子在灰度幕上方，仍保持原色。
    const curtain = document.createElement("div");
    curtain.className = "ion-gray-wipe";
    layer.append(curtain);
    curtain.animate([
      { clipPath: "inset(0 0 100%)", opacity: 1 },
      { clipPath: "inset(0 0 0%)", opacity: 1, offset: GRAY_WIPE_MS / FADE_MS },
      { clipPath: "inset(0 0 0%)", opacity: 1, offset: (FLASH_AT + FLASH_MS) / FADE_MS },
      { clipPath: "inset(0 0 0%)", opacity: 0 },
    ], { duration: FADE_MS, fill: "both" });
  }
  const style = getComputedStyle(zone);
  for (const key of ["--card-width", "--card-height", "--product-card-size"]) {
    layer.style.setProperty(key, style.getPropertyValue(key));
  }
  const positions: DealTargetPoint[] = [];
  const duration = fade ? FLASH_MS : gas ? 630 : 500;
  const stagger = Math.min(45, 140 / Math.max(1, items.length - 1));
  items.forEach((item, i) => {
    const rect = item.getBoundingClientRect();
    const clone = item.cloneNode(true) as HTMLElement;
    const absolute = item.style.position === "absolute";
    Object.assign(clone.style, {
      position: "absolute", visibility: "visible", margin: "0",
      left: `${absolute ? 0 : rect.left - box.left}px`, top: `${absolute ? 0 : rect.top - box.top}px`,
      width: `${item.offsetWidth}px`, height: `${item.offsetHeight}px`,
    });
    layer.append(clone);
    const left = card === "Distill";
    const x = left ? box.left - rect.right - 4 : 0;
    const y = left ? 0 : gas ? box.top - rect.bottom - 4 : box.bottom - rect.top + 4;
    const cx = (rect.left + rect.width / 2 - box.left) / box.width;
    const cy = (rect.top + rect.height / 2 - box.top) / box.height;
    positions.push({ x: left ? box.left : box.left + cx * box.width, y: left || card === "Fade" ? box.top + cy * box.height : gas ? box.top : box.bottom });
    const frames: Keyframe[] = [{ translate: "0px 0px" }];
    if (gas) frames.push({ translate: `${i % 2 ? -9 : 9}px ${y * .45}px` });
    frames.push({ translate: `${x}px ${y}px` });
    const animation = clone.animate(fade ? [
      { opacity: 1, filter: "brightness(1)" },
      { opacity: 1, filter: "brightness(2.2)", boxShadow: "0 0 24px 8px #ffdc62", offset: .36 },
      { opacity: 0, filter: "brightness(1.2) saturate(0)" },
    ] : frames, {
      duration, delay: fade ? FLASH_AT : sweep ? 280 + cy * 360 : i * stagger,
      easing: gas || fade ? "ease-in-out" : "cubic-bezier(.4,0,.88,.55)", fill: "both",
    });
    if (document.timeline.currentTime !== null) animation.startTime = document.timeline.currentTime;
  });
  if (sweep) waterfall(layer, box, sweep);
  // 足量会把选中的离子留在溶液中。只暂藏新增的实例，同名的旧牌继续漂移。
  const entering: number[] = [];
  if (ions && card === "Enough") {
    after.zones.solution.forEach((ion, index) => {
      const id = typeof ion === "string" ? ion : ion.instanceId;
      const extra = keptIons.get(id) ?? 0;
      if (extra > 0) {
        entering.push(index);
        keptIons.set(id, extra - 1);
      }
    });
  }
  const exitLayer = { element: layer, selector, revision: after.revision, entering };
  exitLayers.add(exitLayer);
  const total = fade ? FADE_MS : sweep ? SWEEP_MS : duration + (items.length - 1) * stagger;
  promptAfter = Math.max(promptAfter, Date.now() + total);
  window.setTimeout(() => {
    layer.remove();
    exitLayers.delete(exitLayer);
  }, total + 50);
  return positions;
}

// 同一轮加牌可跨多次状态更新，甚至跟牌转给别人。只在实际增牌时交给飞牌层。
export function trackRemovalFx(before: ClientGame, after: ClientGame, counts: Map<string, number>): Map<string, RemovalOrigin> {
  const origins = new Map<string, RemovalOrigin>();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    resetRemovalFx();
    return origins;
  }
  const method = after.tableFx?.card;
  if (method === "AddSodium" || method === "WangZha") {
    resetRemovalFx();
    blastTable(method, Boolean(before.pendingDraw));
    return origins;
  }
  const totalDrawn = Array.from(counts.values()).reduce((a, b) => a + b, 0);
  if (!before.pendingDraw) {
    const card = method ?? after.pendingDraw?.functionCard;
    if (card !== "Filter" && card !== "AirWashing" && card !== "Distill" && card !== "Fade" && card !== "Acid" && card !== "Alkali" && card !== "Enough") return origins;
    resetRemovalFx();
    const products = card === "Filter" || card === "AirWashing";
    const positions = startExit(card, before, after, products ? ".products-zone" : ".solution-zone");
    if (card === "Acid" || card === "Alkali" || card === "Enough") {
      positions.push(...startExit(card, before, after, ".products-zone"));
    }
    if (!positions.length || card === "Enough") return origins;
    pending = { card, positions, readyAt: promptAfter };
    gather(pending, after.pendingDraw?.remaining ?? totalDrawn);
  }
  if (!pending) return origins;
  const draw = before.pendingDraw;
  const target = draw && before.players[draw.targetSeat]?.id;
  const accepted = draw && draw.functionCard === pending.card && (!after.pendingDraw || after.pendingDraw.remaining < draw.remaining);
  if ((!draw && !after.pendingDraw) || accepted) {
    for (const id of counts.keys()) {
      if (!target || id === target) origins.set(id, pending);
    }
    const amount = draw ? draw.remaining - (after.pendingDraw?.remaining ?? 0) : totalDrawn;
    release(pending, amount);
    if (origins.size && after.pendingDraw) promptAfter = Math.max(Date.now(), pending.readyAt) + DRAW_FLIGHT_MS + flightDelay(amount - 1);
  }
  if (after.pendingDraw?.functionCard !== pending.card) pending = undefined;
  return origins;
}

// 重渲染会替换整个棋盘。把同一层移到新框内，保持动画进度；操作面板稍后再淡入。
export function attachRemovalFx(prompt: HTMLElement | null, revision?: number): void {
  const delay = promptAfter - Date.now();
  for (const exitLayer of exitLayers) {
    const zone = document.querySelector(exitLayer.selector);
    zone?.after(exitLayer.element);
    if (revision === exitLayer.revision && delay > 0) {
      for (const index of exitLayer.entering) {
        zone?.children[index]?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay, fill: "backwards" });
      }
    }
  }
  if (!prompt || delay <= 0) return;
  prompt.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay, fill: "backwards" });
  prompt.animate([{ visibility: "hidden" }, { visibility: "hidden" }], { duration: delay });
}
