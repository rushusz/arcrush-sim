// 규칙 기반 공정 생성: 층 × 부재 종류 → 공종(trade) → 작업(task) → 선후행 → 달력 위의 전진·후진 계산(CPM) → 요소별 start/end.
// 시간 t는 착공일 0시부터 센 달력일이다. 작업 공기는 작업일로 세고, 양생은 달력일로 센다.
// 값은 '개념' 수준의 기본값이며 UI에서 바꿀 수 있다. 수량·생산성 산출을 거친 공기가 아니다.
import type { ElementRow, Storey } from "./ifc";

export type Trade = "foundation" | "vertical" | "horizontal" | "stair" | "roof" | "envelope" | "finish" | "misc";

export const TRADE_LABEL: Record<Trade, string> = {
  foundation: "기초",
  vertical: "골조·수직재",
  horizontal: "골조·수평재",
  stair: "계단·경사로",
  roof: "지붕",
  envelope: "외피·창호",
  finish: "마감",
  misc: "기타",
};

// 비가 오면 멈추는 공종(외부 작업). 마감과 기타는 실내 작업으로 본다.
export const OUTDOOR: Record<Trade, boolean> = {
  foundation: true, vertical: true, horizontal: true, stair: true, roof: true, envelope: true, finish: false, misc: false,
};

// 공종 매핑 규칙 (순서대로 첫 일치)
// onFloor: 최상층의 슬래브가 그 층 벽의 아래쪽에 깔려 있는가. 그렇다면 지붕이 아니라 벽보다 먼저 치는 바닥이다.
export interface RuleCtx { topIndex: number; onFloor: (r: ElementRow) => boolean }
export interface TradeRule { match: (r: ElementRow, ctx: RuleCtx) => boolean; trade: Trade; label: string }
export const TRADE_RULES: TradeRule[] = [
  { label: "IfcFooting · IfcPile", trade: "foundation", match: (r) => /^IFC(FOOTING|PILE)$/.test(r.ifcClass) },
  { label: "IfcRoof · IfcSlab(ROOF) · 최상층 벽 위의 IfcSlab/IfcMember", trade: "roof",
    match: (r, c) => r.ifcClass === "IFCROOF" || (r.storeyIndex === c.topIndex && r.ifcClass === "IFCMEMBER")
      || (r.ifcClass === "IFCSLAB" && (r.predefinedType === "ROOF" || r.storeyIndex === c.topIndex) && !c.onFloor(r)) },
  { label: "IfcWall* · IfcColumn", trade: "vertical", match: (r) => /^IFC(WALL|WALLSTANDARDCASE|WALLELEMENTEDCASE|COLUMN)$/.test(r.ifcClass) },
  { label: "IfcBeam · IfcSlab · IfcMember", trade: "horizontal", match: (r) => /^IFC(BEAM|SLAB|MEMBER)$/.test(r.ifcClass) },
  { label: "IfcStair · IfcStairFlight · IfcRamp", trade: "stair", match: (r) => /^IFC(STAIR|STAIRFLIGHT|RAMP|RAMPFLIGHT)$/.test(r.ifcClass) },
  { label: "IfcWindow · IfcDoor · IfcCurtainWall · IfcPlate", trade: "envelope", match: (r) => /^IFC(WINDOW|DOOR|CURTAINWALL|PLATE)$/.test(r.ifcClass) },
  { label: "IfcCovering · IfcRailing", trade: "finish", match: (r) => /^IFC(COVERING|RAILING)$/.test(r.ifcClass) },
  { label: "그 외 IfcBuildingElement", trade: "misc", match: () => true },
];

export interface Params {
  foundationDays: number;  // 기초 전체 (작업일)
  slabDays: number;        // 층당 수평재(슬래브·보) (작업일)
  wallDays: number;        // 층당 수직재 (작업일)
  curingDays: number;      // 수평재 타설 뒤 다음 공정이 기다리는 기간 (달력일)
  roofDays: number;
  envelopeDays: number;    // 층당 창호·외피
  finishDays: number;      // 층당 마감
  envelopeLag: number;     // 골조 상부 몇 개 층이 올라간 뒤 외피 시작(0=바로 위층 골조 후)
}
export const DEFAULT_PARAMS: Params = {
  foundationDays: 10, slabDays: 4, wallDays: 3, curingDays: 3, roofDays: 6, envelopeDays: 4, finishDays: 6, envelopeLag: 1,
};
export const PARAM_META: { key: keyof Params; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: "foundationDays", label: "기초", min: 3, max: 30, step: 1, unit: "일" },
  { key: "wallDays", label: "층당 수직재", min: 1, max: 10, step: 1, unit: "일" },
  { key: "slabDays", label: "층당 수평재", min: 1, max: 10, step: 1, unit: "일" },
  { key: "curingDays", label: "수평재 양생", min: 0, max: 14, step: 1, unit: "일" },
  { key: "roofDays", label: "지붕", min: 1, max: 20, step: 1, unit: "일" },
  { key: "envelopeDays", label: "층당 외피·창호", min: 1, max: 15, step: 1, unit: "일" },
  { key: "finishDays", label: "층당 마감", min: 1, max: 30, step: 1, unit: "일" },
  { key: "envelopeLag", label: "외피 착수 지연(층)", min: 0, max: 3, step: 1, unit: "층" },
];

// ── 현장 조건: 착공일, 주간 작업일, 우천 ─────────────────────────────
export interface Site {
  startDate: string;      // yyyy-mm-dd
  workweek: 5 | 6 | 7;    // 5 = 토·일 휴무, 6 = 일요일 휴무, 7 = 휴무 없음
  rainDays: number;       // 한 달에 비로 외부 작업을 쉬는 날 수(가정). 달 안에 고르게 놓는다.
}
export type DayKind = "work" | "off" | "rain";
const MS_DAY = 86400000;
const EPS = 1e-9;

export class Calendar {
  private t0: number;
  private cache = new Map<number, DayKind>();
  site: Site;
  constructor(site: Site) {
    this.site = site;
    const [y, m, d] = site.startDate.split("-").map(Number);
    this.t0 = Date.UTC(y, (m || 1) - 1, d || 1);
  }
  /** 착공 뒤 k번째 날(0부터)의 날짜 */
  date(k: number): Date { return new Date(this.t0 + k * MS_DAY); }
  /** 외부 작업 기준의 날 종류. 실내 작업에는 'rain'이 작업일이다. */
  kind(k: number): DayKind {
    let v = this.cache.get(k);
    if (v) return v;
    const dt = this.date(k);
    const dow = dt.getUTCDay();
    const n = this.site.rainDays;
    const dom = dt.getUTCDate();
    if ((this.site.workweek <= 6 && dow === 0) || (this.site.workweek === 5 && dow === 6)) v = "off";
    else if (n > 0 && dom <= 30 && Math.floor((dom * n) / 30) !== Math.floor(((dom - 1) * n) / 30)) v = "rain";
    else v = "work";
    this.cache.set(k, v);
    return v;
  }
  isWork(k: number, outdoor: boolean): boolean {
    const v = this.kind(k);
    return v === "work" || (v === "rain" && !outdoor);
  }
  /** a와 b 사이에 들어 있는 작업일 수 */
  workBetween(a: number, b: number, outdoor: boolean): number {
    let w = 0;
    for (let k = Math.floor(a + EPS); k < b - EPS; k++) {
      if (this.isWork(k, outdoor)) w += Math.min(b, k + 1) - Math.max(a, k);
    }
    return w;
  }
  /** t 이후 처음으로 일할 수 있는 시각 */
  snap(t: number, outdoor: boolean): number {
    let k = Math.floor(t + EPS);
    if (this.isWork(k, outdoor)) return t;
    while (!this.isWork(++k, outdoor)) { /* 다음 작업일까지 */ }
    return k;
  }
  /** t에서 시작해 작업일 w일을 채운 시각 */
  advance(t: number, w: number, outdoor: boolean): number {
    if (w <= EPS) return t;
    let rem = w;
    for (let k = Math.floor(t + EPS); ; k++) {
      if (!this.isWork(k, outdoor)) continue;
      const s = Math.max(t, k);
      const avail = k + 1 - s;
      if (rem <= avail + EPS) return s + rem;
      rem -= avail;
    }
  }
  /** t에 끝나려면 늦어도 언제 시작해야 하는가 (작업일 w일) */
  retreat(t: number, w: number, outdoor: boolean): number {
    if (w <= EPS) return t;
    let rem = w;
    for (let k = Math.ceil(t - EPS) - 1; ; k--) {
      if (!this.isWork(k, outdoor)) continue;
      const e = Math.min(t, k + 1);
      const avail = e - k;
      if (rem <= avail + EPS) return e - rem;
      rem -= avail;
    }
  }
}

export interface Task {
  id: string;
  label: string;
  trade: Trade;
  outdoor: boolean;
  storeyIndex: number;      // -1 = 전체
  duration: number;         // 작업일 (지연 제외)
  delay: number;            // 사용자가 넣은 지연 (작업일)
  curing: number;           // 끝난 뒤 후속 작업이 기다리는 달력일
  preds: string[];
  start: number;            // 달력일
  end: number;
  baseStart: number;        // 지연이 없을 때
  baseEnd: number;
  float: number;            // 준공을 밀지 않고 늦출 수 있는 작업일
  lateStart: number;        // 준공을 밀지 않는 가장 늦은 시작 (달력일)
  lateEnd: number;          // 준공을 밀지 않는 가장 늦은 종료 (달력일)
  critical: boolean;
  elements: number[];       // expressID
}
export interface ElementSchedule { expressID: number; task: string; trade: Trade; start: number; end: number; curingEnd: number }
export interface Schedule {
  tasks: Task[];
  byElement: Map<number, ElementSchedule>;
  totalDays: number;        // 준공 시각(달력일)
  baseTotalDays: number;    // 지연이 없을 때의 준공 시각
  calendar: Calendar;
  rulesText: string[];
  unclassified: ElementRow[];
}

const IS_VERTICAL = /^IFC(WALL|WALLSTANDARDCASE|WALLELEMENTEDCASE|COLUMN)$/;

export function classify(rows: ElementRow[], storeys: Storey[]): Map<number, Trade> {
  const topIndex = storeys.length - 1;
  // 최상층 벽·기둥의 높이 범위. 슬래브의 가운데 높이가 이 범위의 아래쪽 절반에 있으면 바닥으로 본다.
  const walls = rows.filter((r) => r.storeyIndex === topIndex && IS_VERTICAL.test(r.ifcClass) && r.yMin != null && r.yMax != null);
  const base = Math.min(...walls.map((r) => r.yMin!));
  const top = Math.max(...walls.map((r) => r.yMax!));
  const onFloor = (r: ElementRow) => r.storeyIndex === topIndex && walls.length > 0 && r.yMin != null && r.yMax != null && (r.yMin + r.yMax) / 2 <= (base + top) / 2;
  const ctx: RuleCtx = { topIndex, onFloor };
  const out = new Map<number, Trade>();
  for (const r of rows) {
    const rule = TRADE_RULES.find((t) => t.match(r, ctx))!;
    out.set(r.expressID, rule.trade);
  }
  return out;
}

interface Times { es: Map<string, number>; ef: Map<string, number>; ls: Map<string, number>; lf: Map<string, number>; total: number }

/** 전진 계산으로 가장 이른 시작·종료를, 후진 계산으로 가장 늦은 시작을 구한다. */
function solve(order: Task[], byId: Map<string, Task>, cal: Calendar, delays: Record<string, number>, scale?: Map<string, number>): Times {
  const dur = (t: Task) => t.duration * (scale?.get(t.id) ?? 1) + Math.max(0, delays[t.id] ?? 0);
  const es = new Map<string, number>(), ef = new Map<string, number>(), ls = new Map<string, number>(), lf = new Map<string, number>();
  for (const t of order) {
    let s = 0;
    for (const p of t.preds) s = Math.max(s, ef.get(p)! + byId.get(p)!.curing);
    s = cal.snap(s, t.outdoor);
    es.set(t.id, s);
    ef.set(t.id, cal.advance(s, dur(t), t.outdoor));
  }
  const total = Math.max(0, ...ef.values());
  const succs = new Map<string, string[]>();
  for (const t of order) for (const p of t.preds) succs.set(p, [...(succs.get(p) ?? []), t.id]);
  for (let i = order.length - 1; i >= 0; i--) {
    const t = order[i];
    const f = Math.min(total, ...(succs.get(t.id) ?? []).map((s) => ls.get(s)! - t.curing));
    lf.set(t.id, f);
    ls.set(t.id, cal.retreat(f, dur(t), t.outdoor));
  }
  return { es, ef, ls, lf, total };
}

interface Graph { order: Task[]; tasks: Map<string, Task>; unclassified: ElementRow[] }

/** 모델과 규칙에서 작업과 선후 관계를 만든다 (시각은 아직 없다) */
function buildGraph(rows: ElementRow[], storeys: Storey[], p: Params): Graph {
  const trades = classify(rows, storeys);
  const n = storeys.length;
  const tasks = new Map<string, Task>();
  const mk = (id: string, label: string, trade: Trade, storeyIndex: number, duration: number, preds: string[], curing = 0) => {
    tasks.set(id, { id, label, trade, outdoor: OUTDOOR[trade], storeyIndex, duration, delay: 0, curing, preds,
      start: 0, end: 0, baseStart: 0, baseEnd: 0, float: 0, lateStart: 0, lateEnd: 0, critical: false, elements: [] });
  };
  const sName = (i: number) => (i >= 0 && i < n ? storeys[i].name : "전체");

  // 작업 노드 생성 (요소 유무와 관계없이 골격 생성 → 비어 있으면 나중에 제거)
  mk("FDN", "기초", "foundation", -1, p.foundationDays, []);
  for (let i = 0; i < n; i++) {
    const below = i === 0 ? "FDN" : `V${i - 1}`;
    mk(`H${i}`, `${sName(i)} 수평재`, "horizontal", i, p.slabDays, [below], p.curingDays);
    mk(`V${i}`, `${sName(i)} 수직재`, "vertical", i, p.wallDays, [`H${i}`]);
    mk(`S${i}`, `${sName(i)} 계단·경사로`, "stair", i, Math.max(1, Math.round(p.wallDays / 2)), [`V${i}`]);
  }
  mk("ROOF", "지붕", "roof", n - 1, p.roofDays, [n > 0 ? `V${n - 1}` : "FDN"]);
  for (let i = 0; i < n; i++) {
    const lagIdx = Math.min(i + p.envelopeLag, n - 1);
    const envPred = i + p.envelopeLag >= n ? "ROOF" : `V${lagIdx}`;
    mk(`E${i}`, `${sName(i)} 외피·창호`, "envelope", i, p.envelopeDays, [envPred]);
    mk(`F${i}`, `${sName(i)} 마감`, "finish", i, p.finishDays, [`E${i}`, "ROOF"]);
    mk(`M${i}`, `${sName(i)} 기타`, "misc", i, Math.max(1, Math.round(p.finishDays / 2)), [`V${i}`]);
  }
  mk("M-1", "층 미상 요소", "misc", -1, 2, ["ROOF"]);

  // 요소 배정
  const unclassified: ElementRow[] = [];
  for (const r of rows) {
    const t = trades.get(r.expressID)!;
    const i = r.storeyIndex;
    let id: string;
    if (t === "foundation") id = "FDN";
    else if (t === "roof") id = "ROOF";
    else if (i < 0) id = "M-1";
    else id = ({ vertical: "V", horizontal: "H", stair: "S", envelope: "E", finish: "F", misc: "M" } as Record<string, string>)[t] + i;
    const task = tasks.get(id);
    if (!task) { unclassified.push(r); continue; }
    task.elements.push(r.expressID);
    if (t === "misc") unclassified.push(r);
  }

  // 빈 작업 제거 (선행은 그 작업의 선행으로 대체)
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of [...tasks.values()]) {
      if (t.elements.length === 0) {
        for (const o of tasks.values()) {
          if (o.preds.includes(t.id)) o.preds = [...new Set(o.preds.filter((x) => x !== t.id).concat(t.preds))];
        }
        tasks.delete(t.id);
        changed = true;
      }
    }
  }

  // 위상정렬
  const order: Task[] = [];
  const indeg = new Map<string, number>();
  for (const t of tasks.values()) indeg.set(t.id, t.preds.length);
  const q = [...tasks.values()].filter((t) => indeg.get(t.id) === 0);
  while (q.length) {
    q.sort((a, b) => a.storeyIndex - b.storeyIndex);
    const t = q.shift()!;
    order.push(t);
    for (const o of tasks.values()) {
      if (o.preds.includes(t.id)) {
        indeg.set(o.id, indeg.get(o.id)! - 1);
        if (indeg.get(o.id) === 0) q.push(o);
      }
    }
  }

  return { order, tasks, unclassified };
}

/**
 * 공기의 폭: 작업마다 공기를 ±spread 안에서 고르게 흔들어 준공 시각을 여러 번 계산한다.
 * 실제 공기의 분포를 아는 것이 아니라, 넣은 폭만큼 흔들었을 때 준공일이 얼마나 움직이는지를 본다.
 * 같은 입력이면 같은 결과가 나오도록 난수의 씨앗을 고정한다. 결과는 오름차순.
 */
export function finishSpread(rows: ElementRow[], storeys: Storey[], p: Params, site: Site, delays: Record<string, number>, spread: number, runs = 400): number[] {
  const { order, tasks } = buildGraph(rows, storeys, p);
  const cal = new Calendar(site);
  let a = 0x9e3779b9;
  const rnd = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out: number[] = [];
  const scale = new Map<string, number>();
  for (let i = 0; i < runs; i++) {
    for (const t of order) scale.set(t.id, 1 + spread * (rnd() * 2 - 1));
    out.push(solve(order, tasks, cal, delays, scale).total);
  }
  return out.sort((x, y) => x - y);
}

export function buildSchedule(rows: ElementRow[], storeys: Storey[], p: Params, site: Site, delays: Record<string, number> = {}): Schedule {
  const { order, tasks, unclassified } = buildGraph(rows, storeys, p);
  const n = storeys.length;
  void n;
  // 기준 공정(지연 없음)과 현재 공정(지연 반영)
  const cal = new Calendar(site);
  const base = solve(order, tasks, cal, {});
  const cur = solve(order, tasks, cal, delays);
  order.forEach((t) => {
    t.delay = Math.max(0, delays[t.id] ?? 0);
    t.baseStart = base.es.get(t.id)!;
    t.baseEnd = base.ef.get(t.id)!;
    t.start = cur.es.get(t.id)!;
    t.end = cur.ef.get(t.id)!;
    t.lateStart = Math.max(t.start, cur.ls.get(t.id)!);
    t.lateEnd = Math.max(t.end, cur.lf.get(t.id)!);
    t.float = cal.workBetween(t.start, t.lateStart, t.outdoor);
    t.critical = t.float < 0.01;
  });
  // 주공정: 준공일을 결정하는 작업의 연쇄. 가장 늦게 끝나는 작업에서 시작해, 그 시작 시각을 결정한 선행 작업을 거슬러 올라간다.
  // 쉬는 날에 걸려 작업일 하루쯤의 틈이 생긴 작업도 이 연쇄에 들어간다.
  const stack = order.filter((t) => cur.total - t.end < 1e-6);
  const seen = new Set<string>();
  while (stack.length) {
    const t = stack.pop()!;
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    t.critical = true;
    for (const pid of t.preds) {
      const pt = tasks.get(pid)!;
      if (Math.abs(cal.snap(pt.end + pt.curing, t.outdoor) - t.start) < 1e-6) stack.push(pt);
    }
  }

  // 요소별 시각: 작업 안에서 아래에서 위로, 같은 높이는 한쪽에서 다른 쪽으로 균등 분산
  const byElement = new Map<number, ElementSchedule>();
  const rowOf = new Map(rows.map((r) => [r.expressID, r]));
  const key = (id: number) => { const r = rowOf.get(id)!; return [Math.round((r.yMin ?? 0) * 2), Math.round((r.cx ?? 0) * 2), Math.round((r.cz ?? 0) * 2), id]; };
  const byPlace = (a: number, b: number) => { const ka = key(a), kb = key(b); for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]; return 0; };
  for (const t of order) {
    const els = t.elements.slice().sort(byPlace);
    const m = Math.max(els.length, 1);
    const d = t.duration + t.delay;
    els.forEach((id, k) => {
      const s = cal.advance(t.start, (d * k) / m, t.outdoor);
      const e = cal.advance(t.start, (d * (k + 1)) / m, t.outdoor);
      byElement.set(id, { expressID: id, task: t.id, trade: t.trade, start: s, end: e, curingEnd: e + t.curing });
    });
  }

  const rulesText = [
    "기초 → 1층 수평재 → 1층 수직재 → 2층 수평재 → … → 지붕 (층마다 바닥을 치고 벽과 기둥을 세운다)",
    `수평재(슬래브·보)를 친 뒤 ${p.curingDays}일 동안 양생하고, 그 뒤에 다음 공정을 시작한다. 양생은 쉬는 날에도 진행된다`,
    `외피·창호는 그 층 위로 ${p.envelopeLag}개 층의 수직재가 끝난 뒤 시작한다 (최상층은 지붕 뒤)`,
    "마감은 그 층의 외피·창호와 지붕이 모두 끝난 뒤 시작한다",
    "비가 오는 날에는 기초·골조·지붕·외피 작업을 쉬고, 마감은 계속한다",
    "같은 작업 안의 요소는 아래에서 위로, 한쪽에서 다른 쪽으로 차례로 나타난다 (실제 시공 구역 분할이 아니다)",
  ];

  const tasksOut = order.slice().sort((a, b) => a.baseStart - b.baseStart || order.indexOf(a) - order.indexOf(b));
  return { tasks: tasksOut, byElement, totalDays: Math.max(1, cur.total), baseTotalDays: Math.max(1, base.total), calendar: cal, rulesText, unclassified };
}
