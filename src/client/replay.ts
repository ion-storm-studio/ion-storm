import { compareHandCards,CARDS, FORMULA_HTML, LABELS } from "../shared/cards.js";
import type { CardInstance } from "../shared/types.js";
import type { ResolvedCustomRules } from "../shared/custom-rules-types.js";
import { escapeHtml } from "./dom.js";
import { kindName, coloredIonStyle } from "./format.js";
import {avatar} from './community.js';
import { httpGet } from "./online.js";
import { withLoading } from './loading.js';
import { canAutoPlay, importReplay, validateFrames, type Frame, type ReplayGame } from "./replay-data.js";

const text = (value: unknown) => escapeHtml(String(value ?? ""));

// Imported data is display-only. Never run custom steps or replace the live game.
function cards(game: ReplayGame, list: readonly (string | CardInstance)[]): string {
  const rules = "custom" in game ? game.custom?.rules as ResolvedCustomRules | undefined : undefined;
  return list.map(card => {
    const id = typeof card === "string" ? card : card.cardId;
    const def = rules?.cards?.[id];
    const kind = CARDS[id]?.kind;
    const formula = def ? text(def.displayName) : FORMULA_HTML[id] ?? text(LABELS[id] ?? id);
    return `<div class="card ${kind ?? ""}"><span class="formula"${coloredIonStyle(id)}>${formula}</span><span class="kind">${text(kindName(kind))}</span></div>`;
  }).join("");
}

function handStacks(game:ReplayGame,hand:readonly (string|CardInstance)[]){
  if('custom' in game||hand.some(c=>typeof c!=='string'))return cards(game,hand);
  const counts=new Map<string,number>();
  for(const id of hand as string[])counts.set(id,(counts.get(id)??0)+1);
  return [...counts.keys()].sort(compareHandCards).map(id=>{
    const count=counts.get(id)!;
    if(count===1)return cards(game,[id]);
    const layers=Array.from({length:Math.min(count-1,4)},(_,i)=>`<span class="stack-layer" style="--layer:${i+1}"></span>`).join('');
    return `<div class="card-stack ${CARDS[id]?.kind??''}" style="--stack-size:${Math.min(count,5)}">${layers}${cards(game,[id]).replace('class="card ','class="card stack-top ').replace('<span class="formula"','<span class="stack-count">'+count+'×</span><span class="formula"')}</div>`;
  }).join('');
}
export function openReplay(accountId:string|undefined,header:(status:string)=>string,navigate:(act:string)=>Promise<void>,drag:(root:HTMLElement)=>void): void {
  const root = document.createElement("dialog");
  root.className = "replay-view";
  root.setAttribute("aria-label", "对局回放器");
  const bar=header('<div class="topbar-status"><div class="status-menu"><button class="status-trigger" id="rpStatus"><span class="timer" id="rpActor">回放</span> ▾</button><div class="status-menu-popover" hidden><strong>回放</strong><div id="rpStats"></div></div></div></div>').replaceAll('data-act=', 'data-rp-act=');
  const controls = `<button class="btn" data-rp-prev>上一步</button>
    <button class="btn primary" data-rp-play>播放</button>
    <button class="btn" data-rp-next>下一步</button>`;
  root.innerHTML = `${bar}
    <div class="rp-toolbar" hidden>
      <fieldset aria-label="回放控制" disabled>${controls}</fieldset>
      <button class="btn" id="rpSettings" aria-controls="rpPanel" aria-expanded="true">回放设置</button>
    </div>
    <div class="rp-panel panel" id="rpPanel"><b>对局回放　<span id="rpProgress"></span></b>
      <button class="btn" id="rpImport">导入对局记录</button><input hidden type="file" accept=".csv,text/csv" />
      <select id="rpCloud" aria-label="云端对局" hidden><option value="">选择云端对局</option></select>
      <small role="status"></small>
      <small id="rpManual" hidden>时间数据缺失或无效，无法自动播放。请使用上一步、下一步或拖动进度条。</small>
      <fieldset disabled>
        <div><select id="rpMode" aria-label="回放模式"><option value="step">分步</option><option value="real">实时</option></select>
        <select id="rpSpeed" aria-label="播放倍速">${[0.25,0.5,1,1.5,2,4,8].map(n => `<option value="${n}" ${n===1?"selected":""}>${n}×</option>`).join("")}</select></div>
        <input type="range" min="0" value="0" aria-label="回放进度" />
        <div>${controls}</div>
      </fieldset><button class="btn" id="rpExit">退出回放</button>
    </div>
    <main class="layout playing"></main><dialog class="rp-hand"><button class="btn">关闭</button><section></section></dialog>`;
  document.body.append(root);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const file = get<HTMLInputElement>("input[type=file]");
  const cloud = get<HTMLSelectElement>("#rpCloud");
  const mode = get<HTMLSelectElement>("#rpMode");
  const speed = get<HTMLSelectElement>("#rpSpeed");
  const range = get<HTMLInputElement>("input[type=range]");
  const toolbar = get('.rp-toolbar'), settings = get('#rpSettings');
  const menu = get('.rp-panel'), info = get('.status-menu-popover');
  const trigger = get('[data-rp-act="open-replay"]');
  const groups = Array.from(root.querySelectorAll<HTMLFieldSetElement>('.rp-toolbar fieldset, .rp-panel fieldset'), field => ({
    field,
    prev: field.querySelector<HTMLButtonElement>('[data-rp-prev]')!,
    play: field.querySelector<HTMLButtonElement>('[data-rp-play]')!,
    next: field.querySelector<HTMLButtonElement>('[data-rp-next]')!,
  }));
  const place = () => {
    if (menu.hidden) return;
    const anchor = toolbar.hidden ? trigger : settings;
    const top = get('.topbar').offsetHeight + toolbar.offsetHeight + 6;
    menu.style.top = `${top}px`;
    menu.style.maxHeight = `calc(100dvh - ${top + 6}px)`;
    menu.style.left = `${Math.max(0, Math.min(innerWidth, anchor.getBoundingClientRect().right) - menu.offsetWidth)}px`;
  };
  function showMenu(open: boolean) {
    menu.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
    if (open) {
      info.hidden = true;
      place();
    }
  }
  trigger.onclick = settings.onclick = () => showMenu(menu.hidden);
  get('#rpStatus').onclick = () => { showMenu(false); info.hidden = !info.hidden; };
  root.querySelectorAll<HTMLElement>('[data-rp-act]').forEach(el=>{
    if(el!==trigger)el.onclick=()=>{root.close();void navigate(el.dataset.rpAct!);};
  });
  window.addEventListener('resize',place);
  const hand = get<HTMLDialogElement>(".rp-hand");
  const board = get("main");
  const status = get('.rp-panel small');
  const manual = get('#rpManual');
  let frames: Frame[] = [];
  let autoplay = false;
  let index = 0, view = 0, inspecting = 0, request = 0;
  let playing = false, timer = 0, elapsed = 0, started = 0, rate = 1;

  function showHand() {
    const game = frames[index].game;
    const player = game.players[inspecting];
    if (!player) return hand.close();
    get(".rp-hand section").innerHTML = `<h2>${text(player.nickname)} · 手牌 ${player.hand.length}</h2><div class="rp-cards">${cards(game,player.hand)}</div>`;
    if (!hand.open) hand.showModal();
  }

  function renderFrame() {
    const { game, note, legacyActor } = frames[index];
    const player = game.players[view] ?? game.players[0];
    const seat = (i: number) => {
      const p = game.players[i];
      const active = legacyActor !== '' && i === game.currentPlayer;
      const label = `<strong>${text(p.nickname)}</strong><small>手牌 ${p.hand.length} · 剩余 ${active ? game.actionPoints : 0} 步</small>`;
      return `<div class="player ${player===p?"self-player compact":""} ${active ? "active" : ""}">${avatar(p.nickname)}${player === p ? label : `<button data-peek="${i}">${label}</button><button class="btn" data-view="${i}">切换视角</button>`}</div>`;
    };
    const actor = legacyActor === undefined ? game.players[game.currentPlayer].nickname : legacyActor || '系统';
    get('#rpActor').textContent = actor;
    get('#rpStats').innerHTML=`<p>${legacyActor === undefined ? '当前' : '事件玩家'}　${text(actor)}</p><p>出牌机会　${game.actionPoints}</p><p>牌库　${text(game.zones.drawPile?.length ?? '未记录')}</p><p>生成物　${game.zones.products.length}</p>`;
    board.innerHTML = `<div class="rp-seats opponents-row">${game.players.map((p,i)=>p===player?'':seat(i)).join('')}</div>
      <section class="board"><div class="zone panel"><div class="zone-head"><button class="btn" data-log>对局记录</button><h2>溶液区</h2><span>${game.zones.solution.length} 张离子</span></div><div class="rp-cards">${cards(game,game.zones.solution)}</div></div>
      <div class="zone panel"><div class="zone-head"><h2>生成物区</h2><span>${game.zones.products.length} 组</span></div><div class="rp-cards">${game.zones.products.map(p=>`<div class="rp-product"><strong>${text(p.label)}</strong><div class="rp-cards">${cards(game,p.cards)}</div></div>`).join('')}</div></div></section>
      <footer class="handbar hand-area"><div class="hand-head rp-seats">${seat(view)}</div><div class="rp-cards">${handStacks(game,player.hand)}</div></footer>`;
    const log=root.querySelector('.log');if(log)log.innerHTML=game.log.map(text).join('<br>');
    get("#rpProgress").textContent = `${index+1} / ${frames.length}`;
    status.textContent = note || String(game.log[0] ?? "");
    range.value = String(index);
    updateControls();
    if (hand.open) showHand();
  }

  function updateControls() {
    const last = index === frames.length - 1;
    for (const { prev, play, next } of groups) {
      prev.disabled = index === 0;
      next.disabled = last;
      play.disabled = !autoplay;
      play.textContent = frames.length && !autoplay ? "仅手动" : playing ? "暂停" : last ? "重播" : "播放";
    }
  }

  function pause() {
    clearTimeout(timer);
    if (playing) elapsed += (performance.now()-started)*rate;
    playing = false;
  }
  function schedule() {
    if (!autoplay || index >= frames.length-1) playing = false;
    renderFrame();
    if (!playing) return;
    started = performance.now();
    rate = Number(speed.value);
    const interval = mode.value === "real" ? frames[index+1].waitMs! : 1000;
    timer = window.setTimeout(() => {
      index++;
      elapsed = 0;
      schedule();
    }, Math.max(0,interval-elapsed)/rate);
  }
  function seek(to: number) {
    pause();
    index = to;
    elapsed = 0;
    renderFrame();
  }
  range.oninput = () => seek(Number(range.value));
  function togglePlayback() {
    if (!autoplay) return;
    if (playing) pause();
    else {
      if (index === frames.length-1) seek(0);
      playing = true;
    }
    schedule();
  }
  for (const { prev, play, next } of groups) {
    prev.onclick = () => seek(index-1);
    next.onclick = () => seek(index+1);
    play.onclick = togglePlayback;
  }
  mode.onchange = speed.onchange = event => {
    const resume = playing;
    pause();
    if (event.target === mode) elapsed = 0;
    playing = resume;
    schedule();
  };
  board.onclick = event => {
    showMenu(false);
    info.hidden = true;
    if((event.target as Element).closest('[data-log]')){
      const old=root.querySelector('.log-panel');if(old)return old.remove();
      root.insertAdjacentHTML('beforeend',`<aside class="log-panel panel" id="gameLogPanel" role="dialog"><div class="modal-head"><b>对局记录</b><button class="btn">关闭</button></div><div class="log">${frames[index].game.log.map(text).join('<br>')}</div></aside>`);
      get('.log-panel button').onclick=()=>get('.log-panel').remove();drag(root);
    }
    const button = (event.target as Element).closest("button");
    if (button?.dataset.peek !== undefined) {
      inspecting = Number(button.dataset.peek);
      showHand();
    } else if (button?.dataset.view !== undefined) {
      view = Number(button.dataset.view);
      renderFrame();
    }
  };
  get(".rp-hand button").onclick = () => hand.close();
  get("#rpExit").onclick = () => root.close();
  root.onclose = () => { pause(); request++; window.removeEventListener('resize',place);root.remove(); };
  root.showModal();place();

  async function load(source: Promise<Frame[]>) {
    const token = ++request;
    pause();
    updateControls();
    for (const { field } of groups) field.disabled = true;
    status.textContent = "正在读取…";
    try {
      const next = await source;
      if (token !== request) return;
      frames = next;
      autoplay = canAutoPlay(frames);
      manual.hidden = autoplay;
      mode.disabled = speed.disabled = !autoplay;
      for (const { play } of groups) play.title = autoplay ? '' : manual.textContent!;
      view = accountId ? Math.max(0, frames[0].game.players.findIndex(p => p.accountId === accountId)) : 0;
      range.max = String(frames.length-1);
      seek(0);
      toolbar.hidden = false;
      info.hidden = true;
      showMenu(false);
    } catch (error) {
      if (token !== request) return;
      cloud.value = "";
      status.textContent = error instanceof Error && error.message.startsWith("记录没有") ? error.message : "无法读取回放，请检查文件格式或记录是否完整。";
    } finally {
      if (token === request) {
        for (const { field } of groups) field.disabled = !frames.length;
      }
    }
  }
  get("#rpImport").onclick = () => file.click();
  file.onchange = () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    file.value = cloud.value = "";
    void load(withLoading(chosen.text().then(importReplay), root));
  };
  cloud.onchange = () => {
    if (cloud.value) void load(httpGet(`/api/replays/${encodeURIComponent(cloud.value)}`).then(data => validateFrames(data.replay.frames)));
  };
  if (accountId) void httpGet("/api/replays").then(({ replays }) => {
    for (const item of replays) {
      const names = item.participants.map((p: { nickname: string }) => p.nickname).join("、");
      cloud.add(new Option(`${new Date(item.endedAt).toLocaleString()} · ${names}`,item.id));
    }
    cloud.hidden = !replays.length;
    if (!request && replays.length) {
      cloud.selectedIndex = 1;
      cloud.dispatchEvent(new Event("change"));
    }
  }).catch(() => { if (!request) status.textContent = "云端列表加载失败，仍可导入本地记录。"; });
}
