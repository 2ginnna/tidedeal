# TideDeal

TideDeal은 적시 입항의 예상 비용을 비교하고, 선주와 용선자가 그 이익을 공유하는 약정을 실행하는 Solana 해커톤 MVP입니다. 항차 개요에는 [부산항만공사 공개 데이터](https://www.data.go.kr/data/15150637/fileData.do)에서 가져온 가오슝발 부산 입항 기록 한 건을 표시합니다. 연료비·체선료 비교와 정산 데모는 별도의 모의 가정을 사용합니다. 로컬 데모는 서명된 트랜잭션을 LiteSVM에서 실행하며 프로그램과 SPL 잔고를 직접 검증할 수 있습니다.

## 공개 사이트와 데모

| 화면 | 볼 수 있는 내용 | 링크 |
| --- | --- | --- |
| 메인 화면 | 항차 개요와 연료비·체선료 추정 | [TideDeal 메인 화면](https://tidedeal.vercel.app/) |
| 정산 데모 `/demo` | 지갑 연결 없이 부분 지급, 수정 보고서와 재승인, 잔액 지급 조회 | [TideDeal 정산 데모](https://tidedeal.vercel.app/demo) |

### 같은 시각에 접안하는 두 가지 방법

![가오슝에서 부산까지 60시간 항해 후 12시간 대기하는 경우와 72시간 항해하는 경우의 비교. 모의 연료 사용량은 66톤에서 약 46톤으로 줄어듭니다.](docs/images/arrival-timeline.png)

60시간 항해하고 12시간 대기하는 대신, 속도를 낮춰 72시간 항해하면 같은 시각에 배를 부두에 댈 수 있습니다. 그림은 가오슝에서 부산까지 870해리를 가는 모의 항차입니다. [적시 입항 소개 · 국제해사기구](https://greenvoyage2050.imo.org/just-in-time-arrivals/)

### 절감 이익을 어떻게 나누나

![피치덱의 가상 사례. 배분 전 선주 손해 2,000달러와 용선자 이익 12,000달러. 배분 후 두 회사의 이익은 각각 4,500달러이며 수수료는 1,000달러입니다.](docs/images/sharing-economics.png)

선주는 배를 제공하고, 용선자는 그 배를 빌립니다. 피치덱의 가상 사례에서는 두 회사가 합쳐 1만 달러를 아껴도 선주는 2천 달러를 잃습니다. 용선자가 선주에게 보상금을 지급한 뒤에는 수수료를 빼고도 두 회사에 각각 4,500달러가 남습니다.

BIMCO의 적시 입항 표준 조항에는 속도 조정 요청과 선주의 동의, 보상이 담겨 있습니다. Cargill은 3개 항만의 16개 상업 항차에서 접안 시간에 맞춰 입항하는 방식을 시험했습니다. [BIMCO 표준 조항](https://www.bimco.org/contractual-affairs/bimco-clauses/current-clauses/just-in-time-arrival-clause-for-voyage-charter-parties-2021/) · [Cargill 실증 보고서](https://globalmaritimeforum.org/insight/turning-waiting-time-into-savings-lessons-from-cargills-port-call-optimisation-pilot/)

### 부분 정산 Devnet 거래

수수료를 다시 계산한 사례입니다. 그림의 금액은 모두 Solana Devnet 테스트 토큰입니다.

![수수료 재계산 사례에서 테스트 토큰 5,000개를 선주 선지급 2,500개, 추가 지급 400개, 수수료 800개, 용선자 반환 1,300개로 배분했습니다.](docs/images/devnet-settlement.png)

용선자가 예치한 토큰 중 양측이 합의한 금액부터 선주에게 지급합니다. 수정 보고서를 양측이 다시 승인하면, 프로그램은 이미 지급한 금액을 빼고 남은 보상금과 수수료, 반환액을 한 거래에서 처리합니다.

[부분 지급 거래](https://explorer.solana.com/tx/4NGYH6nkU7xrixUjMX2jTjXJNw6oviY4QtwLvvyKoqhJHGDc3pQoQynGQPQ1XQm7GMRj6AKvZHRcrg5bZD47Gbp1?cluster=devnet) · [최종 정산 거래](https://explorer.solana.com/tx/5vCAPYuuACzTrLSQrRRLbE2ZHn2dVRRviGwncWpKmNHPzKe8a7TP9WLaMCgiQZB1oLTvG3n77fWzUcfSz4eze39u?cluster=devnet)

<details>
<summary>실제 앱 화면</summary>

[![항차 시뮬레이터의 연료비 비교와 항로 지도](docs/images/voyage-overview.png)](https://tidedeal.vercel.app/)

[![정산 데모의 부분 지급과 최종 정산 화면](docs/images/partial-settlement.png)](https://tidedeal.vercel.app/demo)

</details>

## 현재 범위

- 항차 개요는 부산항만공사 입출항 신고 기록 한 건을 표시합니다. 항로, 연료비, 체선료와 정산 금액은 모의 가정에 따릅니다. 지도 지형은 [Natural Earth 1:110m Land](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)를 사용합니다.
- 정산 방향은 용선자에서 선주로 제한합니다. 원문은 브라우저와 당사자 간 파일로 관리하고, 온체인에는 해시와 정산 상태를 저장합니다.
- 로컬 테스트와 Devnet 정산 거래를 검증했으며, Vercel 공개 데모에서 정산 결과와 Explorer 영수증을 볼 수 있습니다.
- 잠금 파일의 Anchor·Solana 호환 의존성에는 `npm audit`가 보고하는 전이 의존성 보안 항목이 있습니다. 해커톤 테스트 네트워크만 대상으로 합니다.

## 개발 안내

로컬 재현, 빌드·배포 절차와 두 정산 사례의 전체 거래 기록을 확인할 수 있습니다. [개발 안내](docs/development.md)
