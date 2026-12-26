import { CARDS, FORMULA_HTML, LABELS } from "../shared/cards.js";
import type { AnyGameState, CardInstance } from "../shared/types.js";
import type { ResolvedCustomRules } from "../shared/custom-rules-types.js";
import { escapeHtml } from "./dom.js";
import { kindName, coloredIonStyle } from "./format.js";
import { httpGet } from "./online.js";
import { importReplay, validateFrames, type Frame } from "./replay-data.js";

const text = (value: unknown) => escapeHtml(String(value ?? ""));

// Imported data is display-only. Never run custom steps or replace the live game.
function cards(game: AnyGameState, list: readonly (string | CardInstance)[]): string {
  const rules = "custom" in game ? game.custom?.rules as ResolvedCustomRules | undefined : undefined;
  return list.map(card => {
    const id = typeof card === "string" ? card : card.cardId;
    const def = rules?.cards?.[id];
    const kind = CARDS[id]?.kind;
    const formula = def ? text(def.displayName) : FORMULA_HTML[id] ?? text(LABELS[id] ?? id);
    return `<div class="card ${kind ?? ""}"><span class="formula"${coloredIonStyle(id)}>${formula}</span><span class="kind">${text(kindName(kind))}</span></div>`;
  }).join("");
}

export function openReplay(accountId?: string): void {
  const root = document.createElement("dialog");
  root.className = "replay-view";
  root.setAttribute("aria-label", "对局回放器");
  root.innerHTML = `<header><details open><summary>对局回放 <span id="rpProgress"></span></summary>
    <div class="rp-panel panel">
      <button class="btn" id="rpImport">导入对局记录</button><input hidden type="file" accept=".csv,text/csv" />
      <select id="rpCloud" aria-label="云端对局" hidden><option value="">选择云端对局</option></select>
      <small role="status"></small>
      <fieldset disabled>
        <div><select id="rpMode" aria-label="回放模式"><option value="step">分步</option><option value="real">实时</option></select>
        <select id="rpSpeed" aria-label="播放倍速">${[0.25,0.5,1,1.5,2,4,8].map(n => `<option value="${n}" ${n===1?"selected":""}>${n}×</option>`).join("")}</select></div>
        <input type="range" min="0" value="0" aria-label="回放进度" />
        <div><button class="btn" id="rpPrev">上一步</button><button class="btn primary" id="rpPlay">播放</button><button class="btn" id="rpNext">下一步</button></div>
      </fieldset><button class="btn" id="rpExit">退出回放</button>
    </div></details></header>
    <main></main><dialog class="rp-hand"><button class="btn">关闭</button><section></section></dialog>`;
  document.body.append(root);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const file = get<HTMLInputElement>("input[type=file]");
  const cloud = get<HTMLSelectElement>("#rpCloud");
  const mode = get<HTMLSelectElement>("#rpMode");
  const speed = get<HTMLSelectElement>("#rpSpeed");
  const range = get<HTMLInputElement>("input[type=range]");
  const menu = get<HTMLDetailsElement>("details");
  const hand = get<HTMLDialogElement>(".rp-hand");
  const board = get("main");
  const status = get("small");
  let frames: Frame[] = [];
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
    const { game, note } = frames[index];
    const player = game.players[view] ?? game.players[0];
    const seat = (i: number) => {
      const p = game.players[i];
      const active = i === game.currentPlayer;
      const label = `<strong>${text(p.nickname)}</strong><small>手牌 ${p.hand.length} · 剩余 ${active ? game.actionPoints : 0} 步</small>`;
      return `<div class="player ${active ? "active" : ""}">${player === p ? label : `<button data-peek="${i}">${label}</button><button class="btn" data-view="${i}">切换视角</button>`}</div>`;
    };
    const chat = Array.isArray(game.chat) ? game.chat.at(-1) : undefined;
    board.innerHTML = `<div class="rp-seats">${game.players.map((p,i) => p === player ? "" : seat(i)).join("")}</div>
      <div class="rp-zones"><section class="panel"><h2>溶液区 · ${game.zones.solution.length} 张</h2><div class="rp-cards">${cards(game,game.zones.solution)}</div>
      ${chat ? `<p>${text(chat.nickname)}：${text(chat.text)}</p>` : ""}</section>
      <section class="panel"><h2>生成物区 · ${game.zones.products.length} 组</h2><div class="rp-cards">${game.zones.products.map(p => `<div class="rp-product"><strong>${text(p.label)}</strong><div class="rp-cards">${cards(game,p.cards)}</div></div>`).join("")}</div></section></div>
      <footer class="panel"><div class="rp-seats">${seat(view)}</div><div class="rp-cards">${cards(game,player.hand)}</div></footer>`;
    get("#rpProgress").textContent = `${index+1} / ${frames.length}`;
    status.textContent = note || String(game.log[0] ?? "");
    range.value = String(index);
    get<HTMLButtonElement>("#rpPrev").disabled = index === 0;
    get<HTMLButtonElement>("#rpNext").disabled = index === frames.length-1;
    get("#rpPlay").textContent = playing ? "暂停" : index === frames.length-1 ? "重播" : "播放";
    if (hand.open) showHand();
  }

  function pause() {
    clearTimeout(timer);
    if (playing) elapsed += (performance.now()-started)*rate;
    playing = false;
  }
  function schedule() {
    if (index >= frames.length-1) playing = false;
    renderFrame();
    if (!playing) return;
    started = performance.now();
    rate = Number(speed.value);
    const interval = mode.value === "real" ? frames[index+1].waitMs : 1000;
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
  get("#rpPrev").onclick = () => seek(index-1);
  get("#rpNext").onclick = () => seek(index+1);
  range.oninput = () => seek(Number(range.value));
  get("#rpPlay").onclick = () => {
    if (playing) pause();
    else {
      if (index === frames.length-1) seek(0);
      playing = true;
    }
    schedule();
  };
  mode.onchange = speed.onchange = event => {
    const resume = playing;
    pause();
    if (event.target === mode) elapsed = 0;
    playing = resume;
    schedule();
  };
  board.onclick = event => {
    menu.open = false;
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
  root.onclose = () => { pause(); request++; root.remove(); };
  root.showModal();

  async function load(source: Promise<Frame[]>) {
    const token = ++request;
    pause();
    get<HTMLFieldSetElement>("fieldset").disabled = true;
    status.textContent = "正在读取…";
    try {
      const next = await source;
      if (token !== request) return;
      frames = next;
      view = accountId ? Math.max(0, frames[0].game.players.findIndex(p => p.accountId === accountId)) : 0;
      range.max = String(frames.length-1);
      seek(0);
    } catch (error) {
      if (token !== request) return;
      cloud.value = "";
      status.textContent = error instanceof Error && error.message.startsWith("记录没有") ? error.message : "无法读取回放，请检查文件格式或记录是否完整。";
    } finally {
      if (token === request) get<HTMLFieldSetElement>("fieldset").disabled = !frames.length;
    }
  }
  get("#rpImport").onclick = () => file.click();
  file.onchange = () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    file.value = cloud.value = "";
    void load(chosen.text().then(importReplay));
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
