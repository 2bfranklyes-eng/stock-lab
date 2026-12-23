# stock-lab — 주식 환경 · 종목 점검 대시보드

"지금 주식하기 좋은 때인가 → 무엇을 볼까 → 내 것은 괜찮나" 세 질문에 답하는 개인 프로젝트.
Supabase + Python 파이프라인 + React 대시보드. 매수 추천이 아니다.

**라이브**: https://2bfranklyes-eng.github.io/stock-lab/

## 화면 셋과 그 재료 (2026-12-23 개편)
| 화면 | 보는 것 | 만드는 스크립트 |
|---|---|---|
| 환경 | 유리·중간·불리 판정, 과거 성적, 추세·쏠림·경기 | `ingest` → `krx` → `prices` → `liquidity` · `inflation` · `fuel` → `env` |
| 종목 후보 | 기업 점수, 구루식 조건, 사기 전 점검 | `screener` → `dart` → `guru` → `fin_hist` → `dart_events` → `fin_score`, `check` |
| 내 종목 | 산 뒤 점검, 쏠림, 보고서 요약, 매물대 | `check` · `review` · `ai_summary` · `profile --stocks` (보유 내역은 브라우저에만 저장) |

- `env.py` — 돈의 값(L)·물가(I)·들어오는 돈(F)을 같은 무게로 평균한 뒤 지난 3년 중 순위로 판정
  → `price_daily` 의 `env_*`. 최근 20거래일에 오른 종목 비율(쏠림)은 `br_*`
- `check.py` — 종목별 위험 신호 넷(급등·거래 과열·영업적자·주식 수 증가)과 '업종의 돈'(같이 움직이는 10종목의 거래대금 몫)
  → Supabase Storage 공개 버킷 `web/check.json`. 매일 갱신, 무리는 토요일에 `--peers` 로 새로 묶는다. 시장 자료만 담는다
- `check_backtest.py` — 점검 화면에 나오는 과거 비율을 다시 잰다 → `web/src/checkStats.json` (로컬 전용).
  **기준을 바꾸면 이것도 다시 돌려 같이 커밋할 것** — 화면은 기준값과 비율을 이 파일에서만 읽는다
- `screener.py` — 개별 종목 재무 스냅샷(한국 시총 상위 500) + 월말 종가 → `stock_meta`·`stock_monthly`
- `dart.py` — 금감원 전자공시(DART) 원문 재무제표 → `dart_fin`. 야후 한국 재무는 결측이 커서
  (PER 31%·이익성장 40%) '기준 미달'과 '판정 불가'가 구분되지 않았다. DART 는 결측이 없고
  영업이익(=EBIT)·투하자본까지 있어 마법공식을 원본대로 계산할 수 있다.
  ⚠️ 대신 **더 느리다** — 정기보고서만 담아서 7월 잠정실적은 안 들어온다(분기 전환기 2~3주는 야후가 앞섬)
- `guru.py` — 투자 대가 5인(버핏·그레이엄·린치·그린블랫·오닐)의 기준으로 미국(S&P500)·한국을
  걸러 `guru_picks`. 한국 재무 = `dart_fin`, 시세·섹터·차입금 = `stock_meta`, 미국 = 야후 직접 수집
  → **`screener.py` → `dart.py` → `guru.py` 순서로 돌려야 한다**
- `sql/` — 테이블 DDL(수동 생성용). 새 테이블 추가 시 여기 SQL을 Supabase SQL Editor에 실행
- `web/` — Vite+React 대시보드 (GitHub Pages 배포). `App`(탭) · `Env` · `Candidates` · `Mine` · `Check`(사기 전·산 뒤 점검) · `CheckDetail`(종목 상세) · `CostMap`(매물대)
- `.github/workflows/` — `deploy.yml`(Pages 배포), `refresh.yml`(화~토 오전 9시, 환경·매물대·점검),
  `refresh_kr.yml`(평일 오후 6시, 코스피 마감 반영), `screener.yml`(토요일, 재무·구루·점수·보고서 요약)

### 화면과 자동 실행에서 뺀 것
코드와 DB 값은 남아 있고 손으로 돌릴 수 있다. 재료가 필요하면 먼저 `python ingest.py --extra`.
심리 점수(`sentiment`·`backtest`), 자산배분(`allocation*`), AI 사이클(`ai_cycle`), 지수 매물대(`profile --push`),
주체별 수급·평가손익(`holders`·`cgo`, KRX 로그인 필요), 밴드별 통계(`*_backtest`), 검증용(`crossval*`·`factor`·`flowtest` 등).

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
```

## 주의
- **`service_role`(secret) 키**는 `.env` 에만. GitHub·클라이언트 노출 금지. (자동갱신 크론은 GitHub Secrets 사용)
- `anon` 키는 공개용(RLS 보호) → `web/.env.production` 에 커밋돼 있음.

## 매물대 모델을 바꾸고 싶다면
`crossval_models.py` 가 심판대다 — 감쇠 모델(A)을 **투자자 순매수 실측(B)** 과의 분포 상관으로
평가한다. An(2016)류 이중속도·V자 확장을 이걸로 검증해 **기각**했고(현행 G&H 단일속도 유지),
근거 수치는 그 파일 헤더에 있다. 새 아이디어도 여기부터 통과시킬 것.
⚠️ 모델 내부 진단(두께↔변동성 상관)은 실측과 **반대 방향**을 가리켰다 — 판정 기준으로 쓰지 말 것.
