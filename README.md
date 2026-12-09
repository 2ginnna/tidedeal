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

두 사례의 거래는 Solana Devnet에서 최종 확정됐으며, 표의 금액은 모두 테스트 토큰입니다.

![수수료 재계산 사례에서 테스트 토큰 5,000개를 선주 선지급 2,500개, 추가 지급 400개, 수수료 800개, 용선자 반환 1,300개로 배분했습니다.](docs/images/devnet-settlement.png)

용선자가 예치한 토큰 중 양측이 합의한 금액부터 선주에게 지급합니다. 수정 보고서를 양측이 다시 승인하면, 프로그램은 이미 지급한 금액을 빼고 남은 보상금과 수수료, 반환액을 한 거래에서 처리합니다.

| 단계 | 수수료 재계산 사례 | 수수료 상한 적용 사례 |
| --- | --- | --- |
| 1. 부분 지급 | [선주에게 2,500개 지급](https://explorer.solana.com/tx/4NGYH6nkU7xrixUjMX2jTjXJNw6oviY4QtwLvvyKoqhJHGDc3pQoQynGQPQ1XQm7GMRj6AKvZHRcrg5bZD47Gbp1?cluster=devnet) | [선주에게 2,500개 지급](https://explorer.solana.com/tx/3cGmkCKupJtSvgM8UMvC3HMhjqiraJPjw7ogvHJ4s2W589ZdpnX6zXEhrRuruec847hWpiqU4p5Wjgo4eFhcCgar?cluster=devnet) |
| 2. 수정 보고서 제출 | [보고서 버전 2 제출](https://explorer.solana.com/tx/2365tqD3Vw3JLuQBdyJqwF6uwWRubo7Wfnc1vtNZs8p8KWvZTNSz6mNhtR5724qoLLbMpqHvVD2iLMVMYsKjMQu2?cluster=devnet) | [보고서 버전 2 제출](https://explorer.solana.com/tx/2WZPMgno5cB8fmwYmASipsynXR2bANxy1hwegekf5FqwHDmHj4dDiUGeowNnU4khfgvZ837XFxm5JJSTPx5TJ9iP?cluster=devnet) |
| 3. 양측 재승인 | [보고서 재승인 및 수수료 800개 확정](https://explorer.solana.com/tx/2pyEXoRzt1nafy7v4Cf96uSxzLQcxCa4n9oAetS3Q49TKC9UbDFdUi5q77kFp13e7BMdcjw8VHz8H6Z5GePa8Ghq?cluster=devnet) | [보고서 재승인 및 수수료 1,000개 확정](https://explorer.solana.com/tx/oAqHmQF55PdaLxwU3jnLhuAYXQispjJWBnird1rsZb8h7HpPouNGnR3TSkoYxTyEji1zKyeUcYDPQqfVFaLx4fN?cluster=devnet) |
| 4. 잔액 지급 | [선주에게 400개 추가 지급 및 용선자에게 1,300개 반환](https://explorer.solana.com/tx/5vCAPYuuACzTrLSQrRRLbE2ZHn2dVRRviGwncWpKmNHPzKe8a7TP9WLaMCgiQZB1oLTvG3n77fWzUcfSz4eze39u?cluster=devnet) | [선주에게 700개 추가 지급 및 용선자에게 800개 반환](https://explorer.solana.com/tx/2CNrX7FrEH28tx6WMcWuS667tT2UqfU8LRqYzyhfxNAU3iYyRj3vjcM72agWjrVx7KRs9z3bc9iuDJyyvNf5rqNa?cluster=devnet) |

<details>
<summary>실제 앱 화면</summary>

[![항차 시뮬레이터의 연료비 비교와 항로 지도](docs/images/voyage-overview.png)](https://tidedeal.vercel.app/)

[![정산 데모의 부분 지급과 최종 정산 화면](docs/images/partial-settlement.png)](https://tidedeal.vercel.app/demo)

</details>

## 1. 프로젝트 준비와 계약 빌드

Node.js 24, Git, Python 3.10 이상을 준비하세요. 저장소를 내려받은 뒤 프로젝트 루트에서 시작합니다.

```bash
git clone https://github.com/2ginnna/tidedeal.git
cd tidedeal
```

Windows에서는 관리자 PowerShell에서 `wsl --install -d Ubuntu`로 Ubuntu를 설치하고 재부팅합니다. Ubuntu 터미널에서 Windows 작업 폴더를 열거나 그 환경에 저장소를 내려받으세요. [Anchor 설치 가이드](https://www.anchor-lang.com/docs/installation)에 따라 Rust, Anchor 1.2.2, Agave 4.1.2를 설치한 뒤 Linux, WSL 또는 macOS 터미널의 프로젝트 루트에서 실행합니다.

```bash
cargo build-sbf --tools-version v1.57 --arch v3 -- --locked
mkdir -p target/idl
for program in tidedeal tidedeal_v2; do
  anchor idl build -p "$program" -o "target/idl/$program.json" -- --locked
  cp "target/idl/$program.json" "web/src/idl/$program.json"
done
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r tests/requirements.txt
python -m unittest discover -s tests -v
```

계약 빌드가 성공하면 `target/deploy/tidedeal.so`와 `target/deploy/tidedeal_v2.so`가 생깁니다. 테스트는 기존과 신규 계약을 함께 실행합니다. `%LOCALAPPDATA%\TideDeal\toolchain`에 Windows 네이티브 도구가 이미 준비된 환경에서는 프로젝트 루트에서 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-contract.ps1`로도 빌드할 수 있습니다.

## 2. 브라우저에서 데모 실행하기

두 PowerShell 창을 열고 데모 중에는 둘 다 켜 두세요.

**첫 번째 창 · 프로젝트 루트에서 Solana 로컬 런타임 실행**

```powershell
python -m pip install --user -r tests/requirements.txt
python scripts/local-demo.py
```

**두 번째 창 · Next.js**

```powershell
Set-Location web
npm.cmd ci
$env:NEXT_PUBLIC_TIDEDEAL_CLUSTER = 'localnet'
$env:NEXT_PUBLIC_TIDEDEAL_RPC = 'http://127.0.0.1:8899'
npm.cmd run dev -- --hostname 127.0.0.1 --port 3001
```

두 번째 창은 프로젝트 루트에서 시작합니다. Linux, WSL 또는 macOS에서는 활성화한 Python 가상환경에서 런타임을 실행하고, 웹 터미널에서는 `npm.cmd`를 `npm`으로, `$env:이름 = '값'`을 `export 이름='값'`으로 바꿉니다.

[TideDeal 로컬 데모](http://127.0.0.1:3001/#contract)를 여세요. 이 모드의 데모 지갑은 브라우저 탭 메모리에서 생성됩니다. 새로고침하면 키가 사라지며, 로컬 런타임을 재시작하면 기존 계약·토큰·거래 영수증도 사라집니다. 데모 서비스는 `127.0.0.1`에만 열립니다. 포트 8899 또는 3001이 사용 중이면 이 프로젝트가 해당 포트에서 이미 실행 중인지 먼저 확인하세요.

### 확정 지급 보호 데모

[공개 정산 데모](https://tidedeal.vercel.app/demo)에서 지갑 연결 없이 Devnet의 확정 거래를 볼 수 있습니다. 수수료 재계산과 상한 적용 사례에서 부분 지급, 수정 보고서 제출, 양측 재승인, 잔액 지급을 순서대로 확인하고 각 단계의 Solana Explorer 링크를 열 수 있습니다.

[로컬 정산 화면](http://127.0.0.1:3001/demo)은 프로그램 `tidedeal_v2`로 새 거래를 실행합니다. 위 빌드 명령으로 두 프로그램을 빌드한 다음 로컬 런타임을 시작하세요. **로컬 데모 지갑 준비**를 누르면 선주, 용선자, 검증자, 대체 검증자, 판단자, 대체 판단자 역할을 바꿔가며 시연할 수 있습니다.

- **확정 지급과 환불** — 양측이 동일한 보고서 버전을 승인하면 지급액이 확정됩니다. 이후 기한이 지나도 누구나 약정된 지급을 실행할 수 있습니다. 용선자는 양측이 취소에 합의했거나 독립 절차에서 지급 의무 없음이 결정된 건만 환불받습니다.
- **분쟁과 보고서** — 결과 확정 전 이의를 제기할 수 있습니다. 수정 보고서의 새 버전은 새로운 양측 승인을 요구합니다. 노트 원문은 당사자끼리 JSON 파일로 공유하고 프로그램은 버전과 해시를 기록합니다.
- **무응답과 대체 절차** — 보고서 누락, 승인 무응답, 장기 분쟁은 약정한 기한부터 독립 판단으로 이관할 수 있습니다. 1차 판단 기간이 지나면 사전에 정한 대체 판단자가 담당합니다. 검증자가 보완하지 못하면 대체 검증자가 독립 절차에서 자료를 제출할 수 있습니다. 모든 지정 주체가 응답하지 않으면 예치금은 보호 상태에 머뭅니다. 실제 거래에는 사건을 인수할 외부 절차가 필요합니다.
- **부분 정산** — 보고서 검토 또는 분쟁 중 한쪽이 부분 지급액에 서명하고 상대방이 동일한 제안에 서명하면 선주에게 즉시 지급됩니다. 서명 대기 중인 제안은 제안자가 철회할 수 있고, 분쟁 전환이나 새 보고서 제출 시 무효화됩니다. 누적 선지급액은 현재 보고서 기준 보상액과 수수료 상한을 남겨 둔 예치 한도를 모두 충족해야 합니다.
- **최종 계산** — 최종 보고서나 독립 결정에 따른 공동 순이익과 약정 수수료 상한으로 수수료를 한 번 계산합니다. 선주에게는 최종 보상액에서 누적 선지급액을 뺀 금액을 지급하며, 잔액은 용선자에게 반환합니다. 선지급 이후에는 전액 환불이 불가능합니다. 최종 산정액이 선지급액보다 낮으면 그 결과를 확정할 수 없고, 수정 보고서나 독립 결정이 필요합니다. 약정 조건을 만족하는 결과가 없으면 미집행 예치금은 보호 상태에 머뭅니다.
- **범위** — 시험 토큰으로 프로그램 동작을 검증했습니다. 실제 해운계약의 법적 효력과 상용 결제는 검증되지 않았습니다.

부분 정산을 시연하려면 보고서를 제출한 뒤 선주 역할로 테스트 토큰 2,500개를 제안하고 용선자 역할로 승인합니다. 두 사람이 같은 보고서를 최종 승인한 뒤 정산을 실행하면 총 보상 3,500개 중 남은 1,000개가 지급되고, 수수료 1,000개와 반환액 500개가 처리됩니다.

### 초기 계약 참고 기록

초기 계약의 정산 영수증 화면을 지갑 연결 없이 확인할 수 있습니다. Devnet 조회 실패 시 화면에 로컬 LiteSVM에서 실행한 정산 영수증이 표시됩니다. [로컬 V1 참고 화면](http://127.0.0.1:3001/demo/v1) · [V1 Devnet 정산 거래](https://explorer.solana.com/tx/5PTsXh28JXz643uE4tZhUJRVGfW3u5v39YFNFrozu8SNF932jskZnkQvvaYZSWEu1Uw82mokCrNFwsbMLXgNBUcG?cluster=devnet)

1. `Baseline anchorage wait`를 12h에 두세요. 연료비 절감 `$12,000`, 공동 순편익 `$10,000`이 표시됩니다.
2. **Prepare local demo wallets → Create draft → Sign terms**를 누릅니다. 선주가 초안을 만들고 동의합니다.
3. 상단에서 **Charterer demo wallet → Sign terms → Fund escrow**를 선택합니다. 5,000 테스트 토큰이 예치됩니다.
4. **Verifier demo wallet → Use simulated report → Attest outcome**을 선택합니다. 보고서는 합의된 항차 조건으로 생성되며 정확한 손익·보상·수수료를 포함합니다.
5. **Shipowner demo wallet**과 **Charterer demo wallet**에서 각각 화면의 정산 금액을 확인하고 **Approve verified outcome**을 누릅니다.
6. **Settle contract → View transaction**을 누릅니다. 선주 보상 3,500, 수수료 1,000, 용선자 환불 500 테스트 토큰이 처리됩니다. 로컬 Explorer는 거래 서명과 실행 로그를 표시합니다. 런타임이 실행 중이면 공유 계약 링크를 다시 열어도 최종 거래를 조회할 수 있습니다.
7. 차단 시연을 하려면 **New draft**에서 **Shipowner demo wallet**로 바꾸고 `Baseline anchorage wait`를 2h, `Escrow cap`을 1,500으로 설정합니다. 새 계약에 양측이 서명하고 예치한 뒤 **Open dispute**를 누릅니다. 두 당사자가 **Approve refund**에 서명하면 **Release refund**가 가능합니다.

프론트엔드 검증 명령은 저장소의 **`web/`**에서 실행합니다.

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

## 3. Devnet에 프로그램 배포하기

별도로 Devnet 데모를 구성할 때는 저장소 외부에 프로그램과 배포 지갑 키를 생성합니다. **프로젝트 루트**의 Linux, WSL 또는 macOS 터미널에서 실행합니다.

```bash
tide_keys="$HOME/.config/tidedeal"
mkdir -p "$tide_keys"
solana-keygen new --outfile "$tide_keys/devnet-deployer.json"
solana-keygen new --outfile "$tide_keys/tidedeal-program.json"
devnet='https://api.devnet.solana.com'
deployer="$tide_keys/devnet-deployer.json"
program_key="$tide_keys/tidedeal-program.json"
solana-keygen pubkey "$program_key"
solana --url "$devnet" genesis-hash
solana --url "$devnet" --keypair "$deployer" address
solana --url "$devnet" --keypair "$deployer" balance
```

출력한 새 프로그램 공개키를 `declare_id!`, `Anchor.toml`의 두 주소, `tests/test_protocol.py`, `scripts/local-demo.py`에 반영한 뒤 1단계로 돌아가 다시 빌드하고 IDL을 복사합니다. [Solana Devnet Faucet](https://faucet.solana.com/)에서 배포 지갑의 공개 주소에 테스트 SOL을 요청하세요. 각 역할 지갑에도 거래 수수료용 Devnet SOL이 필요합니다. Genesis hash가 `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`이고 필요한 테스트 SOL이 있으면 같은 터미널에서 배포할 수 있습니다.

```bash
solana --url "$devnet" --keypair "$deployer" program deploy --program-id "$program_key" target/deploy/tidedeal.so
solana --url "$devnet" --keypair "$deployer" program show "$(solana-keygen pubkey "$program_key")"
```

Devnet 데모에는 테스트 SPL mint를 사용하세요. 이 예에서는 `spl-token`으로 테스트 mint를 준비합니다. `TEST_MINT_PUBLIC_ADDRESS`와 `CHARTERER_PUBLIC_ADDRESS`는 출력된 mint와 용선자 지갑의 공개 주소로 바꿉니다.

```bash
spl-token --url "$devnet" --fee-payer "$deployer" --owner "$deployer" create-token --decimals 6
mint='TEST_MINT_PUBLIC_ADDRESS'
charterer='CHARTERER_PUBLIC_ADDRESS'
spl-token --url "$devnet" --fee-payer "$deployer" --owner "$deployer" create-account "$mint"
spl-token --url "$devnet" --fee-payer "$deployer" --owner "$deployer" mint "$mint" 6000
spl-token --url "$devnet" --fee-payer "$deployer" --owner "$deployer" transfer "$mint" 6000 "$charterer" --fund-recipient --allow-unfunded-recipient
```

`web/.env.example`을 `web/.env.local`로 복사하세요. `NEXT_PUBLIC_TIDEDEAL_CLUSTER=devnet`, `NEXT_PUBLIC_TIDEDEAL_RPC=https://api.devnet.solana.com`, `NEXT_PUBLIC_TIDEDEAL_TEST_MINT=<TEST_MINT>`를 설정합니다. `NEXT_PUBLIC_TIDEDEAL_FEE_RECIPIENT`에는 수수료 수취용 별도의 테스트 지갑 공개 주소를 지정할 수 있습니다. `localnet` 환경변수를 설정했던 창은 닫고 새 창에서 `npm.cmd run dev`로 실행하세요.

V1 참고 화면의 영수증을 변경하려면 `NEXT_PUBLIC_TIDEDEAL_DEVNET_PROGRAM`에 배포 프로그램 주소, `NEXT_PUBLIC_TIDEDEAL_DEMO_VOYAGE`에 완료 계약 주소, `NEXT_PUBLIC_TIDEDEAL_DEMO_SIGNATURE`에 최종 정산 거래 서명을 설정하세요. 웹 앱을 다시 실행하거나 빌드하면 읽기 전용 화면에서 지정한 계약과 지급 내역을 검증합니다. 기본값은 [초기 정산 계약과 거래](web/src/lib/devnet-demo.json)입니다.

새 정산 흐름을 Devnet에 열 때는 `tidedeal_v2.so`를 별도 프로그램 ID로 배포하고 `NEXT_PUBLIC_TIDEDEAL_V2_DEVNET_PROGRAM`과 `NEXT_PUBLIC_TIDEDEAL_V2_TEST_MINT`를 설정하세요. 기존 공개 영수증 설정과 별도로 관리합니다. 배포 전에 해당 프로그램 ID와 IDL의 일치 여부 및 두 정산 흐름을 Devnet에서 확인하세요.

부분 정산이 포함된 V2 프로그램을 Devnet에 배포하고 부분 지급과 최종 정산을 검증한 뒤에만 웹 배포의 `NEXT_PUBLIC_TIDEDEAL_V2_PARTIAL`을 `1`로 설정하세요. 기존 V2 계약 주소와 약정 해시는 유지됩니다. 새 부분 정산 제안이 처음 등록될 때만 제안자의 서명과 SOL로 기존 계정에 지급 기록 공간을 추가합니다.

Wallet Standard 호환 브라우저 확장 지갑에서 테스트 네트워크를 켜고 선주, 용선자, 검증자의 주소가 각각 다른지 확인하세요. **Copy link**로 각 브라우저 프로필에서 같은 계약을 엽니다. 초안 생성자가 **Download terms**로 약정 JSON을 세 역할에 공유합니다. 검증자는 약정 파일을 가져와 대조한 뒤 결과를 제출하고 **Download report**로 검증 보고서 JSON을 당사자에게 전달합니다. 두 당사자는 원본 약정과 보고서를 가져와 계약 조건·항차 기준·정산 금액이 일치할 때 승인합니다. **View transaction**은 Devnet Solana Explorer를 엽니다. 초기 데모의 요약문 전용 TXT 보고서에는 금액 검증에 필요한 필드가 없으므로 추가 승인이 필요한 계약은 새 약정으로 진행하세요. [Solana 클러스터 안내](https://solana.com/developers/docs/references/clusters)

## 4. GitHub와 Vercel 배포

`.env.local`, 배포 키, 빌드 결과는 `.gitignore`에 등록되어 있습니다. 커밋 전에 `git diff --cached --name-only`로 포함된 파일을 확인하세요.

공개 사이트는 `web/`을 Vercel에 배포합니다. GitHub `Actions`에서 `Verify TideDeal` 결과를 볼 수 있습니다. 별도 Vercel 프로젝트를 GitHub에 연결할 때는 **Root Directory**를 `web`, **Node.js Version**을 `24.x`로 설정하세요. [Vercel GitHub 연동](https://vercel.com/docs/git/vercel-for-github)

## 현재 범위

- 항차 개요는 부산항만공사 입출항 신고 기록 한 건을 표시합니다. 항로, 연료비, 체선료와 정산 금액은 모의 가정에 따릅니다. 지도 지형은 [Natural Earth 1:110m Land](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)를 사용합니다.
- 정산 방향은 용선자에서 선주로 제한합니다. 원문은 브라우저와 당사자 간 파일로 관리하고, 온체인에는 해시와 정산 상태를 저장합니다.
- 로컬 테스트와 Devnet 정산 거래를 검증했으며, Vercel 공개 데모에서 정산 결과와 Explorer 영수증을 볼 수 있습니다.
- 잠금 파일의 Anchor·Solana 호환 의존성에는 `npm audit`가 보고하는 전이 의존성 보안 항목이 있습니다. 해커톤 테스트 네트워크만 대상으로 합니다.
