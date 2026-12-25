# stock-lab — 주식 환경 · 종목 점검 대시보드

"지금 주식하기 좋은 때인가 → 무엇을 볼까 → 내 것은 괜찮나" 세 질문에 답하는 개인 프로젝트.
Supabase + Python 파이프라인 + React 대시보드. 매수 추천이 아니다.

**라이브**: https://2bfranklyes-eng.github.io/stock-lab/

## 화면 셋과 그 재료 (2026-12-23 개편)
| 화면 | 보는 것 | 만드는 스크립트 |
|---|---|---|
| 환경 | 유리·중간·불리 판정, 과거 성적, 추세·쏠림·경기 | `ingest` → `krx` → `prices` → `liquidity` · `inflation` · `fuel` → `env` |
| 종목 후보 | 기업 점수, 구루식 조건, 사기 전 점검, 캡처로 보기 | `screener` → `dart` → `guru` → `fin_hist` → `dart_events` → `fin_score`, `check` |
| 내 종목 | 산 뒤 점검, 쏠림, 보고서 요약, 매물대 | `check` · `review` · `ai_summary` · `profile --stocks` (보유 내역은 브라우저에만 저장) |

- `env.py` — 돈의 값(L)·물가(I)·들어오는 돈(F)을 같은 무게로 평균한 뒤 지난 3년 중 순위로 판정
  → `price_daily` 의 `env_*`. 최근 20거래일에 오른 종목 비율(쏠림)은 `br_*`
- `check.py` — 종목별 위험 신호 넷(급등·거래 과열·영업적자·주식 수 증가)과 '업종의 돈'(같이 움직이는 10종목의 거래대금 몫)
  → Supabase Storage 공개 버킷 `web/check.json`. 매일 갱신, 무리는 토요일에 `--peers` 로 새로 묶는다. 시장 자료만 담는다
- `check_backtest.py` — 점검 화면에 나오는 과거 비율을 다시 잰다 → `web/src/checkStats.json` (로컬 전용).
  **기준을 바꾸면 이것도 다시 돌려 같이 커밋할 것** — 화면은 기준값과 비율을 이 파일에서만 읽는다
- `snap_backtest.py` — 「캡처로 보기」에 적는 과거 비율(1년 범위의 자리, 석 달·1년·하루 오르내림, 그날 거래)과, 재 봤지만 위험을 가려내지 못한 차트 모양(평균선 차례, 골든·데드크로스 등) → `web/src/snapStats.json` (로컬 전용, `check_backtest.py` 다음에)
- `supabase/functions/snap/` — 「캡처로 보기」의 서버 함수. AI(Claude Opus 5.6)가 캡처 여섯 장까지에서 숫자와 차트 모양을 옮겨 적고, 그것과 앱이 계산한 사실을 합쳐 쉬운 말로 푼다.
  계산과 문장 검사는 `web/src/snapCalc.js` 가 한다 — 근거로 든 사실에 없는 숫자나 사라·팔라는 말이 든 문장은 화면에 내지 않는다
- `screener.py` — 개별 종목 재무 스냅샷(한국 시총 상위 500) + 월말 종가 → `stock_meta`·`stock_monthly`
- `dart.py` — 금감원 전자공시(DART) 원문 재무제표 → `dart_fin`. 야후 한국 재무는 결측이 커서
  (PER 31%·이익성장 40%) '기준 미달'과 '판정 불가'가 구분되지 않았다. DART 는 결측이 없고
  영업이익(=EBIT)·투하자본까지 있어 마법공식을 원본대로 계산할 수 있다.
  ⚠️ 대신 **더 느리다** — 정기보고서만 담아서 7월 잠정실적은 안 들어온다(분기 전환기 2~3주는 야후가 앞섬)
- `guru.py` — 투자 대가 5인(버핏·그레이엄·린치·그린블랫·오닐)의 기준으로 미국(S&P500)·한국을
  걸러 `guru_picks`. 한국 재무 = `dart_fin`, 시세·섹터·차입금 = `stock_meta`, 미국 = 야후 직접 수집
  → **`screener.py` → `dart.py` → `guru.py` 순서로 돌려야 한다**
- `sql/` — 테이블 DDL(수동 생성용). 새 테이블 추가 시 여기 SQL을 Supabase SQL Editor에 실행
- `web/` — Vite+React 대시보드 (GitHub Pages 배포). `App`(탭) · `Env` · `Candidates` · `Mine` · `Check`(사기 전·산 뒤 점검) · `CheckDetail`(종목 상세) · `Snap`(캡처로 보기) · `CostMap`(매물대)
- `.github/workflows/` — `deploy.yml`(Pages 배포), `refresh.yml`(화~토 오전 9시, 환경·매물대·점검),
  `refresh_kr.yml`(평일 오후 6시, 코스피 마감 반영), `screener.yml`(토요일, 재무·구루·점수·보고서 요약)

### 화면과 자동 실행에서 뺀 것
코드와 DB 값은 남아 있고 손으로 돌릴 수 있다. 재료가 필요하면 먼저 `python ingest.py --extra`.
심리 점수(`sentiment`·`backtest`), 자산배분(`allocation*`), AI 사이클(`ai_cycle`), 지수 매물대(`profile --push`),
주체별 수급·평가손익(`holders`·`cgo`, KRX 로그인 필요), 밴드별 통계(`*_backtest`), 검증용(`crossval*`·`factor`·`flowtest` 등).

## 캡처로 보기 준비 (처음 한 번)
앱 주소가 공개라서 API 키는 서버 함수에만 두고, 암호와 하루 횟수로 막는다. 모두 Supabase 대시보드에서 한다.

1. **SQL Editor** 에 `sql/snap_use.sql` 을 붙여넣고 실행 (하루 횟수를 세는 표)
2. **Edge Functions → Deploy a new function → Via Editor** 에서 이름을 `snap` 으로 짓고, `supabase/functions/snap/index.ts` 를 통째로 붙여넣어 배포
3. **Edge Functions → Secrets** 에 두 값을 저장
   - `ANTHROPIC_API_KEY` — Claude Console 에서 새로 만든 API 키
   - `SNAP_PASS` — 앱에 넣을 암호. 다른 곳에서 쓰지 않는 12자 이상
   - (선택) `SNAP_DAILY` — 하루에 쓸 수 있는 횟수. 없으면 40번. 사진 두 장을 읽는 데 한 번, 분석에 한 번 쓴다(여섯 장을 읽고 분석하면 네 번). 쓴 돈은 앱에 어림해서 나온다
4. 앱의 **종목 후보 → 캡처로 보기** 에 캡처를 붙여넣고 암호를 한 번 넣는다. 그 브라우저에만 저장된다

`index.ts` 를 고치면 **Edge Functions → snap → Code** 에서 안의 글을 모두 지우고 새 파일을 통째로 붙여넣은 뒤 **Deploy updates** 를 누른다. 푸시해도 함수는 저절로 바뀌지 않는다. 그림과 글은 앱에 저장하지 않지만 Anthropic 에는 30일 동안 남는다.

## 🖥️ 다른 컴퓨터에서 이어하기

`.env` 계열(키 파일)은 git에 안 올라가니, 새 컴퓨터에선 이 3가지만 하면 됩니다.

```bash
# 1) 클론
git clone https://github.com/2bfranklyes-eng/stock-lab.git
cd stock-lab

# 2) 파이썬 준비 + 키 파일(.env) 만들기
pip install -r requirements.txt
#   .env.example 을 복사해 .env 로 만들고 아래를 채우기
#   · SUPABASE_SERVICE_KEY — service_role 키 = Supabase → Settings → API
#     (GitHub Secrets 에도 있지만 GitHub은 저장된 값을 다시 안 보여주므로 Supabase에서 복사)
#   · KRX_ID / KRX_PW — data.krx.co.kr 정보데이터시스템 로그인. holders.py(주체별 실측)에만 필요.
#     없으면 holders.py가 스스로 건너뛰고 나머지는 정상 동작.

# 3) 웹 준비 + 로컬 dev 키
cd web
npm install
#   web/.env.production 을 복사해 web/.env.local 로 저장하면 로컬 dev도 데이터 뜸
npm run dev        # http://localhost:5173/
```

> 윈도우에서 `python`이 Microsoft Store 안내를 띄우면, 스토어 스텁이 PATH를 가로챈 것입니다.
> python.org 설치 후 **설정 → 앱 → 앱 실행 별칭**에서 python.exe 별칭을 끄세요.

## 실행
```bash
python ingest.py && python prices.py          # 원천 수집 → 공개용 지수
python liquidity.py && python inflation.py && python fuel.py
python env.py                                 # 환경 판정 (지표들 다음)
python check.py                               # 종목별 점검 (맨 마지막)
python env.py --breadth-all                   # 쏠림을 처음부터 다시 (처음 한 번)
python check_backtest.py                      # 점검의 과거 비율 다시 재기 (기준을 바꿨을 때, 1~2년에 한 번)
python snap_backtest.py                       # 캡처로 보기의 과거 비율 (위를 다시 쟀으면 이것도)
```

## 주의
- **`service_role`(secret) 키**는 `.env` 에만. GitHub·클라이언트 노출 금지. (자동갱신 크론은 GitHub Secrets 사용)
- 캡처로 보기의 `ANTHROPIC_API_KEY`·`SNAP_PASS` 는 Supabase 의 Edge Function Secrets 에만. 저장소와 `VITE_` 로 시작하는 값에 넣지 말 것(화면에 그대로 드러난다).
- `anon` 키는 공개용(RLS 보호) → `web/.env.production` 에 커밋돼 있음.

## 매물대 모델을 바꾸고 싶다면
`crossval_models.py` 가 심판대다 — 감쇠 모델(A)을 **투자자 순매수 실측(B)** 과의 분포 상관으로
평가한다. An(2016)류 이중속도·V자 확장을 이걸로 검증해 **기각**했고(현행 G&H 단일속도 유지),
근거 수치는 그 파일 헤더에 있다. 새 아이디어도 여기부터 통과시킬 것.
⚠️ 모델 내부 진단(두께↔변동성 상관)은 실측과 **반대 방향**을 가리켰다 — 판정 기준으로 쓰지 말 것.
