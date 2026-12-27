import { startScreenMosaicCards } from './start-background.js';

type Burst = { x: number; y: number; start: number; radius: number; color: string; cracker: boolean };
const colors = ['#ff5268', '#56deff', '#ffd057', '#c19aff', '#ff84bc', '#82ffd2'];

// Both the lobby and table use the same timed radial trails. The table canvas
// is transient; no animation frame runs after its last burst expires.
function draw(ctx: CanvasRenderingContext2D, b: Burst, now: number) {
  const t = (now - b.start) / 1150;
  if (t < 0 || t >= 1) return;
  const r = b.radius * (1 - (1 - t) ** 4);
  ctx.save();
  ctx.translate(b.x, b.y + t * t * b.radius * .42);
  ctx.globalAlpha = 1 - t * t;
  const particles = Math.min(innerWidth,innerHeight) < 768 ? 42 : 96;
  for (let i = 0; i < particles; i++) {
    const angle = i * 2.39996;
    const d = r * (.48 + .52 * Math.abs(Math.sin(i * 42)));
    ctx.save();
    ctx.rotate(angle);
    if (b.cracker && i % 3) {
      ctx.translate(d, 0);
      ctx.rotate(i + t * 11);
      ctx.fillStyle = i % 2 ? '#f3331b' : '#ab0c12';
      ctx.fillRect(-6,-3,13,6);
      ctx.fillStyle = '#ffcb49';
      ctx.fillRect(-5,-3,2,6);
    } else {
      ctx.fillStyle = i % 4 ? b.color : '#ffba34';
      const trail = Math.max(1, d * .24 * (1 - t));
      ctx.fillRect(d - trail, -1, trail, 2);
      ctx.fillStyle = '#fff6cc';
      ctx.fillRect(d,-1.4,2.8,2.8);
      if (i % 2 && t > .2) ctx.fillRect(d * .77,0,1.5,1.5);
    }
    ctx.restore();
  }
  ctx.restore();
}

function surface(host: HTMLElement) {
  const canvas = document.createElement('canvas');
  canvas.className = 'festival-canvas';
  canvas.ariaHidden = 'true';
  host.append(canvas);
  const ctx = canvas.getContext('2d')!;
  return { canvas, frame() {
    const ratio = Math.min(Math.min(innerWidth,innerHeight)<768 ? 1 : 2, devicePixelRatio);
    const w = Math.round(innerWidth * ratio), h = Math.round(innerHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      ctx.setTransform(ratio,0,0,ratio,0,0);
    }
    ctx.clearRect(0,0,innerWidth,innerHeight);
    return ctx;
  }};
}

let blasts: Burst[] = [];
export function festivalBlast(x: number, y: number, full = false, delay = 0) {
  const pack = document.documentElement.dataset.pack;
  if (!pack) return false;
  const cracker = pack === 'spring';
  const start = performance.now() + delay;
  const idle = !blasts.length;
  const radius = full ? Math.max(innerWidth / 5, innerHeight / 3) : 114;
  blasts.push({ x, y, start, radius, cracker, color: '#ff4424' });
  if (full) for (let i = 0; i < 15; i++) {
    blasts.push({ x: (i % 5 + .5) * innerWidth / 5, y: (Math.floor(i / 5) + .42) * innerHeight / 3,
      radius, start: start + 40 + Math.random() * 480, cracker, color: cracker ? '#ff8b16' : colors[i % 6] });
  }
  if (idle) {
    const layer = surface(document.body);
    function paint(now: number) {
      const ctx = layer.frame();
      blasts = blasts.filter(b => now - b.start < 1150);
      for (const b of blasts) draw(ctx,b,now);
      if (blasts.length) requestAnimationFrame(paint);
      else layer.canvas.remove();
    }
    requestAnimationFrame(paint);
  }
  return true;
}

export function nightSky(host: HTMLElement, animated: boolean) {
  const layer = surface(host);
  const rockets = Array.from({ length: 6 }, () => {
    const node = document.createElement('div');
    node.className = 'card-rocket';
    host.append(node);
    return { node, cycle: -1 };
  });
  const stars = Array.from({ length: 330 }, () => [Math.random(), Math.random(), Math.random() * 1.8]);
  let last = 0;
  function paint(now: number) {
    if (!host.isConnected) return;
    if (animated && Math.abs(now - last) < 32) {
      requestAnimationFrame(paint);
      return;
    }
    last = now;
    const ctx = layer.frame();
    ctx.fillStyle = '#fff4d8bc';
    for (const [x,y,size] of stars) ctx.fillRect(x * innerWidth,y * innerHeight,size,size);
    for (let i = 0; i < 6; i++) {
      const time = now + i * 470;
      const cycle = Math.floor(time / 2820);
      const age = time % 2820;
      const x = innerWidth * (.5 + (i % 2 ? 1 : -1) * (.19 + .2 * Math.abs(Math.sin(i + cycle * 4))));
      const y = innerHeight * (.13 + .48 * Math.abs(Math.cos(i * 7 + cycle)));
      const rocket = rockets[i];
      rocket.node.hidden = age >= 1120 || !animated;
      if (!rocket.node.hidden) {
        if (rocket.cycle !== cycle) {
          rocket.cycle = cycle;
          rocket.node.innerHTML = startScreenMosaicCards(1)[0].html;
        }
        const top = y + (innerHeight + 60 - y) * (1 - age / 1120) ** 1.6;
        ctx.save();
        ctx.translate(x,top);
        ctx.fillStyle = '#ffcd5e';
        ctx.fillRect(-1,15,2,84);
        rocket.node.style.transform = `translate3d(${x}px,${top}px,0) translate(-50%,-50%) rotate(${Math.sin(age / 150) * .32}rad)`;
        ctx.restore();
      } else {
        draw(ctx,{ x, y, radius: Math.min(innerWidth * .22,innerHeight * .24),
          color: colors[(i + cycle) % 6], start: now - (animated ? age - 1120 : 370), cracker: false },now);
      }
    }
    if (animated) requestAnimationFrame(paint);
  }
  paint(1450);
  if (!animated) {
    const observer = new ResizeObserver(() => {
      if (!host.isConnected) observer.disconnect();
      else paint(1450);
    });
    observer.observe(host);
  }
}
