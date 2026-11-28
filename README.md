# arcrush-sim — BIM 공정 시뮬레이터 v0.2

IFC 모델을 브라우저에서 열어(web-ifc, 서버 없음) 층·부재 종류 규칙으로 공정 순서를 만들고, 달력 위에서 계산해 타임라인으로 재생한다.
현장 경험에서 나온 질문 — "도면은 완성된 건물을 그리는데 현장은 순서로 움직인다. 설계안에서 공정을 자동으로 읽을 수 없을까?" — 에 대한 답.

- 스택: Vite + TypeScript + Three.js + web-ifc 0.0.78 (MPL-2.0)
- 공정 값은 개념 기본값이며 UI에서 조정한다. 수량·생산성 산출을 거친 공기가 아니다.

```bash
npm install
npm run dev     # http://localhost:5173
npm run check   # 일정 엔진 검산 (손으로 계산한 값과 비교)
npm run build   # dist/ → Cloudflare Pages (sim.arcrush.kr)
```

## v0.2에서 되는 것
- **달력**: 착공일, 주 5일·6일·쉬는 날 없음, 한 달에 비로 쉬는 날 수. 공기는 작업일로 세고 화면은 날짜로 보여 준다.
- **양생**: 수평재를 친 뒤 정한 날만큼 다음 공정이 기다린다. 양생은 쉬는 날에도 진행된다.
- **주공정과 여유**: 전진·후진 계산으로 작업마다 여유(작업일)를 구한다. 여유가 없는 작업이 주공정이고 공정표에서 주황색이다.
- **지연 전파**: 작업을 골라 지연 일수를 넣으면 뒤따르는 작업과 준공일이 얼마나 밀리는지 보여 준다. 지연 전의 자리는 점선으로 남는다.

## 가정인 것 (검증한 값이 아니다)
- 공종별 공기, 양생 기간, 주간 작업일의 기본값(기초 10일, 수직재 3일, 수평재 4일, 양생 3일, 지붕 6일, 외피 4일, 마감 6일, 주 6일).
- 비로 쉬는 날은 사용자가 넣은 수를 한 달 안에 고르게 놓는다. 기상 자료가 아니다. 기본값은 0일이다.
- 비가 오면 기초·골조·계단·지붕·외피가 쉬고 마감·기타는 계속한다는 구분.
- 지연은 그 작업의 공기가 그만큼 늘어나는 것으로 본다. 원인(자재, 인력, 검측)은 구분하지 않는다.
- 공휴일, 동절기, 타설 강도에 따른 양생 차이, 자원(인력·장비) 제약은 없다.
- 같은 작업 안의 요소는 ID 순으로 나누어 등장한다. 시공 구역 분할이 아니다.

## 샘플 모델
- Duplex Apartment (IFC2X3): BSI (2020) "Duplex Apartment Test Files," buildingSMART International. CC BY 4.0.
  https://github.com/buildingsmart-community/Community-Sample-Test-Files (`IFC 2.3.0.1 (IFC 2x3)/Duplex Apartment/Duplex_A_20110907.ifc`, 변경 없이 사용. 2026-11-19 해시 대조)
- AC20-FZK-Haus (IFC4): Karlsruhe Institute of Technology (KIT). 라이선스 문구는 다시 확인이 필요하다.

## 구조
- `src/ifc.ts` IFC 로드, 층 해석(ContainedInSpatialStructure + Aggregates), 메시 생성
- `src/schedule.ts` 공종 매핑 규칙, 작업 그래프, 달력(`Calendar`), 전진·후진 계산, 지연, 요소별 start/end
- `src/viewer.ts` Three.js 장면, 상태별 재질(진행/양생/완료/예정 윤곽), 피킹
- `src/main.ts` UI(공정표, 작업 상세와 지연 입력, 현장 조건, 규칙 패널, 타임라인)
- `scripts/check-schedule.ts` 엔진 검산

## 다음
- 본인 설계안 모델 넣기 (Rhino `.3dm` → IFC 변환 경로 확인부터)
- 화면을 사이트 서식(흰 바탕)에 맞추기
- 내 IFC 업로드를 Web Worker로 (100MB 가드는 있음), 규칙 테이블 편집 UI
- 40초 소개 영상, 포트폴리오 06 페이지 연결
