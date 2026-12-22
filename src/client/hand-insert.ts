import { DRAW_FLIGHT_MS, flightDelay } from "./removal-fx.js";

// 引擎把摸到的牌追加到手牌末尾，展示时却可能排序、分摞、换行。
// 先量最终落点，再临时收起新增牌量出旧位置，让已有的手牌滑开。
export function prepareHandInsertion(groups: { indices: number[] }[], first: number, startedAt: number): DOMRect[] {
  const grid = document.querySelector<HTMLElement>(".hand-layout .card-grid");
  if (!grid) return [];
  const slots = Array.from(grid.children) as HTMLElement[];
  const oldSizes = groups.map(group => group.indices.filter(i => i < first).length);
  const firstSlot = slots[groups.findIndex(group => group.indices.includes(first))];
  if (!firstSlot) return [];
  const viewport = grid.getBoundingClientRect();
  const dest = firstSlot.getBoundingClientRect();
  if (dest.bottom > viewport.bottom) grid.scrollTop += dest.bottom - viewport.bottom + 4;
  else if (dest.top < viewport.top) grid.scrollTop -= viewport.top - dest.top + 4;
  const scroll = grid.scrollTop;
  const faces = slots.map(slot => (slot.querySelector(".stack-top") ?? slot).getBoundingClientRect());
  slots.forEach((slot, i) => {
    if (!oldSizes[i]) slot.style.display = "none";
    else if (oldSizes[i] < groups[i].indices.length) slot.style.setProperty("--stack-size", String(oldSizes[i]));
  });
  const old = slots.map(slot => slot.getBoundingClientRect());
  slots.forEach((slot, i) => {
    slot.style.removeProperty("display");
    if (groups[i].indices.length > 1) slot.style.setProperty("--stack-size", String(groups[i].indices.length));
  });
  grid.scrollTop = scroll;
  const targets: DOMRect[] = [];
  const delay = startedAt - Date.now();
  const land = (offset: number) => delay + DRAW_FLIGHT_MS * .92 + flightDelay(offset);
  slots.forEach((slot, i) => {
    const size = oldSizes[i];
    if (size) {
      const x = old[i].left - faces[i].left, y = old[i].top - faces[i].top;
      if (x || y) slot.animate([{ translate: `${x}px ${y}px` }, { translate: "0px 0px" }], {
        delay: delay + 775, duration: 460, fill: "backwards", easing: "ease-in-out",
      });
    }
    const incoming = groups[i].indices.slice(size).map(index => index - first);
    if (!incoming.length) return;
    const badge = slot.querySelector<HTMLElement>(".stack-count");
    const layers = slot.querySelectorAll(".stack-layer");
    if (badge) badge.textContent = size > 1 ? `${size}×` : "";
    incoming.forEach((offset, j) => {
      targets[offset] = faces[i];
      const count = size + j + 1;
      const arrival = land(offset);
      const element = count === 1 ? slot : layers[count - 2];
      element?.animate([
        { visibility: "hidden", opacity: 0 }, { visibility: "visible", opacity: 1 },
      ], { duration: 95, delay: arrival, fill: "backwards" });
      if (badge && count > 1) {
        const update = () => { badge.textContent = `${count}×`; };
        if (arrival <= 0) update();
        else window.setTimeout(update, arrival);
      }
    });
    slot.animate([{ scale: 1 }, { scale: 1.055 }, { scale: 1 }], { duration: 195, delay: land(incoming[0]) });
  });
  return targets;
}
