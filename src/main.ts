import { loadIfc, type LoadedModel } from "./ifc";
import { buildSchedule, classify, finishSpread, DEFAULT_PARAMS, PARAM_META, TRADE_LABEL, TRADE_RULES, type Params, type Schedule, type Site, type Task, type Trade } from "./schedule";
import { Viewer, type ElementState } from "./viewer";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

// ── 모델 목록 ─────────────────────────────────────────────
interface ModelEntry { url: string; name: string; source: string }
const MODELS: ModelEntry[] = [
  { url: "/models/villa-savoye.ifc", name: "빌라 사보아 (단순화 모델)",
    source: "르 코르뷔지에, 빌라 사보아(1931, 푸아시). 기둥 간격 4.75m와 25개 기둥, 전체 크기 약 21.5 × 19m를 근거로 이 도구에서 직접 만든 단순화 모델이다. 높이와 벽의 자리는 근삿값이며 실측 도면이 아니다." },
  { url: "/models/duplex.ifc", name: "Duplex Apartment",
    source: `BSI (2020) “Duplex Apartment Test Files,” buildingSMART International. CC BY 4.0. <a href="https://github.com/buildingsmart-community/Community-Sample-Test-Files" target="_blank" rel="noopener">저장소</a>` },
  { url: "/models/fzk-haus.ifc", name: "FZK-Haus", source: "AC20-FZK-Haus, Karlsruhe Institute of Technology (KIT)" },
];

// ── 단계 ─────────────────────────────────────────────────
const STEPS = [
  { title: "모델에는 무엇이 들어 있나", lead: "IFC 파일은 건물을 부재 하나하나의 목록으로 담는다. 부재마다 종류와 층이 적혀 있어서, 이것을 읽으면 무엇을 어디에 짓는지 알 수 있다." },
  { title: "어떤 순서로 짓나", lead: "아래층이 있어야 위층을 올리고, 골조가 서야 창을 단다. 이런 선후 관계를 규칙으로 적어 두면 모델에서 공정표가 만들어진다." },
  { title: "언제 일하고 언제 쉬나", lead: "현장은 달력 위에서 움직인다. 쉬는 날과 비 오는 날, 콘크리트가 굳는 시간을 넣으면 같은 순서라도 준공일이 달라진다." },
  { title: "하나가 늦으면 얼마나 밀리나", lead: "여유가 없는 작업을 이은 길이 주공정이다. 주공정의 작업이 늦으면 준공이 그만큼 밀리고, 여유가 있는 작업은 그 안에서 늦어도 준공일이 그대로다." },
  { title: "지어지는 과정", lead: "도면은 완성된 건물을 보여 주고, 재생은 그 건물이 생기는 순서를 보여 준다." },
];

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const viewer = new Viewer($("#canvas"));
let model: LoadedModel | null = null;
let modelName = "";
let modelSource = "";
let trades = new Map<number, Trade>();
let sched: Schedule | null = null;
let params: Params = { ...DEFAULT_PARAMS };
let site: Site = { startDate: today(), workweek: 6, rainDays: 0 };
let delays: Record<string, number> = {};
let spread = 0;            // 공기가 달라지는 폭 (0~0.4)
let selected: string | null = null;
let step = 1;
let day = 0;
let playing = false;
let hoverTask: string | null = null;
let hoverCell: { trade?: Trade; storey?: number } | null = null;
let lastT = performance.now();

const playBtn = $<HTMLButtonElement>("#play");
const speedSel = $<HTMLSelectElement>("#speed");
const ghostChk = $<HTMLInputElement>("#ghost");
const setStatus = (s: string) => { $("#status").textContent = s; };

// 날짜 표기. t는 착공일 0시부터 센 달력일이다.
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const md = (d: Date) => `${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
const ymd = (d: Date) => `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const startDay = (t: number) => Math.floor(t + 1e-9);
const endDay = (t: number) => Math.max(0, Math.ceil(t - 1e-9) - 1);
const days = (x: number) => `${Math.round(x * 10) / 10}일`;

// ── 모델 열기 ─────────────────────────────────────────────
async function openBytes(bytes: Uint8Array, name: string, source: string) {
  try {
    setStatus(`${name} 읽는 중…`);
    const t0 = performance.now();
    const m = await loadIfc(bytes, setStatus);
    model = m; modelName = name; modelSource = source;
    trades = classify(m.rows, m.storeys);
    // 땅은 기초의 윗면에 둔다. 기초가 없으면 모델의 가장 낮은 곳
    const tops = m.rows.filter((r) => trades.get(r.expressID) === "foundation" && r.yMax != null).map((r) => r.yMax!);
    const gy = tops.length ? Math.min(Math.max(...tops), m.bbox.min.y + (m.bbox.max.y - m.bbox.min.y) * 0.3) : undefined;
    viewer.setModel(m, gy);
    delays = {}; selected = null; day = 0; setPlaying(false);
    renderModelStep();
    rebuild();
    setStatus(`${m.rows.length}개 부재 · ${Math.round(performance.now() - t0)}ms`);
  } catch (e) {
    console.error(e);
    setStatus(`열기 실패: ${(e as Error).message}`);
  }
}
async function openEntry(m: ModelEntry) {
  const res = await fetch(m.url);
  await openBytes(new Uint8Array(await res.arrayBuffer()), m.name, m.source);
}

// ── 계산과 그리기 ──────────────────────────────────────────
function rebuild() {
  if (!model) return;
  sched = buildSchedule(model.rows, model.storeys, params, site, delays);
  if (selected && !sched.tasks.some((t) => t.id === selected)) selected = null;
  day = Math.min(day, sched.totalDays);
  renderKpi();
  renderGantt();
  renderRules();
  renderCalFacts();
  renderSpread();
  renderDelay();
  renderStoreyBars();
  update();
}

function stateAt(id: number): ElementState {
  const es = sched!.byElement.get(id);
  if (!es) return "done";
  if (day < es.start) return "hidden";
  if (day < es.end) return "active";
  if (day < es.curingEnd) return "curing";
  return "done";
}

function paint() {
  if (!model || !sched) return;
  viewer.showGhost = ghostChk.checked;
  if (step === 1) {
    const rowOf = new Map(model.rows.map((r) => [r.expressID, r]));
    const h = hoverCell;
    viewer.apply(() => "done", h ? (id) => {
      const r = rowOf.get(id);
      return !!r && (h.trade == null || trades.get(id) === h.trade) && (h.storey == null || r.storeyIndex === h.storey);
    } : null);
  } else {
    const ht = hoverTask;
    viewer.apply(stateAt, ht ? (id) => sched!.byElement.get(id)?.task === ht : null);
  }
}

function update() {
  if (!model || !sched) return;
  const cal = sched.calendar;
  paint();
  const done = day >= sched.totalDays;
  const k = done ? endDay(sched.totalDays) : startDay(day);
  const d = cal.date(k);
  const cur = sched.tasks.filter((t) => day >= t.start && day < t.end);
  const kind = cal.kind(k);
  const names = cur.map((t) => t.label).join(" · ");
  const phase = done ? "준공" : kind === "off" ? `쉬는 날${names ? " · " + names : ""}`
    : kind === "rain" ? `비 · 외부 작업 쉼${names ? " · " + names : ""}` : names || "양생 대기";
  $("#day-label").textContent = `${ymd(d)} (${DOW[d.getUTCDay()]}) · ${k + 1}일째 / ${Math.ceil(sched.totalDays)}일`;
  $("#phase-label").textContent = phase;
  $("#gantt-body").style.setProperty("--p", String(day / sched.totalDays));
  $("#axis").style.setProperty("--p", String(day / sched.totalDays));
  const curIds = new Set(cur.map((t) => t.id));
  document.querySelectorAll<HTMLElement>(".g-bar").forEach((b) => b.classList.toggle("cur", curIds.has(b.dataset.task!)));
  if (step === 5) {
    $("#now-big").innerHTML = `<b>${ymd(d)}</b><span>${DOW[d.getUTCDay()]}요일 · ${k + 1}일째</span><em>${phase}</em>`;
    updateStoreyBars();
  }
}

function renderKpi() {
  if (!model || !sched) return;
  const box = $("#kpi");
  if (step === 1) {
    const used = new Set(trades.values());
    box.innerHTML = kpi("부재", `${model.rows.length}`, "개") + kpi("층", `${model.storeys.length}`, "개") + kpi("공종", `${used.size}`, "가지");
    return;
  }
  const cal = sched.calendar;
  const slip = sched.totalDays - sched.baseTotalDays;
  const crit = sched.tasks.filter((t) => t.critical).length;
  box.innerHTML = kpi("준공", md(cal.date(endDay(sched.totalDays))), `${cal.date(endDay(sched.totalDays)).getUTCFullYear()}`)
    + kpi("기간", `${Math.ceil(sched.totalDays)}`, "일")
    + kpi("주공정", `${crit}`, `/ ${sched.tasks.length} 작업`)
    + (slip > 0.01 ? kpi("지연", `+${Math.round(slip * 10) / 10}`, "일", true) : "");
}
const kpi = (label: string, value: string, unit: string, accent = false) =>
  `<div class="k${accent ? " accent" : ""}"><span>${label}</span><b>${value}</b><small>${unit}</small></div>`;

// ── 01 모델 읽기 ───────────────────────────────────────────
function renderModelStep() {
  if (!model) return;
  const m = model;
  $("#facts").innerHTML = `<dt>모델</dt><dd>${modelName}</dd><dt>형식</dt><dd>${m.schema}</dd><dt>부재</dt><dd>${m.rows.length}개</dd><dt>층</dt><dd>${m.storeys.map((s) => s.name).join(" · ")}</dd>`;
  // 층 × 공종 표
  const order = Object.keys(TRADE_LABEL) as Trade[];
  const count = new Map<string, number>();
  for (const r of m.rows) { const key = `${r.storeyIndex}|${trades.get(r.expressID)}`; count.set(key, (count.get(key) ?? 0) + 1); }
  const cols = order.filter((t) => [...count.keys()].some((key) => key.endsWith(`|${t}`)));
  const storeyIdx = [...m.storeys.map((_, i) => i).reverse(), ...(m.rows.some((r) => r.storeyIndex < 0) ? [-1] : [])];
  const tbl = $("#matrix");
  tbl.innerHTML = "";
  const head = el("tr");
  head.append(el("th"));
  for (const t of cols) { const th = el("th", "h", TRADE_LABEL[t].replace("골조·", "").replace("·경사로", "").replace("·창호", "")); hoverable(th, { trade: t }); head.append(th); }
  tbl.append(head);
  for (const i of storeyIdx) {
    const tr = el("tr");
    const th = el("th", "s", i >= 0 ? m.storeys[i].name : "층 미상");
    hoverable(th, { storey: i });
    tr.append(th);
    for (const t of cols) {
      const n = count.get(`${i}|${t}`) ?? 0;
      const td = el("td", n ? "" : "z", n ? String(n) : "·");
      if (n) hoverable(td, { trade: t, storey: i });
      tr.append(td);
    }
    tbl.append(tr);
  }
  const tt = $("#trade-table");
  tt.innerHTML = "";
  for (const r of TRADE_RULES) tt.append(el("tr", "", `<td>${r.label}</td><td>${TRADE_LABEL[r.trade]}</td>`));
  const skipped = Object.entries(m.skipped).map(([k, v]) => `${k.replace(/^IFC/, "Ifc")} ${v}`).join(", ");
  $("#unclassified").textContent = skipped ? `공간, 개구부, 가구처럼 짓는 순서가 없는 것은 뺀다: ${skipped}` : "없음";
  $("#source").innerHTML = modelSource || "직접 연 파일";
}
function hoverable(node: HTMLElement, cell: { trade?: Trade; storey?: number }) {
  node.classList.add("hv");
  node.addEventListener("pointerenter", () => { hoverCell = cell; node.classList.add("on"); paint(); });
  node.addEventListener("pointerleave", () => { hoverCell = null; node.classList.remove("on"); paint(); });
}

// ── 02 순서 ───────────────────────────────────────────────
function renderRules() {
  const ol = $("#rule-list");
  ol.innerHTML = "";
  for (const s of sched?.rulesText ?? []) ol.append(el("li", "", s));
  renderGraph();
}

/** 작업을 점으로, 선후를 선으로 그린다. 위에서 아래로 진행한다. */
function renderGraph() {
  const box = $("#graph");
  if (!sched) { box.innerHTML = ""; return; }
  const cal = sched.calendar;
  const byId = new Map(sched.tasks.map((t) => [t.id, t]));
  const rank = new Map<string, number>();
  for (const t of sched.tasks.slice().sort((a, b) => a.baseStart - b.baseStart)) rank.set(t.id, Math.max(-1, ...t.preds.map((p) => rank.get(p) ?? -1)) + 1);
  const rows: Task[][] = [];
  for (const t of sched.tasks) (rows[rank.get(t.id)!] ??= []).push(t);
  for (const r of rows) r.sort((a, b) => a.storeyIndex - b.storeyIndex);
  const W = 352, NW = 108, NH = 34, GAP = 20;
  const pos = new Map<string, { x: number; y: number }>();
  rows.forEach((r, i) => r.forEach((t, j) => pos.set(t.id, { x: (W * (j + 0.5)) / r.length, y: i * (NH + GAP) + NH / 2 + 1 })));
  const H = rows.length * (NH + GAP) - GAP + 2;
  const driving = (p: Task, t: Task) => p.critical && t.critical && Math.abs(cal.snap(p.end + p.curing, t.outdoor) - t.start) < 1e-6;
  let edges = "", nodes = "";
  for (const t of sched.tasks) for (const pid of t.preds) {
    const p = byId.get(pid)!, a = pos.get(pid)!, b = pos.get(t.id)!;
    const y0 = a.y + NH / 2, y1 = b.y - NH / 2, ym = (y0 + y1) / 2;
    edges += `<path class="${driving(p, t) ? "crit" : ""}" d="M${a.x},${y0} C${a.x},${ym} ${b.x},${ym} ${b.x},${y1}"/>`;
  }
  for (const t of sched.tasks) {
    const { x, y } = pos.get(t.id)!;
    const w = Math.min(NW, W / rows[rank.get(t.id)!].length - 8);
    const storey = t.storeyIndex >= 0 && model ? model.storeys[t.storeyIndex].name : "";
    const name = (storey && t.label.startsWith(storey) ? t.label.slice(storey.length).trim() : t.label);
    nodes += `<g class="n${t.critical ? " crit" : ""}${t.id === selected ? " sel" : ""}" data-task="${t.id}"><rect x="${x - w / 2}" y="${y - NH / 2}" width="${w}" height="${NH}"/>` +
      (storey && name !== t.label ? `<text class="s" x="${x}" y="${y - 3}">${storey}</text><text x="${x}" y="${y + 10}">${name}</text>` : `<text x="${x}" y="${y + 4}">${name}</text>`) + `</g>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="작업의 선후 관계">${edges}${nodes}</svg>`;
  box.querySelectorAll<SVGGElement>("g.n").forEach((g) => {
    const id = g.dataset.task!;
    g.addEventListener("pointerenter", () => { hoverTask = id; paint(); });
    g.addEventListener("pointerleave", () => { hoverTask = null; paint(); });
    g.addEventListener("click", () => { selected = id; day = byId.get(id)!.start; setPlaying(false); renderGantt(); renderGraph(); renderDetail(); update(); });
  });
}

// ── 03 현장 조건 ───────────────────────────────────────────
function renderCalFacts() {
  if (!sched) return;
  const cal = sched.calendar;
  const n = Math.ceil(sched.totalDays);
  let off = 0, rain = 0;
  for (let k = 0; k < n; k++) { const v = cal.kind(k); if (v === "off") off++; else if (v === "rain") rain++; }
  const work = sched.tasks.reduce((a, t) => a + t.duration + t.delay, 0);
  $("#cal-facts").innerHTML =
    `<dt>기간</dt><dd>${ymd(cal.date(0))} ~ ${ymd(cal.date(endDay(sched.totalDays)))}</dd>` +
    `<dt>달력일</dt><dd>${n}일 가운데 쉬는 날 ${off}일, 비 ${rain}일</dd>` +
    `<dt>작업일</dt><dd>작업 ${sched.tasks.length}개의 공기를 더하면 ${work}일</dd>`;
}

/** 공기의 폭을 넣었을 때 준공일이 떨어지는 범위 */
function renderSpread() {
  const box = $("#spread");
  if (!model || !sched) return;
  if (spread <= 0) { box.innerHTML = `<p class="note">공기는 계획대로 되지 않는다. 폭을 넣으면 준공일이 움직이는 범위를 본다.</p>`; return; }
  const cal = sched.calendar;
  const RUNS = 400;
  const totals = finishSpread(model.rows, model.storeys, params, site, delays, spread, RUNS);
  const q = (f: number) => totals[Math.min(RUNS - 1, Math.floor(f * RUNS))];
  const within = totals.filter((t) => t <= sched!.totalDays + 1e-6).length / RUNS;
  const d0 = endDay(totals[0]), d1 = endDay(totals[RUNS - 1]);
  const bins = new Array(d1 - d0 + 1).fill(0);
  for (const t of totals) bins[endDay(t) - d0]++;
  const peak = Math.max(...bins), W = 352, H = 64, bw = W / bins.length, plan = endDay(sched.totalDays) - d0;
  const bars = bins.map((c, i) => `<rect class="${i === plan ? "plan" : ""}" x="${i * bw + 0.5}" y="${H - (c / peak) * H}" width="${Math.max(1, bw - 1)}" height="${(c / peak) * H}"/>`).join("");
  box.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="준공일의 분포">${bars}</svg>` +
    `<div class="axis2"><span>${md(cal.date(d0))}</span><span>${md(cal.date(d1))}</span></div>` +
    `<dl class="facts">` +
    `<dt>이르면</dt><dd>${ymd(cal.date(endDay(q(0.1))))} <small>열 번 가운데 한 번</small></dd>` +
    `<dt>가운데</dt><dd>${ymd(cal.date(endDay(q(0.5))))}</dd>` +
    `<dt>늦으면</dt><dd><b class="accent">${ymd(cal.date(endDay(q(0.9))))}</b> <small>열 번 가운데 한 번</small></dd>` +
    `<dt>계획</dt><dd>${ymd(cal.date(endDay(sched.totalDays)))} 안에 끝나는 경우 ${Math.round(within * 100)}%</dd>` +
    `</dl>` +
    `<p class="note">작업마다 공기를 ±${Math.round(spread * 100)}% 안에서 고르게 흔들어 ${RUNS}번 계산했다. 주황 막대가 계획 준공일이다. 실제 공기의 분포를 아는 것이 아니라, 넣은 폭만큼 흔들면 준공일이 얼마나 움직이는지를 본다.</p>`;
}

// ── 04 지연 ───────────────────────────────────────────────
function renderDelay() {
  if (!sched) return;
  const cal = sched.calendar;
  const slip = sched.totalDays - sched.baseTotalDays;
  const moved = sched.tasks.filter((t) => t.start - t.baseStart > 0.01).length;
  const any = Object.keys(delays).length > 0;
  $("#delay-summary").innerHTML = !any
    ? `<p class="big muted">지연을 넣지 않았다</p><p class="note">공정표에서 작업을 누르고 지연 일수를 넣는다.</p>`
    : `<p class="big${slip > 0.01 ? " accent" : ""}">${slip > 0.01 ? `준공이 ${days(slip)} 밀린다` : "준공일은 그대로다"}</p>` +
      `<p class="note">${ymd(cal.date(endDay(sched.baseTotalDays)))} → ${ymd(cal.date(endDay(sched.totalDays)))} · 시작이 늦어진 작업 ${moved}개</p>`;
  const ul = $("#delay-list");
  ul.innerHTML = "";
  for (const t of sched.tasks.filter((x) => x.delay > 0)) {
    const li = el("li", "", `<span>${t.label}</span><b>+${t.delay}일</b>`);
    const x = el("button", "", "지우기");
    x.type = "button";
    x.addEventListener("click", () => { delete delays[t.id]; rebuild(); });
    li.append(x);
    ul.append(li);
  }
  if (!any) ul.append(el("li", "empty", "없음"));
  renderDetail();
}

function renderDetail() {
  const box = $("#task-detail");
  const t: Task | undefined = sched?.tasks.find((x) => x.id === selected);
  if (!sched || !t) { box.innerHTML = `<p class="note">고른 작업이 없다.</p>`; return; }
  const cal = sched.calendar;
  const shift = t.start - t.baseStart;
  box.innerHTML =
    `<h4>${t.label}</h4>` +
    `<dl class="facts">` +
    `<dt>기간</dt><dd>${md(cal.date(startDay(t.start)))} ~ ${md(cal.date(endDay(t.end)))} · 작업일 ${t.duration + t.delay}일</dd>` +
    `<dt>공종</dt><dd>${TRADE_LABEL[t.trade]} · ${t.outdoor ? "외부 작업" : "실내 작업"} · 부재 ${t.elements.length}개</dd>` +
    `<dt>여유</dt><dd>${t.critical ? `<b class="accent">${t.float < 0.01 ? "없음 · 주공정" : "주공정"}</b>${t.float < 0.01 ? "" : ` · 쉬는 날에 걸려 작업일로 ${days(t.float)}의 틈이 있다`}` : `작업일로 ${days(t.float)}까지 늦어도 준공일은 그대로다`}</dd>` +
    (shift > 0.01 ? `<dt>밀림</dt><dd>앞 작업의 지연으로 시작이 ${days(shift)} 늦어졌다</dd>` : "") +
    `</dl>` +
    `<label class="range delay"><span>이 작업의 지연</span><span class="v">${t.delay}일</span><input type="range" min="0" max="20" step="1" value="${t.delay}" /></label>`;
  const inp = box.querySelector("input")!;
  // 끄는 동안에는 이 입력 칸을 다시 만들지 않는다
  inp.addEventListener("input", () => {
    const v = Number(inp.value);
    if (v > 0) delays[t.id] = v; else delete delays[t.id];
    box.querySelector(".v")!.textContent = `${v}일`;
    sched = buildSchedule(model!.rows, model!.storeys, params, site, delays);
    renderKpi(); renderGantt(); renderGraph(); renderCalFacts(); update();
  });
  inp.addEventListener("change", () => rebuild());
}

// ── 05 재생 ───────────────────────────────────────────────
function renderStoreyBars() {
  if (!model) return;
  const box = $("#storey-bars");
  box.innerHTML = "";
  const idx = [...model.storeys.map((_, i) => i).reverse(), ...(model.rows.some((r) => r.storeyIndex < 0) ? [-1] : [])];
  for (const i of idx) {
    const row = el("div", "sb", `<span>${i >= 0 ? model.storeys[i].name : "층 미상"}</span><div class="bar"><i></i></div><b></b>`);
    row.dataset.storey = String(i);
    box.append(row);
  }
  const all = el("div", "sb total", `<span>전체</span><div class="bar"><i></i></div><b></b>`);
  all.dataset.storey = "all";
  box.append(all);
  updateStoreyBars();
}
function updateStoreyBars() {
  if (!model || !sched) return;
  const done = new Map<string, number>(), total = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  for (const r of model.rows) {
    const es = sched.byElement.get(r.expressID);
    const f = !es ? 1 : day >= es.end ? 1 : day <= es.start ? 0 : (day - es.start) / (es.end - es.start);
    for (const k of [String(r.storeyIndex), "all"]) { add(total, k, 1); add(done, k, f); }
  }
  document.querySelectorAll<HTMLElement>(".sb").forEach((row) => {
    const k = row.dataset.storey!;
    const p = (done.get(k) ?? 0) / Math.max(1, total.get(k) ?? 0);
    (row.querySelector("i") as HTMLElement).style.width = `${p * 100}%`;
    row.querySelector("b")!.textContent = `${Math.round(p * 100)}%`;
  });
}

// ── 공정표 ────────────────────────────────────────────────
function renderGantt() {
  const g = $("#gantt");
  g.innerHTML = "";
  if (!sched) return;
  const cal = sched.calendar;
  const span = sched.totalDays;
  const pc = (x: number) => `${(x / span) * 100}%`;
  for (const t of sched.tasks) {
    const label = el("div", "g-label g-row", `${t.label}<small>${t.elements.length}</small>`);
    const track = el("div", "g-track g-row");
    const title = `${t.label} · ${md(cal.date(startDay(t.start)))}~${md(cal.date(endDay(t.end)))} · ${t.critical ? "주공정" : "여유 " + days(t.float)} · 부재 ${t.elements.length}`;
    label.title = title; track.title = title;
    if (t.start - t.baseStart > 0.01 || t.end - t.baseEnd > 0.01) {
      const base = el("div", "g-base");
      base.style.left = pc(t.baseStart);
      base.style.width = `max(2px, ${pc(t.baseEnd - t.baseStart)})`;
      track.append(base);
    }
    if (!t.critical) {
      const fl = el("div", "g-float");
      fl.style.left = pc(t.end);
      fl.style.width = pc(Math.max(0, t.lateEnd - t.end));
      track.append(fl);
    }
    if (t.curing > 0) {
      const cu = el("div", "g-cure");
      cu.style.left = pc(t.end);
      cu.style.width = pc(Math.min(t.curing, span - t.end));
      track.append(cu);
    }
    const bar = el("div", "g-bar" + (t.critical ? " crit" : ""));
    bar.dataset.task = t.id;
    bar.style.left = pc(t.start);
    bar.style.width = `max(2px, ${pc(t.end - t.start)})`;
    if (t.delay > 0) {
      const dl = el("i", "g-delay");
      dl.style.width = `${(t.delay / (t.duration + t.delay)) * 100}%`;
      bar.append(dl);
    }
    track.append(bar);
    for (const node of [label, track]) {
      node.classList.toggle("sel", t.id === selected);
      node.addEventListener("pointerenter", () => { hoverTask = t.id; label.classList.add("hover"); track.classList.add("hover"); paint(); });
      node.addEventListener("pointerleave", () => { hoverTask = null; label.classList.remove("hover"); track.classList.remove("hover"); paint(); });
      node.addEventListener("click", () => {
        selected = t.id; day = t.start; setPlaying(false);
        document.querySelectorAll(".g-row").forEach((r) => r.classList.remove("sel"));
        label.classList.add("sel"); track.classList.add("sel");
        renderDetail(); update();
      });
    }
    g.append(label, track);
  }
  // 쉬는 날
  const shade = $("#shade");
  shade.innerHTML = "";
  const n = Math.ceil(span);
  for (let k = 0; k < n; k++) {
    const v = cal.kind(k);
    if (v === "work") continue;
    const s = el("i", v);
    s.style.left = pc(k);
    s.style.width = pc(Math.min(1, span - k));
    shade.append(s);
  }
  // 날짜 눈금
  const ticks = $("#axis-ticks");
  ticks.innerHTML = "";
  let lastLabel = -99;
  for (let k = 0; k <= n; k++) {
    const d = cal.date(k);
    const first = d.getUTCDate() === 1;
    const monday = d.getUTCDay() === 1;
    if (k !== 0 && !first && !monday) continue;
    const tk = el("i", first || k === 0 ? "major" : "");
    tk.style.left = pc(Math.min(k, span));
    const want = k === 0 ? md(d) : first ? `${d.getUTCMonth() + 1}월` : n <= 120 ? md(d) : "";
    if (want && (k - lastLabel) / n > 0.045) { tk.textContent = want; lastLabel = k; }
    ticks.append(tk);
  }
}

// ── 조정 칸: 한 번만 만든다 (값이 바뀔 때 다시 만들면 끌던 손잡이가 끊긴다) ──
function initControls() {
  const sel = $<HTMLSelectElement>("#model-select");
  MODELS.forEach((m, i) => { const o = el("option", "", m.name); o.value = String(i); sel.append(o); });
  sel.addEventListener("change", () => openEntry(MODELS[Number(sel.value)]));

  const s = $("#site");
  s.innerHTML =
    `<label><span>착공일</span><input id="start-date" type="date" value="${site.startDate}" /></label>` +
    `<label><span>일하는 요일</span><select id="workweek"><option value="5">주 5일 (토·일 쉼)</option><option value="6" selected>주 6일 (일요일 쉼)</option><option value="7">쉬는 날 없음</option></select></label>` +
    `<label class="range"><span>비로 쉬는 날 (한 달)</span><span class="v">${site.rainDays}일</span><input id="rain" type="range" min="0" max="12" step="1" value="${site.rainDays}" /></label>`;
  $<HTMLInputElement>("#start-date").addEventListener("change", (e) => {
    const v = (e.target as HTMLInputElement).value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { site = { ...site, startDate: v }; rebuild(); }
  });
  $<HTMLSelectElement>("#workweek").addEventListener("change", (e) => { site = { ...site, workweek: Number((e.target as HTMLSelectElement).value) as Site["workweek"] }; rebuild(); });
  const rain = $<HTMLInputElement>("#rain");
  rain.addEventListener("input", () => { site = { ...site, rainDays: Number(rain.value) }; rain.parentElement!.querySelector(".v")!.textContent = `${rain.value}일`; rebuild(); });

  const slider = (m: (typeof PARAM_META)[number]) => {
    const l = el("label", "range", `<span>${m.label}</span><span class="v">${params[m.key]}${m.unit}</span>`);
    const inp = el("input");
    inp.type = "range"; inp.min = String(m.min); inp.max = String(m.max); inp.step = String(m.step); inp.value = String(params[m.key]);
    inp.addEventListener("input", () => { params = { ...params, [m.key]: Number(inp.value) }; l.querySelector(".v")!.textContent = `${inp.value}${m.unit}`; rebuild(); });
    l.append(inp);
    return l;
  };
  const sp = el("label", "range", `<span>공기가 달라지는 폭</span><span class="v">±0%</span>`);
  const spInp = el("input");
  spInp.type = "range"; spInp.min = "0"; spInp.max = "40"; spInp.step = "5"; spInp.value = "0"; spInp.id = "spread-input";
  spInp.addEventListener("input", () => { spread = Number(spInp.value) / 100; sp.querySelector(".v")!.textContent = `±${spInp.value}%`; renderSpread(); });
  sp.append(spInp);
  $("#spread-ctl").append(sp);
  // 양생은 현장 조건(03), 나머지 공기와 외피 착수 규칙은 순서(02)에 둔다
  for (const m of PARAM_META) (m.key === "curingDays" ? s : $("#params")).append(slider(m));
}

// ── 단계 전환 ─────────────────────────────────────────────
function setStep(n: number) {
  step = Math.max(1, Math.min(STEPS.length, n));
  document.body.dataset.step = String(step);
  document.querySelectorAll<HTMLElement>("#steps button").forEach((b) => b.classList.toggle("on", Number(b.dataset.step) === step));
  document.querySelectorAll<HTMLElement>(".step").forEach((sec) => { sec.hidden = Number(sec.dataset.step) !== step; });
  $("#s-no").textContent = `${String(step).padStart(2, "0")} / ${String(STEPS.length).padStart(2, "0")}`;
  $("#s-title").textContent = STEPS[step - 1].title;
  $("#s-lead").textContent = STEPS[step - 1].lead;
  $<HTMLButtonElement>("#prev-step").disabled = step === 1;
  const next = $<HTMLButtonElement>("#next-step");
  next.textContent = step === STEPS.length ? "처음으로 ↺" : `${String(step + 1).padStart(2, "0")} ${["", "순서", "현장 조건", "지연", "재생"][step]} →`;
  if (step === 1) setPlaying(false);
  hoverCell = null; hoverTask = null;
  $("#panel").scrollTop = 0;
  if (location.hash !== `#${step}`) history.replaceState(null, "", `#${step}`);
  renderKpi();
  update();
}
function setPlaying(v: boolean) {
  playing = v;
  playBtn.textContent = playing ? "❚❚" : "▶";
  lastT = performance.now();
}

// ── 이벤트 ───────────────────────────────────────────────
document.querySelectorAll<HTMLElement>("#steps button").forEach((b) => b.addEventListener("click", () => setStep(Number(b.dataset.step))));
$("#prev-step").addEventListener("click", () => setStep(step - 1));
$("#next-step").addEventListener("click", () => setStep(step === STEPS.length ? 1 : step + 1));
playBtn.addEventListener("click", () => {
  if (!sched) return;
  if (day >= sched.totalDays) day = 0;
  setPlaying(!playing);
});
ghostChk.addEventListener("change", update);
$("#reset-view").addEventListener("click", () => viewer.resetView());
$<HTMLInputElement>("#file-input").addEventListener("change", async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 100 * 1024 * 1024) { setStatus("100MB 이하 파일만 연다."); return; }
  await openBytes(new Uint8Array(await f.arrayBuffer()), f.name, "");
});

// 날짜 눈금을 끌어 시각을 옮긴다
const axis = $("#axis");
const scrub = (e: PointerEvent) => {
  if (!sched) return;
  const r = $("#axis-ticks").getBoundingClientRect();
  day = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * sched.totalDays;
  setPlaying(false);
  update();
};
axis.addEventListener("pointerdown", (e) => { axis.setPointerCapture(e.pointerId); scrub(e); });
axis.addEventListener("pointermove", (e) => { if (axis.hasPointerCapture(e.pointerId)) scrub(e); });

document.addEventListener("keydown", (e) => {
  if (!sched || step === 1 || (e.target as HTMLElement).closest("input, select, textarea, button")) return;
  if (e.key === " ") { e.preventDefault(); playBtn.click(); }
  else if (e.key === "ArrowRight") { day = Math.min(sched.totalDays, Math.floor(day) + 1); setPlaying(false); update(); }
  else if (e.key === "ArrowLeft") { day = Math.max(0, Math.ceil(day) - 1); setPlaying(false); update(); }
});

viewer.onHover = (id) => {
  const info = $("#hover-info");
  if (id == null || !model || !sched) { info.textContent = ""; return; }
  const r = model.rows.find((x) => x.expressID === id);
  if (!r) { info.textContent = ""; return; }
  const es = sched.byElement.get(id);
  const t = es ? sched.tasks.find((x) => x.id === es.task) : null;
  const cal = sched.calendar;
  const cls = r.ifcClass.replace(/^IFC/, "Ifc");
  info.textContent = `${r.name || cls}\n${cls} · ${r.storeyName} · ${TRADE_LABEL[trades.get(id)!]}` +
    (t && step > 1 ? `\n${t.label} · ${md(cal.date(startDay(es!.start)))}~${md(cal.date(endDay(es!.end)))}${t.critical ? " · 주공정" : ""}` : "");
};

// 내보내기
const download = (href: string, name: string) => { const a = el("a"); a.href = href; a.download = name; a.click(); };
$("#save-png").addEventListener("click", () => download(viewer.snapshot(), `sequence_${iso(sched!.calendar.date(startDay(Math.min(day, sched!.totalDays - 1e-6))))}.png`));
$("#save-csv").addEventListener("click", () => {
  if (!sched) return;
  const cal = sched.calendar;
  const head = ["작업", "공종", "시작", "종료", "작업일", "지연(작업일)", "여유(작업일)", "주공정", "부재 수"];
  const lines = sched.tasks.map((t) => [t.label, TRADE_LABEL[t.trade], iso(cal.date(startDay(t.start))), iso(cal.date(endDay(t.end))), t.duration + t.delay, t.delay, Math.round(t.float * 10) / 10, t.critical ? "예" : "", t.elements.length]);
  const csv = [head, ...lines].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  download(URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })), "schedule.csv");
});

function loop(now: number) {
  if (playing && sched) {
    const dt = (now - lastT) / 1000;
    day = Math.min(sched.totalDays, day + dt * Number(speedSel.value));
    if (day >= sched.totalDays) setPlaying(false);
    update();
  }
  lastT = now;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// 그림을 뽑거나 확인할 때 쓰는 손잡이
(window as any).sim = {
  setStep, setDay: (d: number) => { day = Math.max(0, Math.min(sched?.totalDays ?? 0, d)); setPlaying(false); update(); },
  select: (id: string) => { selected = id; renderDetail(); renderGantt(); update(); },
  setDelay: (id: string, v: number) => { if (v > 0) delays[id] = v; else delete delays[id]; rebuild(); },
  setSite: (s: Partial<Site>) => {
    site = { ...site, ...s };
    // 조정 칸도 같은 값을 보여 준다
    $<HTMLInputElement>("#start-date").value = site.startDate;
    $<HTMLSelectElement>("#workweek").value = String(site.workweek);
    const rain = $<HTMLInputElement>("#rain");
    rain.value = String(site.rainDays);
    rain.parentElement!.querySelector(".v")!.textContent = `${site.rainDays}일`;
    rebuild();
  },
  setSpread: (v: number) => { spread = v; const i = $<HTMLInputElement>("#spread-input"); i.value = String(v * 100); i.parentElement!.querySelector(".v")!.textContent = `±${Math.round(v * 100)}%`; renderSpread(); },
  hover: (c: typeof hoverCell) => { hoverCell = c; paint(); },
  get state() { return { step, day, total: sched?.totalDays, base: sched?.baseTotalDays, tasks: sched?.tasks.map((t) => ({ id: t.id, label: t.label, start: t.start, end: t.end, float: t.float, critical: t.critical, n: t.elements.length })) }; },
  viewer,
};

initControls();
setStep(Number(location.hash.slice(1)) || 1);
openEntry(MODELS[0]);
