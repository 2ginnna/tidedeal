# TideDeal

배가 항구에 일찍 도착해도 부두가 비기 전까지는 기다려야 합니다. 속도를 낮춰 제때 도착하면 연료를 아낄 수 있지만, 그 이익이 배를 빌리는 용선자에게 돌아가고 배를 제공하는 선주가 손해를 보면 감속에 합의하기 어렵습니다.

TideDeal은 두 입항 방식의 예상 비용을 비교합니다. 선주와 용선자는 속도를 낮추기 전에 절감 이익을 어떻게 나눌지 정하고, 항해가 끝나면 Solana 프로그램에 미리 맡겨 둔 예치금에서 보상금을 지급합니다.

[정산 데모 보기 · 지갑 연결 없이](https://tidedeal.vercel.app/demo) · [항차 시뮬레이터 열기](https://tidedeal.vercel.app/)

![가오슝에서 부산까지 60시간 항해 후 12시간 대기하거나, 72시간 항해해 같은 시각에 접안합니다. 예상 연료 사용량은 66톤에서 약 46톤으로 줄어듭니다.](docs/images/arrival-timeline.png)

가오슝에서 부산까지 870해리를 가는 모의 항차입니다. 빠르게 60시간 항해하고 12시간 기다리든, 속도를 낮춰 72시간 항해하든 **배를 부두에 대는 시각은 같습니다**. 예상 연료 사용량은 66톤에서 약 46톤으로 줄어듭니다. 시뮬레이터에는 부산항만공사 입출항 기록 한 건도 표시합니다. [부산항만공사 데이터](https://www.data.go.kr/data/15150637/fileData.do) · [지도 데이터](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)

## 비용은 줄었는데, 누가 이익을 볼까?

![피치덱의 모의 항차입니다. 배분 전 선주는 2,000달러 손해, 용선자는 12,000달러 이익입니다. 정산 후 양쪽에 4,500달러씩 남고 수수료는 1,000달러입니다.](docs/images/sharing-economics.png)

피치덱의 가상 사례에서 두 회사의 이익을 합치면 **1만 달러**입니다. 배분 전에는 용선자가 1만 2천 달러를 아끼는 동안 선주는 2천 달러를 잃습니다. 용선자가 선주에게 보상금 6,500달러를 지급하고 수수료 1,000달러를 내면 두 회사에 각각 **4,500달러**가 남습니다.

해운 표준 계약을 만드는 BIMCO의 적시 입항 조항에도 용선자의 속도 조정 요청, 선주의 동의와 보상이 담겨 있습니다. Cargill은 3개 항만의 16개 상업 항차에서 접안 시간에 맞춰 입항하는 방식을 시험했습니다. [BIMCO 표준 조항](https://www.bimco.org/contractual-affairs/bimco-clauses/current-clauses/just-in-time-arrival-clause-for-voyage-charter-parties-2021/) · [Cargill 실증 보고서](https://globalmaritimeforum.org/insight/turning-waiting-time-into-savings-lessons-from-cargills-port-call-optimisation-pilot/)

## 예치금이 지급되기까지

![Solana Devnet 테스트 토큰 5,000개를 선주 부분 지급 2,500개, 선주 추가 지급 400개, 수수료 800개, 용선자 반환 1,300개로 나눴습니다.](docs/images/devnet-settlement.png)

**양측 합의 → 예치 → 부분 지급 → 수정 보고서 재승인 → 최종 정산**

Devnet 데모에서는 예치금 5,000개 중 선주와 용선자가 합의한 2,500개를 먼저 지급했습니다. 검증자가 보고서를 수정하자 두 사람이 새 버전을 승인했고, 프로그램은 먼저 준 금액을 뺀 나머지를 정산했습니다.

[부분 지급 거래](https://explorer.solana.com/tx/4NGYH6nkU7xrixUjMX2jTjXJNw6oviY4QtwLvvyKoqhJHGDc3pQoQynGQPQ1XQm7GMRj6AKvZHRcrg5bZD47Gbp1?cluster=devnet) · [수정 보고서 제출](https://explorer.solana.com/tx/2365tqD3Vw3JLuQBdyJqwF6uwWRubo7Wfnc1vtNZs8p8KWvZTNSz6mNhtR5724qoLLbMpqHvVD2iLMVMYsKjMQu2?cluster=devnet) · [양측 재승인](https://explorer.solana.com/tx/2pyEXoRzt1nafy7v4Cf96uSxzLQcxCa4n9oAetS3Q49TKC9UbDFdUi5q77kFp13e7BMdcjw8VHz8H6Z5GePa8Ghq?cluster=devnet) · [최종 정산 거래](https://explorer.solana.com/tx/5vCAPYuuACzTrLSQrRRLbE2ZHn2dVRRviGwncWpKmNHPzKe8a7TP9WLaMCgiQZB1oLTvG3n77fWzUcfSz4eze39u?cluster=devnet)

<details>
<summary>수수료 상한 적용 사례</summary>

계산된 수수료가 테스트 토큰 1,300개인 사례에 약정한 상한 1,000개를 적용했습니다. 선주는 먼저 2,500개, 최종 정산에서 700개를 받고 용선자에게 800개를 반환했습니다.

[부분 지급 거래](https://explorer.solana.com/tx/3cGmkCKupJtSvgM8UMvC3HMhjqiraJPjw7ogvHJ4s2W589ZdpnX6zXEhrRuruec847hWpiqU4p5Wjgo4eFhcCgar?cluster=devnet) · [수정 보고서 제출](https://explorer.solana.com/tx/2WZPMgno5cB8fmwYmASipsynXR2bANxy1hwegekf5FqwHDmHj4dDiUGeowNnU4khfgvZ837XFxm5JJSTPx5TJ9iP?cluster=devnet) · [양측 재승인](https://explorer.solana.com/tx/oAqHmQF55PdaLxwU3jnLhuAYXQispjJWBnird1rsZb8h7HpPouNGnR3TSkoYxTyEji1zKyeUcYDPQqfVFaLx4fN?cluster=devnet) · [최종 정산 거래](https://explorer.solana.com/tx/2CNrX7FrEH28tx6WMcWuS667tT2UqfU8LRqYzyhfxNAU3iYyRj3vjcM72agWjrVx7KRs9z3bc9iuDJyyvNf5rqNa?cluster=devnet)

</details>

<details>
<summary>실제 앱 화면</summary>

[![항차 시뮬레이터의 연료비, 입항 방식 비교와 항로 지도](docs/images/voyage-overview.png)](https://tidedeal.vercel.app/)

[![정산 데모의 부분 지급, 보고서 재승인과 잔액 지급 화면](docs/images/partial-settlement.png)](https://tidedeal.vercel.app/demo)

</details>

## Solana에서 하는 일

- **양측의 서명.** 부분 지급은 두 당사자가 같은 금액에 서명해야 실행됩니다. 보고서가 수정되면 양측이 새 버전을 승인해야 최종 금액이 확정됩니다.
- **예치금 배분.** 프로그램이 수수료 상한을 적용하고, 최종 보상금에서 이미 지급한 금액을 뺍니다. 남은 보상금, 수수료, 예치금 반환은 한 거래에서 함께 처리합니다.
- **보고서와 분쟁.** 보고서 원문은 당사자끼리 JSON 파일로 공유하고, 프로그램은 버전과 해시를 기록합니다. 분쟁이나 무응답이 약정 기한을 넘기면 사전에 지정한 판단자에게 넘길 수 있습니다.

정산 시연은 모의 항차와 Devnet 테스트 토큰을 사용합니다.

## 로컬 실행과 검증

로컬에서는 지갑 확장 프로그램 없이 선주·용선자·검증자 역할을 바꿔 가며 서명할 수 있습니다. 거래는 LiteSVM에서 실행되며 테스트에서 SPL 토큰 잔고를 확인합니다. [빌드·로컬 데모·배포 안내](docs/development.md)

코드부터 보려면 Next.js 화면은 [`web/`](web/), Anchor 정산 프로그램은 [`programs/tidedeal-v2/`](programs/tidedeal-v2/), 계약 테스트는 [`tests/`](tests/)에 있습니다. [GitHub Actions](https://github.com/2ginnna/tidedeal/actions/workflows/verify.yml)
