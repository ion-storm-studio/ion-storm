import { audio } from './audio.js';
import { startScreenAnimationEnabled } from './start-background.js';
import { festivalTime } from './festival-time.js';
import { nightSky } from './festival-fx.js';
import type { ChatMessage } from '../shared/types.js';

export const packs = { normal: '默认', midnight: '跨年', spring: '春节' };
const root = document.documentElement;
const stored = localStorage.getItem('ionStormPack');
export let pack = stored === 'midnight' || stored === 'spring' ? stored : 'normal';
export function selectPack(value: string) {
  if (!Object.hasOwn(packs, value)) return;
  pack = value;
  localStorage.setItem('ionStormPack', value);
}
export function applyPack() {
  if (pack === 'spring' && !document.querySelector('#springDeckPreload')) {
    const preload = document.createElement('link');
    preload.id = 'springDeckPreload';
    preload.rel = 'preload';
    preload.as = 'image';
    preload.href = '/spring-deck.webp';
    document.head.append(preload);
  }
  root.dataset.style = pack === 'normal' ? localStorage.getItem('ionStormStyle') ?? 'cool' : 'warm';
  if (pack === 'normal') delete root.dataset.pack;
  else root.dataset.pack = pack;
}

const voices = new Map([
  ['恭！喜！发！财！', new URL('../../恭！喜！发！财！.mp3', import.meta.url).href],
  ['耶咦耶咦耶啊哦～', new URL('../../耶咦耶咦耶啊哦.mp3', import.meta.url).href],
]);
export function quickChat() {
  return pack !== 'spring' ? '' : `<details class="festival-chat"><summary class="btn">语音</summary><div>${[...voices.keys()].map(text =>
    `<button type="button" class="btn" data-greeting>${text}</button>`).join('')}</div></details>`;
}
let lastGame: string | undefined, lastMessage: string | undefined;
let speech: HTMLAudioElement | undefined;
function receive(gameId?: string, messages: ChatMessage[] = []) {
  const previous = lastMessage ? messages.findIndex(m => m.id === lastMessage) : -1;
  const fresh = gameId && gameId === lastGame && (!lastMessage || previous >= 0);
  lastGame = gameId;
  lastMessage = messages.at(-1)?.id;
  if (!audio.enabled || !fresh) speech?.pause();
  if (!fresh || !audio.enabled) return;
  for (const msg of messages.slice(previous + 1)) {
    const src = voices.get(msg.text);
    if (!src) continue;
    speech?.pause();
    speech = new Audio(src);
    void speech.play().catch(() => {});
  }
}

export function subtitle() {
  if (pack === 'normal') return '<span>130 张化学反应牌 · 本地与联机</span>';
  return `<div class="flip-clock" role="timer">距${pack === 'spring' ? '过年' : '新年'}还有${['天','小时','分钟','秒'].map(unit => `<b></b>${unit}`).join('')}</div>`;
}

const knot = `<svg viewBox="0 0 100 180" fill="none" stroke="currentColor" stroke-width="6">
  <path d="M50 0V30 M50 30C2 4 2 58 30 55C-6 63 17 102 36 83L50 69L64 83C83 102 106 63 70 55C98 58 98 4 50 30ZM50 30L23 57L50 84L77 57Z M37 43L63 69 M63 43L37 69 M50 84V115"/>
  <path stroke-width="4" d="M50 108L39 170 M50 108L45 176 M50 108V180 M50 108L55 176 M50 108L61 170"/>
  <circle cx="50" cy="103" r="7" fill="#ffcb58"/></svg>`;
function springArt() {
  const chain = Array.from({length: 16}, (_, i) => `<i style="--i:${i}"></i>`).join('');
  return `<div class="spring-art">${['left','right'].map(side => `<div class="ornament ${side}">
    <div class="crackers">${chain}</div><div class="paper-knot">${knot}</div><div class="blessing"><b>F</b></div></div>`).join('')}</div>
    <div class="thaw" hidden><div class="ice"></div></div>`;
}
let scene: HTMLElement | undefined;
let onHome = false, inGame = false;
let timer: number | undefined;
let song: HTMLAudioElement | undefined;
let blocked = false;
export let gameMusic = localStorage.getItem('ionStormGameMusic') === '1';
let homeMusic = localStorage.getItem('ionStormHomeMusic') !== '0';
export function toggleMusic(home: boolean) {
  if (home) {
    homeMusic = blocked || !homeMusic;
    localStorage.setItem('ionStormHomeMusic', homeMusic ? '1' : '0');
  } else {
    gameMusic = !gameMusic;
    localStorage.setItem('ionStormGameMusic', gameMusic ? '1' : '0');
  }
  blocked = false;
  tick();
}
function tick() {
  const { clock, thaw, volume } = festivalTime(Date.now(), pack === 'spring');
  document.querySelectorAll<HTMLElement>('.flip-clock b').forEach((el,i) => {
    if (el.textContent === clock[i]) return;
    if (el.textContent) el.animate([{transform:'perspective(90px) rotateX(-88deg)'},{transform:'rotateX(0)'}], {duration:350});
    el.textContent = clock[i];
  });
  const portrait = scene?.querySelector<HTMLElement>('.thaw');
  if (portrait) {
    portrait.hidden = thaw === null;
    portrait.classList.toggle('frozen', thaw !== null && thaw < 1);
    scene!.classList.toggle('thawing', thaw !== null);
    portrait.style.setProperty('--melt', String(thaw ?? 0));
  }
  const play = pack === 'spring' && audio.enabled && (onHome ? homeMusic && volume !== null : inGame && gameMusic);
  if (play) {
    song ??= new Audio(new URL('../../恭喜发财.mp3', import.meta.url).href);
    song.loop = true;
    song.volume = onHome ? volume! : 1;
    if (song.paused && !blocked) void song.play().catch(error => { blocked = error.name === 'NotAllowedError'; });
  } else song?.pause();
  const button = document.querySelector<HTMLButtonElement>('#homeMusic');
  if (button) {
    button.hidden = volume === null;
    button.disabled = !audio.enabled;
    button.textContent = !audio.enabled ? '音效已关闭' : blocked || !homeMusic ? '播放《恭喜发财》' : '暂停《恭喜发财》';
    button.onclick = () => toggleMusic(true);
  }
}
document.addEventListener('pointerdown', event => {
  if (blocked && !(event.target as Element).closest('#homeMusic')) {
    blocked = false;
    tick();
  }
});

export function syncPack(home: boolean, gameId?: string, chat?: ChatMessage[]) {
  onHome = home;
  inGame = !!gameId;
  receive(gameId, chat);
  const animate = startScreenAnimationEnabled();
  const key = home && pack !== 'normal' ? pack + animate : '';
  if (scene?.dataset.key !== key) {
    scene?.remove();
    scene = undefined;
    if (key) {
      scene = document.createElement('div');
      scene.id = 'festival-scene';
      scene.dataset.key = key;
      scene.ariaHidden = 'true';
      document.body.prepend(scene);
      if (pack === 'midnight') nightSky(scene, animate);
      else scene.innerHTML = springArt();
    }
  }
  syncLantern();
  tick();
  if (pack === 'normal') {
    window.clearInterval(timer);
    timer = undefined;
  } else timer ??= window.setInterval(tick, 1000);
}

// Anchor outside the button so dragging never toggles the account menu.
function syncLantern() {
  const avatar = document.querySelector<HTMLElement>('.account-menu .account-avatar');
  if (avatar) hangLantern(avatar);
}
export function hangLantern(avatar:HTMLElement) {
  if (pack !== 'spring') return;
  const host = document.createElement('div');
  host.className = 'hanging-lamp';
  host.ariaHidden = 'true';
  host.innerHTML = `<i></i><div class="silk-lamp">${knot}</div>`;
  avatar.closest('.account-menu,.portrait')!.append(host);
  host.style.left = avatar.offsetLeft + avatar.offsetWidth / 2 + 'px';
  host.style.top = avatar.offsetTop + avatar.offsetHeight + 'px';
  const lamp = host.querySelector<HTMLElement>('.silk-lamp')!;
  const cord = host.querySelector('i')!;
  let moving = 0;
  let x = 0, y = 0;
  function move(dx: number, dy: number) {
    x = dx; y = dy;
    lamp.style.translate = `${x}px ${y}px`;
    cord.style.height = Math.hypot(x, y + 9) + 'px';
    cord.style.rotate = -Math.atan2(x, y + 9) + 'rad';
  }
  lamp.onpointerdown = event => {
    event.preventDefault();
    cancelAnimationFrame(moving);
    lamp.setPointerCapture(event.pointerId);
    const ox = event.clientX - x, oy = event.clientY - y;
    lamp.onpointermove = e => move(e.clientX - ox, e.clientY - oy);
    lamp.onlostpointercapture = () => {
      lamp.onpointermove = null;
      const dx = x, dy = y, start = performance.now();
      function spring(now: number) {
        if (!host.isConnected) return;
        const t = (now - start) / 1000;
        const k = Math.exp(-7 * t) * Math.cos(17 * t);
        if (t >= 1) return move(0,0);
        move(dx * k, dy * k);
        moving = requestAnimationFrame(spring);
      }
      moving = requestAnimationFrame(spring);
    };
  };
}
