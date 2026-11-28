// 빌라 사보아(르 코르뷔지에, 1931)의 단순화 IFC 모델을 만든다. 실행: node scripts/make-savoye.mjs
// 근거와 가정은 docs/models/villa-savoye.md에 적었다. 실측 도면이 아니라 구축 순서를 보여 주기 위한 모형이다.
import { writeFileSync } from "node:fs";

// ── 치수 (m) ──────────────────────────────────────────────
const G = 4.75;              // 기둥 간격 (문헌)
const N = 5;                 // 5 × 5 = 25개 기둥 (문헌)
const SPAN = G * (N - 1);    // 19.0
const OV = 1.25;             // 양 측면 내민 길이: (21.5 − 19.0) / 2 (문헌의 전체 크기에서 계산)
const X0 = -OV, X1 = SPAN + OV, Y0 = 0, Y1 = SPAN;   // 주거층 상자 21.5 × 19.0
// 아래는 확인하지 못한 근삿값
const H1 = 3.1, H2 = 6.2;    // 1층 바닥, 옥상 바닥의 높이
const SLAB = 0.25, WALL = 0.2, COL_R = 0.15;
const SILL = 0.9, WIN = 1.0; // 수평창의 창대 높이와 창 높이
const SOLAR = 2.4;           // 옥상 가벽 높이

// ── IFC 쓰기 ──────────────────────────────────────────────
const lines = [];
let id = 0;
const add = (s) => { lines.push(`#${++id}=${s};`); return `#${id}`; };
const f = (n) => { const s = (Math.round(n * 1e5) / 1e5).toString(); return s.includes(".") ? s : s + "."; };
const str = (s) => "'" + [...s].map((c) => (c.charCodeAt(0) < 128 ? (c === "'" ? "''" : c) : `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\\X0\\`)).join("") + "'";
const CH = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
let gseed = 20261129;
const guid = () => { let s = CH[gseed % 4]; for (let i = 0; i < 21; i++) { gseed = (gseed * 1103515245 + 12345) % 2147483648; s += CH[gseed % 64]; } return str(s); };
const pt = (...c) => add(`IFCCARTESIANPOINT((${c.map(f).join(",")}))`);
const dir = (...c) => add(`IFCDIRECTION((${c.map(f).join(",")}))`);

const person = add("IFCPERSON($,$,'',$,$,$,$,$)");
const org = add("IFCORGANIZATION($,'arcrush',$,$,$)");
const pao = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
const app = add(`IFCAPPLICATION(${org},'0.3','arcrush-sim model script','arcrush-sim')`);
const oh = add(`IFCOWNERHISTORY(${pao},${app},$,.ADDED.,$,$,$,0)`);
const Z = dir(0, 0, 1), X = dir(1, 0, 0), Yd = dir(0, 1, 0), O = pt(0, 0, 0);
const WORLD = add(`IFCAXIS2PLACEMENT3D(${O},${Z},${X})`);
const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,${WORLD},$)`);
const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
const units = add(`IFCUNITASSIGNMENT((${[
  add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)"), add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"),
  add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)"), add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)")].join(",")}))`);
const project = add(`IFCPROJECT(${guid()},${oh},${str("Villa Savoye (simplified)")},$,$,$,$,(${ctx}),${units})`);
const worldPl = add(`IFCLOCALPLACEMENT($,${WORLD})`);
const site = add(`IFCSITE(${guid()},${oh},'Site',$,$,${worldPl},$,$,.ELEMENT.,$,$,$,$,$)`);
const building = add(`IFCBUILDING(${guid()},${oh},'Villa Savoye',$,$,${worldPl},$,$,.ELEMENT.,$,$,$)`);
const storey = (name, elev) => {
  const pl = add(`IFCLOCALPLACEMENT($,${add(`IFCAXIS2PLACEMENT3D(${pt(0, 0, elev)},${Z},${X})`)})`);
  return { ref: add(`IFCBUILDINGSTOREY(${guid()},${oh},${str(name)},$,$,${pl},$,$,.ELEMENT.,${f(elev)})`), els: [] };
};
const S0 = storey("지상층", 0), S1 = storey("주거층", H1), S2 = storey("옥상", H2);
add(`IFCRELAGGREGATES(${guid()},${oh},$,$,${project},(${site}))`);
add(`IFCRELAGGREGATES(${guid()},${oh},$,$,${site},(${building}))`);
add(`IFCRELAGGREGATES(${guid()},${oh},$,$,${building},(${S0.ref},${S1.ref},${S2.ref}))`);

const glassStyle = add(`IFCSURFACESTYLE('glass',.BOTH.,(${add(`IFCSURFACESTYLERENDERING(${add("IFCCOLOURRGB($,0.72,0.8,0.84)")},0.6,$,$,$,$,$,$,.NOTDEFINED.)`)}))`);

// 형상 → 부재
const P2 = add(`IFCAXIS2PLACEMENT2D(${pt(0, 0)},$)`);
const extrude = (profile, placement, depth) => add(`IFCEXTRUDEDAREASOLID(${profile},${placement},${Z},${f(depth)})`);
const place = (x, y, z, axis = Z, ref = X) => add(`IFCAXIS2PLACEMENT3D(${pt(x, y, z)},${axis},${ref})`);
const poly = (pts) => { const ps = pts.map((p) => pt(...p)); return add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${add(`IFCPOLYLINE((${[...ps, ps[0]].join(",")}))`)})`); };

const solids = {
  box: (x0, y0, z0, x1, y1, z1) => extrude(add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${P2},${f(x1 - x0)},${f(y1 - y0)})`), place((x0 + x1) / 2, (y0 + y1) / 2, z0), z1 - z0),
  cyl: (x, y, z0, z1, r) => extrude(add(`IFCCIRCLEPROFILEDEF(.AREA.,$,${P2},${f(r)})`), place(x, y, z0), z1 - z0),
  // 두 점을 잇는 벽 조각
  seg: (ax, ay, bx, by, z0, z1, t) => {
    const len = Math.hypot(bx - ax, by - ay);
    const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${pt(len / 2, 0)},$)`)},${f(len)},${f(t)})`);
    return extrude(prof, place(ax, ay, z0, Z, dir((bx - ax) / len, (by - ay) / len, 0)), z1 - z0);
  },
  // 옆모습(y, z)을 x 방향으로 밀어낸 것: 경사로와 난간
  side: (x0, x1, yz) => extrude(poly(yz), place(x0, 0, 0, X, Yd), x1 - x0),
};
solids.plan = (pts, z0, z1) => extrude(poly(pts), place(0, 0, z0), z1 - z0);

const SIG = { IFCWINDOW: (h, w) => `,${f(h)},${f(w)},.WINDOW.,.NOTDEFINED.,$`, IFCDOOR: (h, w) => `,${f(h)},${f(w)},.DOOR.,.NOTDEFINED.,$` };
function element(st, cls, name, solid, pdt = ".NOTDEFINED.", dims = [1, 1]) {
  if (cls === "IFCWINDOW") add(`IFCSTYLEDITEM(${solid},(${glassStyle}),$)`);
  const rep = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`)}))`);
  const pl = add(`IFCLOCALPLACEMENT($,${WORLD})`);
  const tail = SIG[cls] ? SIG[cls](...dims) : `,${pdt}`;
  st.els.push(add(`${cls}(${guid()},${oh},${str(name)},$,$,${pl},${rep},$${tail})`));
}
const arc = (cx, cy, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

// ── 지상층 ────────────────────────────────────────────────
const cols = [];
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) cols.push([i * G, j * G]);
for (const [x, y] of cols) element(S0, "IFCFOOTING", "기초 (개념)", solids.box(x - 0.6, y - 0.6, -0.4, x + 0.6, y + 0.6, 0), ".PAD_FOOTING.");
// 필로티 아래의 둥근 유리벽과 그 뒤의 방: 차가 도는 반원 + 뒤쪽의 직선 벽
const UX0 = G, UX1 = 3 * G, UC = [2 * G, 2 * G], UR = G, UY1 = 3.5 * G;
const curve = arc(UC[0], UC[1], UR, Math.PI, 2 * Math.PI, 12);        // 앞쪽(y가 작은 쪽)으로 볼록
element(S0, "IFCSLAB", "지상층 바닥", solids.plan([...curve, [UX1, UY1], [UX0, UY1]], 0, 0.12), ".BASESLAB.");
for (const [x, y] of cols) element(S0, "IFCCOLUMN", "필로티", solids.cyl(x, y, 0, H1 - SLAB, COL_R), ".COLUMN.");
element(S0, "IFCWALL", "지상층 벽", solids.seg(UX0, UC[1], UX0, UY1, 0, H1 - SLAB, WALL));
element(S0, "IFCWALL", "지상층 벽", solids.seg(UX1, UC[1], UX1, UY1, 0, H1 - SLAB, WALL));
element(S0, "IFCWALL", "지상층 벽", solids.seg(UX0, UY1, UX1, UY1, 0, H1 - SLAB, WALL));
for (let i = 0; i < curve.length - 1; i++) {
  const [a, b] = [curve[i], curve[i + 1]];
  if (i === 6) element(S0, "IFCDOOR", "현관", solids.seg(a[0], a[1], b[0], b[1], 0, 2.2, 0.08), "", [2.2, Math.hypot(b[0] - a[0], b[1] - a[1])]);
  else element(S0, "IFCWINDOW", "곡면 유리벽", solids.seg(a[0], a[1], b[0], b[1], 0, H1 - SLAB, 0.06), "", [H1 - SLAB, Math.hypot(b[0] - a[0], b[1] - a[1])]);
}
// 경사로: 건물 가운데에서 한 번 꺾여 올라간다
const RX = [2 * G - 1.25, 2 * G - 0.1, 2 * G + 0.1, 2 * G + 1.25], RY = [1.6 * G, 3.2 * G], RT = 0.18;
const ramp = (st, zA, zB, name) => {
  const zm = (zA + zB) / 2;
  element(st, "IFCRAMP", name, solids.side(RX[0], RX[1], [[RY[0], zA - RT], [RY[1], zm - RT], [RY[1], zm], [RY[0], zA]]), ".STRAIGHT_RUN_RAMP.");
  element(st, "IFCRAMP", `${name} 참`, solids.box(RX[0], RY[1], zm - RT, RX[3], RY[1] + 1.2, zm), ".STRAIGHT_RUN_RAMP.");
  element(st, "IFCRAMP", name, solids.side(RX[2], RX[3], [[RY[1], zm - RT], [RY[0], zB - RT], [RY[0], zB], [RY[1], zm]]), ".STRAIGHT_RUN_RAMP.");
  element(st, "IFCRAILING", `${name} 난간`, solids.side(RX[1] - 0.03, RX[1] + 0.02, [[RY[0], zA], [RY[1], zm], [RY[1], zm + 0.9], [RY[0], zA + 0.9]]), ".HANDRAIL.");
  element(st, "IFCRAILING", `${name} 난간`, solids.side(RX[2] - 0.02, RX[2] + 0.03, [[RY[1], zm], [RY[0], zB], [RY[0], zB + 0.9], [RY[1], zm + 0.9]]), ".HANDRAIL.");
};
ramp(S0, 0, H1, "경사로");

// ── 주거층 ────────────────────────────────────────────────
// 바닥: 경사로가 올라오는 자리를 비운다
const VX0 = RX[0] - 0.1, VX1 = RX[3] + 0.1, VY0 = RY[0], VY1 = RY[1] + 1.3;
element(S1, "IFCSLAB", "주거층 바닥", solids.plan([[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [X0, VY0], [VX0, VY0], [VX0, VY1], [VX1, VY1], [VX1, VY0], [X0, VY0]], H1 - SLAB, H1), ".FLOOR.");
for (const [x, y] of cols) element(S1, "IFCCOLUMN", "기둥", solids.cyl(x, y, H1, H2 - SLAB, COL_R), ".COLUMN.");
// 네 면의 수평창: 창대 벽 + 창 띠 + 윗벽
const sides = [[X0, Y0, X1, Y0], [X1, Y0, X1, Y1], [X1, Y1, X0, Y1], [X0, Y1, X0, Y0]];
for (const [ax, ay, bx, by] of sides) {
  element(S1, "IFCWALL", "창대 벽", solids.seg(ax, ay, bx, by, H1, H1 + SILL, WALL));
  element(S1, "IFCWALL", "윗벽", solids.seg(ax, ay, bx, by, H1 + SILL + WIN, H2 - SLAB, WALL));
  const len = Math.hypot(bx - ax, by - ay), n = Math.round(len / G);
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n;
    element(S1, "IFCWINDOW", "수평창", solids.seg(ax + (bx - ax) * t0, ay + (by - ay) * t0, ax + (bx - ax) * t1, ay + (by - ay) * t1, H1 + SILL, H1 + SILL + WIN, 0.06), "", [WIN, len / n]);
  }
}
// 지붕이 없는 테라스와 실내의 경계: 테라스는 앞쪽 왼편
const TX = VX1 + 0.2, TY = VY1 + 0.1;
element(S1, "IFCWINDOW", "거실 유리벽", solids.seg(TX, Y0 + WALL, TX, TY, H1, H2 - SLAB, 0.06), "", [H2 - SLAB - H1, TY - Y0]);
element(S1, "IFCWALL", "테라스 벽", solids.seg(X0 + WALL, TY, TX, TY, H1, H2 - SLAB, WALL));
ramp(S1, H1, H2, "옥상 경사로");

// ── 옥상 ─────────────────────────────────────────────────
element(S2, "IFCSLAB", "지붕 슬래브", solids.plan([[TX, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [X0, TY], [TX, TY]], H2 - SLAB, H2), ".ROOF.");
// 일광욕장의 곡면 가벽
const sol = arc(15.2, 14.2, 3.4, -Math.PI * 0.35, Math.PI * 0.85, 12);
for (let i = 0; i < sol.length - 1; i++) element(S2, "IFCWALL", "옥상 가벽", solids.seg(sol[i][0], sol[i][1], sol[i + 1][0], sol[i + 1][1], H2, H2 + SOLAR, 0.15));
element(S2, "IFCWALL", "옥상 가벽", solids.seg(TX + 0.4, TY + 0.4, TX + 0.4, Y1 - 1.2, H2, H2 + SOLAR, 0.15));

for (const st of [S0, S1, S2]) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},${oh},$,$,(${st.els.join(",")}),${st.ref})`);

const out = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('villa-savoye.ifc','2026-11-29T00:00:00',(''),('arcrush'),'arcrush-sim scripts/make-savoye.mjs','arcrush-sim','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${lines.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;
writeFileSync(new URL("../public/models/villa-savoye.ifc", import.meta.url), out);
console.log(`villa-savoye.ifc · 줄 ${lines.length} · 부재 ${S0.els.length + S1.els.length + S2.els.length} (지상층 ${S0.els.length}, 주거층 ${S1.els.length}, 옥상 ${S2.els.length})`);
