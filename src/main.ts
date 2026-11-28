import { loadIfc, type LoadedModel } from "./ifc";
import { buildSchedule, DEFAULT_PARAMS, PARAM_META, TRADE_LABEL, TRADE_RULES, type Params, type Schedule, type Site, type Task } from "./schedule";
import { Viewer } from "./viewer";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const statusEl = $("#status");
const viewer = new Viewer($("#canvas"));

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

let model: LoadedModel | null = null;
let sched: Schedule | null = null;
let params: Params = { ...DEFAULT_PARAMS };
let site: Site = { startDate: today(), workweek: 6, rainDays: 0 };
let delays: Record<string, number> = {};
let selected: string | null = null;
let day = 0;
let playing = false;
let hoverTask: string | null = null;
let lastT = performance.now();

const dayInput = $<HTMLInputElement>("#day");
const playBtn = $<HTMLButtonElement>("#play");
const speedSel = $<HTMLSelectElement>("#speed");
const ghostChk = $<HTMLInputElement>("#ghost");
const rowById = () => new Map(model!.rows.map((r) => [r.expressID, r]));

function setStatus(s: string) { statusEl.textContent = s; }

// 날짜 표기. t는 착공일 0시부터 센 달력일이다.
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const md = (d: Date) => `${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
const ymd = (d: Date) => `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
const startDay = (t: number) => Math.floor(t + 1e-9);            // 그 시각이 속한 날
const endDay = (t: number) => Math.max(0, Math.ceil(t - 1e-9) - 1); // 그 시각에 끝난 작업의 마지막 날
const days = (x: number) => `${Math.round(x * 10) / 10}일`;

async function openBytes(bytes: Uint8Array, name: string) {
  try {
    setStatus(`${name} 읽는 중…`);
    const t0 = performance.now();
    const m = await loadIfc(bytes, setStatus);
    model = m;
    viewer.setModel(m);
    delays = {}; selected = null;
    day = 0; playing = false; playBtn.textContent = "▶";
    rebuild();
    const ms = Math.round(performance.now() - t0);
    setStatus(`${name} · ${m.schema} · ${m.rows.length}개 요소 · ${m.storeys.length}개 층 · ${ms}ms`);
  } catch (e) {
    console.error(e);
    setStatus(`열기 실패: ${(e as Error).message}`);
  }
}

async function openUrl(url: string) {
  const res = await fetch(url);
  const buf = new Uint8Array(await res.arrayBuffer());
  await openBytes(buf, url.split("/").pop() ?? url);
}

function rebuild() {
  if (!model) return;
  sched = buildSchedule(model.rows, model.storeys, params, site, delays);
  if (selected && !sched.tasks.some((t) => t.id === selected)) selected = null;
  day = Math.min(day, sched.totalDays);
  dayInput.max = String(Math.ceil(sched.totalDays));
  renderSummary();
  renderGantt();
  renderDetail();
  renderRuleTexts();
  update();
}

function update() {
  if (!model || !sched) return;
  const cal = sched.calendar;
  viewer.showGhost = ghostChk.checked;
  viewer.applyDay(day, sched, hoverTask);
  dayInput.value = String(day);
  const done = day >= sched.totalDays;
  const k = done ? endDay(sched.totalDays) : startDay(day);
  const d = cal.date(k);
  $("#day-label").textContent = `${ymd(d)} (${DOW[d.getUTCDay()]}) · ${k + 1}일째 / ${Math.ceil(sched.totalDays)}일`;
  const cur = sched.tasks.filter((t) => day >= t.start && day < t.end);
  const kind = cal.kind(k);
  const names = cur.map((t) => t.label).join(" · ");
  $("#phase-label").textContent = done ? "준공" : kind === "off" ? `휴무${names ? " · " + names : ""}`
    : kind === "rain" ? `비 · 외부 작업 쉼${names ? " · " + names : ""}` : names || "양생 대기";
  const pct = (day / sched.totalDays) * 100;
  document.querySelectorAll<HTMLElement>(".g-now").forEach((el) => { el.style.left = `${pct}%`; });
  const curIds = new Set(cur.map((t) => t.id));
  document.querySelectorAll<HTMLElement>(".g-bar").forEach((el) => el.classList.toggle("cur", curIds.has(el.dataset.task!)));
}

function renderSummary() {
  if (!sched) return;
  const cal = sched.calendar;
  const slip = sched.totalDays - sched.baseTotalDays;
  const moved = sched.tasks.filter((t) => t.start - t.baseStart > 0.01).length;
  $("#gantt-meta").textContent = `${sched.tasks.length}개 작업`;
  $("#summary").innerHTML =
    `<div class="s-main">${ymd(cal.date(0))} 착공 → <b>${ymd(cal.date(endDay(sched.totalDays)))}</b> 준공 · ${Math.ceil(sched.totalDays)}일</div>` +
    (Object.keys(delays).length
      ? `<div class="s-slip${slip > 0.01 ? " on" : ""}">${slip > 0.01 ? `준공이 ${days(slip)} 밀린다` : "준공일은 그대로다"} · 시작이 늦어진 작업 ${moved}개 <button id="clear-delays" type="button">지연 모두 지우기</button></div>`
      : "");
  $("#clear-delays")?.addEventListener("click", () => { delays = {}; rebuild(); });
}

function renderGantt() {
  const g = $("#gantt");
  g.innerHTML = "";
  if (!sched) return;
  const span = Math.max(sched.totalDays, sched.baseTotalDays);
  const pc = (x: number) => `${(x / span) * 100}%`;
  dayInput.max = String(Math.ceil(sched.totalDays));
  for (const t of sched.tasks) {
    const label = document.createElement("div");
    label.className = "g-label g-row";
    label.innerHTML = `${t.label}<small>${t.elements.length}</small>`;
    const track = document.createElement("div");
    track.className = "g-track g-row";
    const title = `${t.label} · ${md(sched.calendar.date(startDay(t.start)))}~${md(sched.calendar.date(endDay(t.end)))} · ${t.critical ? "주공정" : "여유 " + days(t.float)} · 요소 ${t.elements.length}`;
    label.title = title; track.title = title;
    if (t.start - t.baseStart > 0.01 || t.end - t.baseEnd > 0.01) {
      const base = document.createElement("div");
      base.className = "g-base";
      base.style.left = pc(t.baseStart);
      base.style.width = `max(2px, ${pc(t.baseEnd - t.baseStart)})`;
      track.append(base);
    }
    if (!t.critical) {
      const fl = document.createElement("div");
      fl.className = "g-float";
      fl.style.left = pc(t.end);
      fl.style.width = pc(t.lateStart - t.start);
      track.append(fl);
    }
    const bar = document.createElement("div");
    bar.className = "g-bar" + (t.critical ? " crit" : "");
    bar.dataset.task = t.id;
    bar.style.left = pc(t.start);
    bar.style.width = `max(2px, ${pc(t.end - t.start)})`;
    if (t.delay > 0) {
      const dl = document.createElement("i");
      dl.className = "g-delay";
      dl.style.width = `${(t.delay / (t.duration + t.delay)) * 100}%`;
      bar.append(dl);
    }
    const now = document.createElement("div");
    now.className = "g-now";
    track.append(bar, now);
    for (const el of [label, track]) {
      el.classList.toggle("sel", t.id === selected);
      el.addEventListener("pointerenter", () => { hoverTask = t.id; label.classList.add("hover"); track.classList.add("hover"); update(); });
      el.addEventListener("pointerleave", () => { hoverTask = null; label.classList.remove("hover"); track.classList.remove("hover"); update(); });
      el.addEventListener("click", () => {
        selected = t.id; day = t.start; playing = false; playBtn.textContent = "▶";
        document.querySelectorAll(".g-row").forEach((r) => r.classList.remove("sel"));
        label.classList.add("sel"); track.classList.add("sel");
        renderDetail(); update();
      });
    }
    g.append(label, track);
  }
  // 현재 시각 선의 기준 폭을 공정표 폭에 맞춘다
  document.querySelectorAll<HTMLElement>(".g-now").forEach((el) => { el.style.left = `${(day / span) * 100}%`; });
}

function renderDetail() {
  const box = $("#task-detail");
  const t: Task | undefined = sched?.tasks.find((x) => x.id === selected);
  if (!sched || !t) { box.innerHTML = `<p class="note">작업을 누르면 여유와 지연을 볼 수 있다.</p>`; return; }
  const cal = sched.calendar;
  const shift = t.start - t.baseStart;
  box.innerHTML =
    `<h3>${t.label}</h3>` +
    `<dl>` +
    `<dt>기간</dt><dd>${md(cal.date(startDay(t.start)))} ~ ${md(cal.date(endDay(t.end)))} · 작업일 ${t.duration + t.delay}일</dd>` +
    `<dt>공종</dt><dd>${TRADE_LABEL[t.trade]} · ${t.outdoor ? "외부 작업" : "실내 작업"}</dd>` +
    `<dt>여유</dt><dd>${t.critical ? `<b class="crit">없음 · 주공정</b>` : `작업일로 ${days(t.float)}까지 늦어도 준공일은 그대로다`}</dd>` +
    (shift > 0.01 ? `<dt>밀림</dt><dd>앞 작업의 지연으로 시작이 ${days(shift)} 늦어졌다</dd>` : "") +
    `</dl>` +
    `<label class="delay"><span>이 작업의 지연</span><span class="v">${t.delay}일</span><input type="range" min="0" max="20" step="1" value="${t.delay}" /></label>`;
  const inp = box.querySelector("input")!;
  // 끄는 동안에는 입력 칸을 다시 만들지 않는다
  inp.addEventListener("input", () => {
    const v = Number(inp.value);
    if (v > 0) delays[t.id] = v; else delete delays[t.id];
    box.querySelector(".v")!.textContent = `${v}일`;
    sched = buildSchedule(model!.rows, model!.storeys, params, site, delays);
    renderSummary(); renderGantt(); update();
  });
  inp.addEventListener("change", () => { renderDetail(); });
}

function renderRuleTexts() {
  const ul = $("#rule-list");
  ul.innerHTML = "";
  for (const s of sched?.rulesText ?? []) { const li = document.createElement("li"); li.textContent = s; ul.appendChild(li); }
  const un = $("#unclassified");
  if (sched && sched.unclassified.length) {
    const byCls = new Map<string, number>();
    for (const r of sched.unclassified) byCls.set(r.ifcClass, (byCls.get(r.ifcClass) ?? 0) + 1);
    un.textContent = [...byCls].map(([k, v]) => `${k} ${v}`).join(", ") + " → '기타'로 배정";
  } else un.textContent = "없음";
  if (model && Object.keys(model.skipped).length) {
    un.textContent += `\n제외: ` + Object.entries(model.skipped).map(([k, v]) => `${k} ${v}`).join(", ");
  }
}

// 조정 칸은 한 번만 만든다 (값이 바뀔 때 다시 만들면 끌던 손잡이가 끊긴다)
function initControls() {
  const s = $("#site");
  s.innerHTML =
    `<label><span>착공일</span><input id="start-date" type="date" value="${site.startDate}" /></label>` +
    `<label><span>작업하는 요일</span><select id="workweek"><option value="5">주 5일 (토·일 휴무)</option><option value="6" selected>주 6일 (일요일 휴무)</option><option value="7">쉬는 날 없음</option></select></label>` +
    `<label class="range"><span>비로 쉬는 날 (한 달)</span><span class="v">${site.rainDays}일</span><input id="rain" type="range" min="0" max="12" step="1" value="${site.rainDays}" /></label>`;
  $<HTMLInputElement>("#start-date").addEventListener("change", (e) => {
    const v = (e.target as HTMLInputElement).value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { site = { ...site, startDate: v }; rebuild(); }
  });
  $<HTMLSelectElement>("#workweek").addEventListener("change", (e) => { site = { ...site, workweek: Number((e.target as HTMLSelectElement).value) as Site["workweek"] }; rebuild(); });
  const rain = $<HTMLInputElement>("#rain");
  rain.addEventListener("input", () => { site = { ...site, rainDays: Number(rain.value) }; rain.parentElement!.querySelector(".v")!.textContent = `${rain.value}일`; rebuild(); });

  const p = $("#params");
  for (const m of PARAM_META) {
    const l = document.createElement("label");
    l.className = "range";
    l.innerHTML = `<span>${m.label}</span><span class="v">${params[m.key]}${m.unit}</span>`;
    const inp = document.createElement("input");
    inp.type = "range"; inp.min = String(m.min); inp.max = String(m.max); inp.step = String(m.step); inp.value = String(params[m.key]);
    inp.addEventListener("input", () => { params = { ...params, [m.key]: Number(inp.value) }; (l.querySelector(".v") as HTMLElement).textContent = `${inp.value}${m.unit}`; rebuild(); });
    l.appendChild(inp);
    p.appendChild(l);
  }
  const tt = $("#trade-table");
  for (const r of TRADE_RULES) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.label}</td><td>${TRADE_LABEL[r.trade]}</td>`;
    tt.appendChild(tr);
  }
}

// 이벤트
dayInput.addEventListener("input", () => { day = Number(dayInput.value); playing = false; playBtn.textContent = "▶"; update(); });
playBtn.addEventListener("click", () => {
  if (!sched) return;
  if (day >= sched.totalDays) day = 0;
  playing = !playing;
  playBtn.textContent = playing ? "❚❚" : "▶";
  lastT = performance.now();
});
ghostChk.addEventListener("change", update);
$("#model-select").addEventListener("change", (e) => openUrl((e.target as HTMLSelectElement).value));
$<HTMLInputElement>("#file-input").addEventListener("change", async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 100 * 1024 * 1024) { setStatus("100MB 이하 파일만 엽니다."); return; }
  await openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
});
viewer.onHover = (id) => {
  const info = $("#hover-info");
  if (id == null || !model || !sched) { info.textContent = ""; return; }
  const r = rowById().get(id);
  const es = sched.byElement.get(id);
  if (!r) { info.textContent = ""; return; }
  const t = es ? sched.tasks.find((x) => x.id === es.task) : null;
  const cal = sched.calendar;
  info.textContent = `${r.ifcClass}${r.predefinedType ? " · " + r.predefinedType : ""}\n${r.name ?? ""}\n${r.storeyName}${t ? `\n${t.label} · ${md(cal.date(startDay(es!.start)))}~${md(cal.date(endDay(es!.end)))}${t.critical ? " · 주공정" : ""}` : ""}`;
};

function loop(now: number) {
  if (playing && sched) {
    const dt = (now - lastT) / 1000;
    day = Math.min(sched.totalDays, day + dt * Number(speedSel.value));
    if (day >= sched.totalDays) { playing = false; playBtn.textContent = "▶"; }
    update();
  }
  lastT = now;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

initControls();
openUrl($<HTMLSelectElement>("#model-select").value);
