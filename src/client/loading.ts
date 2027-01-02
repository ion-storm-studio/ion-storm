// 单独放在 #app 外，避免整页 render() 重启动画。原生 dialog 上方需要顶层 popover。
const bar = document.getElementById('site-loading')!;
const pending = new Set<symbol>();
let inGame: boolean | undefined;
let pulse: number | undefined;

export function setLoadingInGame(active: boolean) {
  if (active === inGame) return;
  if (inGame === undefined) bar.setAttribute('popover', 'manual');
  inGame = active;
  if (active) {
    pending.clear();
    window.clearTimeout(pulse);
    pulse = undefined;
  }
  sync();
}

function sync() {
  const visible = !inGame && (pending.size > 0 || pulse !== undefined);
  bar.toggleAttribute('data-quick', pending.size === 0);
  if (bar.showPopover) {
    if (visible && !bar.matches(':popover-open')) bar.showPopover();
    if (!visible && bar.matches(':popover-open')) bar.hidePopover();
  } else bar.hidden = !visible;
}

// 本地切页和缓存命中只扫过一次，不阻塞渲染或点击。
export function pulseLoading() {
  if (inGame || pending.size) return;
  window.clearTimeout(pulse);
  pulse = window.setTimeout(() => { pulse = undefined; sync(); }, 320);
  sync();
}

export function withLoading<T>(task: Promise<T>, owner?: HTMLDialogElement): Promise<T> {
  if (inGame) return task;
  const key = Symbol();
  pending.add(key);
  sync();
  function finish() {
    owner?.removeEventListener('close', finish);
    if (pending.delete(key)) sync();
  }
  owner?.addEventListener('close', finish);
  return task.finally(finish);
}
