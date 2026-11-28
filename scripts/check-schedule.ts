// 일정 엔진 검산. 손으로 계산한 값과 비교한다. 실행: npm run check
import assert from "node:assert/strict";
import { buildSchedule, finishSpread, DEFAULT_PARAMS, type Site } from "../src/schedule.ts";

const storeys = [0, 1, 2].map((i) => ({ expressID: 900 + i, name: `L${i}`, elevation: i * 3 }));
let id = 1;
const row = (ifcClass: string, storeyIndex: number) => ({
  expressID: id++, globalId: null, ifcClass, predefinedType: null, name: null,
  storeyID: storeyIndex >= 0 ? 900 + storeyIndex : null, storeyIndex, storeyName: `L${storeyIndex}`, elevation: null, yMin: null, yMax: null, cx: null, cz: null,
});
const rows = [row("IFCFOOTING", -1), row("IFCSLAB", 2)];
for (const s of [0, 1]) for (const c of ["IFCSLAB", "IFCWALL", "IFCSTAIR", "IFCWINDOW", "IFCCOVERING"]) rows.push(row(c, s));

const P0 = { ...DEFAULT_PARAMS, curingDays: 0 };
const everyDay: Site = { startDate: "2027-03-01", workweek: 7, rainDays: 0 };
const run = (p = P0, site = everyDay, delays: Record<string, number> = {}) => {
  const s = buildSchedule(rows as any, storeys, p, site, delays);
  return { s, t: Object.fromEntries(s.tasks.map((x) => [x.id, x])) };
};
const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} ≠ ${b}`);

// 1. 휴무·양생·지연이 없을 때: 기초10 → H4 → V3 → H4 → V3 → 지붕6 → 마감6 = 36일
{
  const { s, t } = run();
  near(s.totalDays, 36, "기준 공기");
  near(t.ROOF.start, 24, "지붕 시작");
  assert.deepEqual(s.tasks.filter((x) => x.critical).map((x) => x.id).sort(), ["F0", "F1", "FDN", "H0", "H1", "ROOF", "V0", "V1"].sort(), "주공정");
  near(t.E0.float, 2, "외피 여유");
  near(t.S0.float, 17, "1층 계단 여유");
  assert.ok(!s.tasks.some((x) => x.elements.length === 0), "빈 작업이 남지 않는다");
}
// 2. 양생 3일은 수평재 두 번에 걸려 6일을 더한다
near(run({ ...DEFAULT_PARAMS, curingDays: 3 }).s.totalDays, 42, "양생 반영");
// 3. 지연 전파: 여유 안의 지연은 준공을 밀지 않고, 넘는 만큼만 민다
{
  near(run(P0, everyDay, { E0: 2 }).s.totalDays, 36, "여유 안의 지연");
  const a = run(P0, everyDay, { E0: 4 });
  near(a.s.totalDays, 38, "여유를 넘는 지연");
  near(a.s.baseTotalDays, 36, "기준은 그대로");
  assert.ok(a.t.E0.critical && !a.t.ROOF.critical, "주공정이 외피 쪽으로 옮겨 간다");
  const b = run(P0, everyDay, { V0: 5 });
  near(b.s.totalDays, 41, "주공정 지연");
  near(b.t.H1.start - b.t.H1.baseStart, 5, "후속 작업이 그대로 밀린다");
}
// 4. 주 6일: 월요일 착공, 기초 10작업일은 일요일 하루를 건너 11일째에 끝난다
{
  const { t } = run(P0, { ...everyDay, workweek: 6 });
  near(t.FDN.end, 11, "주 6일 기초 종료");
  near(t.H0.start, 11, "다음 작업 시작");
}
// 5. 우천 월 3일(10·20·30일): 외부 작업만 쉰다
{
  const { s, t } = run(P0, { ...everyDay, rainDays: 3 });
  near(t.FDN.end, 11, "우천 하루를 건넌 기초");
  near(t.F0.end - t.F0.start, 6, "실내 마감은 비에 멈추지 않는다");
  assert.ok(s.totalDays > 36, "우천으로 공기가 늘어난다");
}
// 6. 어떤 조건에서도 여유는 음수가 아니고, 주공정이 하나 이상 있다
for (const workweek of [5, 6, 7] as const) for (const rainDays of [0, 4, 9]) for (const curingDays of [0, 3, 7]) {
  const { s } = run({ ...DEFAULT_PARAMS, curingDays }, { startDate: "2026-11-23", workweek, rainDays }, { V0: 2, E1: 3 });
  assert.ok(s.tasks.some((x) => x.critical), "주공정 존재");
  for (const x of s.tasks) {
    assert.ok(x.float >= 0 && x.end > x.start && x.start >= 0, `${x.id} 시각`);
    for (const p of x.preds) assert.ok(x.start + 1e-6 >= s.tasks.find((y) => y.id === p)!.end, `${x.id} 선후`);
  }
  assert.ok(s.totalDays + 1e-6 >= s.baseTotalDays, "지연은 준공을 앞당기지 않는다");
}
// 7. 최상층 벽 아래에 깔린 슬래브는 지붕이 아니라 바닥이다: 아래층 벽 → 그 슬래브 → 최상층 벽
{
  const rs = rows.map((r) => ({ ...r }));
  const slab = rs.find((r) => r.ifcClass === "IFCSLAB" && r.storeyIndex === 2)!;
  Object.assign(slab, { yMin: 6, yMax: 6.3, predefinedType: "ROOF" });
  rs.push({ ...row("IFCWALL", 2), yMin: 6.3, yMax: 9 });
  const s = buildSchedule(rs as any, storeys, P0, everyDay);
  const t = Object.fromEntries(s.tasks.map((x) => [x.id, x]));
  assert.ok(t.H2 && t.V2 && !t.ROOF, "옥상 바닥은 수평재, 지붕 작업은 없다");
  assert.ok(t.V1.end <= t.H2.start && t.H2.end <= t.V2.start, "아래층 벽 → 옥상 바닥 → 옥상 벽");
}
// 8. 공기의 폭: 폭이 0이면 모두 기준과 같고, 폭이 있으면 기준이 그 범위 안에 든다. 같은 입력이면 같은 결과
{
  const zero = finishSpread(rows as any, storeys, P0, everyDay, {}, 0, 50);
  assert.ok(zero.every((x) => Math.abs(x - 36) < 1e-6), "폭 0");
  const a = finishSpread(rows as any, storeys, P0, everyDay, {}, 0.3, 300);
  const b = finishSpread(rows as any, storeys, P0, everyDay, {}, 0.3, 300);
  assert.deepEqual(a, b, "같은 입력이면 같은 결과");
  assert.ok(a[0] < 36 && a[a.length - 1] > 36, "기준이 범위 안에 든다");
  assert.ok(a[0] >= 36 * 0.7 - 1e-6 && a[a.length - 1] <= 36 * 1.3 + 1e-6, "넣은 폭을 넘지 않는다");
}
console.log("일정 엔진 검산 통과");
