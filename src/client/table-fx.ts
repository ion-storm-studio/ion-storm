import { cardIdOf, renderCard } from "./cards.js";
import { primeSolutionLanding } from "./physics.js";
import type { ClientGame, DealTargetPoint } from "./types.js";

export const REVEAL_MS = 1450;
type Cue = { kind: "ban" | "reverse" | "gold" | "radiation" | "leak"; anchor?: string; fallback?: DealTargetPoint; delay?: number };
let cues: Cue[] = [];
let reveal: { zones: ClientGame["zones"]; card: string; node?: HTMLElement } | undefined;

export function resetTableFx(): void {
  reveal = undefined;
  cues = [];
  document.querySelectorAll(".table-fx").forEach((node) => node.remove());
}

export function previewZones(): ClientGame["zones"] | undefined {
  return reveal?.zones;
}

function center(selector: string): DealTargetPoint | undefined {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  if (rect) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// 必须在替换桌面前量取最后一次衰变的位置。仍在场的铀则跟随物理引擎移动。
export function trackTableFx(before: ClientGame, after: ClientGame): void {
  reveal?.node?.remove();
  reveal = undefined;
  cues = [];
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const fx = after.tableFx;
  if (fx?.revealed) reveal = { zones: before.zones, card: fx.revealed };
  if (fx?.skippedId) cues.push({ kind: "ban", anchor: `.player[data-seat="${CSS.escape(fx.skippedId)}"]` });
  if (fx?.card === "Reverse") cues.push({ kind: "reverse" });
  const gold = before.zones.products.some((p) => p.cards.some((c) => cardIdOf(c) === "Au") && !after.zones.products.some((q) => q.id === p.id));
  if (gold) cues.push({ kind: "gold" });
  if (fx?.leak) cues.push({ kind: "leak", delay: gold ? 780 : 0 });
  for (const id of fx?.radiation ?? []) {
    const anchor = `.products-zone [data-stack-ids~="${CSS.escape(id)}"]`;
    cues.push({ kind: "radiation", anchor, fallback: center(anchor) });
  }
}

function overlay(kind: string): HTMLElement {
  const node = document.createElement("div");
  node.className = `table-fx fx-${kind}`;
  node.setAttribute("aria-hidden", "true");
  node.inert = true;
  document.body.append(node);
  return node;
}

function symbol({ kind, anchor, fallback, delay }: Cue): void {
  const node = overlay(kind);
  node.textContent = { ban: "×", reverse: "⇌", gold: "¥", radiation: "☢︎", leak: "☢︎" }[kind];
  if (anchor) {
    let point = fallback;
    const follow = () => {
      if (!node.isConnected) return;
      point = center(anchor) ?? point;
      if (point) {
        node.style.left = `${point.x}px`;
        node.style.top = `${point.y}px`;
      }
      requestAnimationFrame(follow);
    };
    follow();
  }
  const pulse = kind !== "ban" && kind !== "reverse";
  const animation = node.animate(pulse ? [
    { opacity: 0, scale: .15 }, { opacity: .73, scale: .65, offset: .23 },
    { opacity: .48, scale: 1.45, offset: .72 }, { opacity: 0, scale: 1.85 },
  ] : [
    { opacity: 0, scale: .4 }, { opacity: 1, scale: 1.1, offset: .16 },
    { opacity: 1, scale: 1, offset: .78 },
    { opacity: 0, scale: .92 },
  ], { duration: 1250, delay, easing: "ease-in-out", fill: "both" });
  animation.onfinish = () => node.remove();
}

export function attachTableFx(render: () => void): void {
  const active = reveal;
  if (!active) {
    cues.splice(0).forEach(symbol);
    return;
  }
  if (active.node) return;
  const zone = document.querySelector<HTMLElement>(".solution-zone");
  if (!zone) {
    reveal = undefined;
    return;
  }
  const node = active.node = overlay("impurity");
  node.innerHTML = renderCard(active.card);
  const box = zone.getBoundingClientRect();
  const width = parseFloat(getComputedStyle(zone).getPropertyValue("--sol-card-size")) || 72;
  const x = box.width / 2, y = box.height / 2;
  const animation = node.animate([
    { opacity: 0, transform: "scale(.45) rotate(-12deg)" },
    { opacity: 1, transform: "scale(1)", offset: .16 },
    { opacity: 1, transform: "scale(1)", offset: .65 },
    { opacity: 1, transform: `translate(${box.left + x - innerWidth / 2}px, ${box.top + y - innerHeight / 2}px) scale(${width / node.offsetWidth})` },
  ], { duration: REVEAL_MS, easing: "ease-in-out", fill: "both" });
  animation.onfinish = () => {
    node.remove();
    if (reveal !== active) return;
    reveal = undefined;
    primeSolutionLanding({ x: x - width / 2, y: y - width * .7 }, node.querySelector(".formula")?.innerHTML);
    render();
  };
}
