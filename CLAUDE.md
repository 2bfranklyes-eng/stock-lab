# stock-lab 작업 규칙

혼자 쓰는 주식 대시보드다. 화면과 스크립트 설명은 `README.md` 에 있다. **저장소와 앱 주소가 모두 공개**라는 것을 늘 염두에 둔다.

## 지킬 것
- 답과 화면의 글은 쉬운 한국어로 짧게 쓴다.
- 사라·팔라는 말, 목표 가격, 지지선·저항선은 쓰지 않는다. 근거와 과거 비율을 보여주고, 그 숫자의 약점도 같이 적는다.
- 지표를 함부로 늘리지 않는다. 새 숫자는 먼저 과거 자료로 재 보고, 이미 있는 위험 신호와 겹치면 넣지 않는다. 뺄 때도 재 보고 말한다.
- 화면에 통계를 손으로 적지 않는다. `check_backtest.py` → `checkStats.json`, `snap_backtest.py` → `snapStats.json` 에서만 읽는다.
- 보유 종목은 브라우저(localStorage)에만 둔다. 서버나 저장소로 보내지 않는다.
- 키, 암호, 개인정보를 파일·커밋·로그에 넣지 않는다. `.env` 는 열지 않는다. 공개해도 되는 키는 `web/.env.production` 의 anon 키뿐이다.

## 올리기
- `main` 에 푸시하면 곧바로 앱에 배포된다. 따로 브랜치에서 고치고, 합치기 전에 사용자에게 묻는다.
- Supabase 의 SQL 실행, 서버 함수 배포, 비밀 값 넣기는 사용자가 대시보드에서 직접 한다. `sql/` 이나 `supabase/functions/` 를 고쳤으면 무엇을 다시 해야 하는지 순서대로 알려준다.

## 확인
- 화면: `cd web && npm ci && npm run lint && npm run build`
- 파이썬 스크립트는 `.env` 의 서비스 키가 있어야 돌아간다. 클라우드 작업에는 키가 없으니 실행한 척하지 말고, GitHub Actions 나 사용자의 컴퓨터에서 돌려야 한다고 말한다.

## 같이 고쳐야 하는 곳
- `web/src/adjust.js` ↔ `profile.py` 의 `split_adjust` — 수정주가 규칙
- `web/src/lib.jsx` 의 `ENV_GOOD`·`ENV_BAD` ↔ `check_backtest.py` 의 `tier` — 환경 단계의 기준
- `check.py` 의 기준 → `check_backtest.py` 와 `snap_backtest.py` 를 다시 돌리고 나온 json 도 같이 커밋
- `supabase/functions/snap/index.ts` 의 사진 종류(`kind`)·사진 6장·사실 40개와 16,000자 ↔ `web/src/snapCalc.js` 의 `KIND`·`readPics`, `Snap.jsx` 의 `TOP`. 화면은 푸시로, 함수는 사용자가 손으로 올리므로 어느 쪽이 먼저 바뀌어도 돌아가게 고친다
- 화면이나 스크립트를 더하거나 빼면 `README.md` 도

## 코드 모양
- 세미콜론 없음, 2칸 들여쓰기. 무엇보다 '왜'를 한국어 주석으로 남긴다. 커밋은 한국어 제목 한 줄과 까닭.
- 윈도우에서도 쓰므로 대소문자만 다른 파일 이름을 만들지 않는다.
