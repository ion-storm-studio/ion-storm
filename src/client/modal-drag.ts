type Offset = { x: number; y: number };
let offsets = new Map<string, Offset>();

// 每次渲染都会重建弹窗，只保留仍在显示的同一个选择的位置。
export function bindModalDrag(root: HTMLElement, revision?: number): void {
  const previous = offsets;
  offsets = new Map();
  root.querySelectorAll<HTMLElement>(".modal-backdrop:not(.play-choice-backdrop,.exchange-backdrop) > .modal").forEach((panel, index) => {
    const key = `${index}:${panel.querySelector("h2")?.textContent}:${panel.closest(".draw-prompt-backdrop") ? revision : ""}`;
    const offset = previous.get(key) ?? { x: 0, y: 0 };
    offsets.set(key, offset);
    const apply = () => {
      panel.style.setProperty("--drag-x", `${offset.x}px`);
      panel.style.setProperty("--drag-y", `${offset.y}px`);
    };
    panel.classList.add("draggable-modal");
    apply();
    const handles = panel.querySelectorAll<HTMLElement>(":scope > .modal-head, :scope > .winner-mark, h2:not(.modal-head h2)");
    handles.forEach(handle => {
      handle.classList.add("modal-drag-handle");
      handle.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button,input,textarea,select,a,label")) return;
        const rect = panel.getBoundingClientRect();
        const startX = event.clientX - (rect.left + rect.width / 2 - innerWidth / 2);
        const startY = event.clientY - (rect.top + rect.height / 2 - innerHeight / 2);
        handle.setPointerCapture(event.pointerId);
        handle.onpointermove = move => {
          if (move.pointerId !== event.pointerId) return;
          offset.x = move.clientX - startX;
          offset.y = move.clientY - startY;
          apply();
        };
        handle.onlostpointercapture = () => { handle.onpointermove = null; };
      });
    });
  });
}
