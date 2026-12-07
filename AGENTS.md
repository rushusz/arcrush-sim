# sim.arcrush.kr — BIM 공정 시뮬레이터 (포트폴리오 06 SEQUENCE)

IFC 모델을 읽어 공정표를 만들고 시공 순서를 재생한다. 현재 v0.3이 공개돼 있다.
사용자에게는 한국어로 답한다.

## 구조
- Vite 8, TypeScript 7, Three.js 0.187, web-ifc 0.0.78, Node 24.
- 명령: `npm run dev`, `npm run build`, `npm run check`(공정 계산 검산).
- `src/schedule.ts`: 공정 계산(달력, 양생 대기, 주공정과 여유, 지연 전파).
- `src/ifc.ts`: IFC 읽기. `src/viewer.ts`: 3D 화면. `src/main.ts`: 단계형 화면(01~05).
- `public/models/`: IFC 모델. `docs/intent/`: 목표와 하지 않을 것.

## Git
- `review/antigravity` 브랜치에서만 커밋한다. `main`에 푸시하면 바로 공개된다.
- 푸시는 사용자가 그 자리에서 요청할 때만 한다.

## 바꾸지 않는 것
- 공정 계산의 결과. 계산식을 고치려면 먼저 `npm run check`의 기대값과 함께 사용자에게 보고한다.
- 공기, 양생 일수 같은 수치를 근거 없이 바꾸거나 만들지 않는다.
- 서식은 arcrush.kr과 같다: 흰 바탕, Paperlogy, 강조색 #FF7A1A 하나.

## 끝났다고 말하기 전에
- `npm run check`, `npx tsc --noEmit`, `npm run build`가 모두 통과하는지 확인한다.
- 화면에서 01~05단계를 열고 재생을 100%까지 돌려 콘솔 오류가 없는지 본다.
