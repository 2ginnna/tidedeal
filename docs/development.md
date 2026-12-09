# TideDeal 개발 안내

브라우저에서 바로 보려면 [공개 정산 데모](https://tidedeal.vercel.app/demo)를 여세요. 아래 절차로는 로컬에서 새 계약을 만들고 각 역할로 서명할 수 있습니다.

## 계약 빌드

Node.js 24, Git, Python 3.10 이상을 준비하세요. 계약을 빌드하려면 Linux, macOS 또는 WSL에 Rust, Anchor 1.2.2, Agave 4.1.2가 필요합니다. [Anchor 설치 안내](https://www.anchor-lang.com/docs/installation)

```bash
git clone https://github.com/2ginnna/tidedeal.git
cd tidedeal
cargo build-sbf --tools-version v1.57 --arch v3 -- --locked
```

빌드한 프로그램 두 개는 `target/deploy/`에 생깁니다. 웹에서 쓰는 IDL은 `web/src/idl/`에 들어 있습니다. 프로그램 인터페이스를 바꿨다면 저장소 루트에서 IDL도 다시 생성하세요.

```bash
mkdir -p target/idl
for program in tidedeal tidedeal_v2; do
  anchor idl build -p "$program" -o "target/idl/$program.json" -- --locked
  cp "target/idl/$program.json" "web/src/idl/$program.json"
done
```

Windows에서 WSL이 필요하면 관리자 PowerShell에서 `wsl --install -d Ubuntu`를 실행하고, 재부팅한 뒤 Ubuntu 터미널에서 위 절차를 진행하세요. `%LOCALAPPDATA%\TideDeal\toolchain`에 이 프로젝트의 Windows용 도구가 이미 설치돼 있다면 저장소 루트에서 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-contract.ps1`로도 빌드할 수 있습니다.

## 로컬 데모

터미널 두 개를 저장소 루트에서 열고 데모가 끝날 때까지 켜 두세요.

**첫 번째 터미널 · LiteSVM 런타임**

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r tests/requirements.txt
python scripts/local-demo.py
```

**두 번째 터미널 · 웹 앱**

```bash
cd web
npm ci
export NEXT_PUBLIC_TIDEDEAL_CLUSTER=localnet
export NEXT_PUBLIC_TIDEDEAL_RPC=http://127.0.0.1:8899
npm run dev -- --hostname 127.0.0.1 --port 3001
```

<details>
<summary>Windows PowerShell에서 실행</summary>

첫 번째 창에서 LiteSVM을 실행합니다.

```powershell
python -m pip install --user -r tests/requirements.txt
python scripts/local-demo.py
```

두 번째 창에서 웹 앱을 시작합니다.

```powershell
Set-Location web
npm.cmd ci
$env:NEXT_PUBLIC_TIDEDEAL_CLUSTER = 'localnet'
$env:NEXT_PUBLIC_TIDEDEAL_RPC = 'http://127.0.0.1:8899'
npm.cmd run dev -- --hostname 127.0.0.1 --port 3001
```

</details>

### 선주에게 먼저 지급하고 나머지 정산하기

[로컬 정산 화면](http://127.0.0.1:3001/demo)을 열고 **로컬 데모 지갑 준비**를 누르세요.

1. 선주로 초안을 만들고, 선주와 용선자 역할로 바꿔 가며 각각 **약정에 서명**을 누릅니다. 용선자로 **에스크로에 예치**를 누르면 테스트 토큰 5,000개가 예치됩니다.
2. 검증자로 전환합니다. 기본 금액을 유지하고 **증빙 설명 또는 결정 근거**에 시연용 메모를 적은 뒤 **보고서 제출**을 누릅니다.
3. 선주로 부분 지급액 2,500을 입력해 **부분 지급 제안에 서명**합니다. 용선자로 전환해 **제안 금액 승인 및 지급**을 누릅니다.
4. 두 역할에서 각각 **현재 보고서 승인**을 누른 뒤 **확정 금액 지급 실행**을 선택합니다. 선주가 1,000개를 더 받고, 수수료 1,000개와 용선자 반환액 500개가 처리됩니다.

기본 보고서 검토 시간은 60초입니다. 천천히 시연하려면 초안을 만들 때 검토 시간을 늘리세요. 브라우저를 새로고침하면 데모 지갑이 사라지고, LiteSVM을 재시작하면 계약과 거래 내역도 초기화됩니다.

초기 프로그램은 [로컬 항차 화면의 계약 패널](http://127.0.0.1:3001/#contract)에서 실행할 수 있습니다. 완료된 예시는 [V1 정산 화면](https://tidedeal.vercel.app/demo/v1)과 [Devnet 영수증](https://explorer.solana.com/tx/5PTsXh28JXz643uE4tZhUJRVGfW3u5v39YFNFrozu8SNF932jskZnkQvvaYZSWEu1Uw82mokCrNFwsbMLXgNBUcG?cluster=devnet)에 있습니다.

## 테스트

계약을 빌드한 뒤 저장소 루트에서 테스트를 실행하세요. 데모용 Python 가상환경을 이미 만들었다면 같은 환경을 사용하면 됩니다.

```bash
python -m pip install -r tests/requirements.txt
python -m unittest discover -s tests -v
```

`web/`에서는 다음 명령으로 화면과 입항 비용 계산을 확인합니다.

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

PowerShell에서는 위 명령의 `npm`을 `npm.cmd`로 바꾸면 됩니다. CI에서도 두 프로그램과 IDL, 웹 앱을 검사합니다. [Verify TideDeal](https://github.com/2ginnna/tidedeal/actions/workflows/verify.yml)

## 별도 Devnet 배포

1. 배포자와 프로그램의 키 파일을 저장소 밖에 만들고 배포자에게 테스트 SOL을 넣습니다. 새 프로그램 ID를 프로그램의 `declare_id!`, `Anchor.toml`, 해당 [계약 테스트](../tests/)와 [로컬 런타임](../scripts/local-demo.py)에 반영합니다. [Devnet Faucet](https://faucet.solana.com/)
2. 프로그램과 IDL을 다시 빌드합니다. `solana --url devnet --keypair <배포자 키 파일> program deploy --program-id <프로그램 키 파일> target/deploy/tidedeal_v2.so`로 배포합니다. V1도 배포할 경우 별도 프로그램 키와 `tidedeal.so`를 사용합니다.
3. 테스트 SPL 토큰을 만들고 용선자 지갑에 예치할 만큼 보냅니다. 서명에 참여하는 지갑에도 거래 수수료용 테스트 SOL을 넣습니다.
4. [환경 변수 예시](../web/.env.example)를 `web/.env.local`로 복사합니다. `NEXT_PUBLIC_TIDEDEAL_CLUSTER=devnet`과 Devnet RPC를 설정한 뒤 `NEXT_PUBLIC_TIDEDEAL_V2_DEVNET_PROGRAM`, `NEXT_PUBLIC_TIDEDEAL_V2_TEST_MINT`에 새 주소를 넣습니다. 부분 지급과 최종 정산을 Devnet에서 확인한 뒤 `NEXT_PUBLIC_TIDEDEAL_V2_PARTIAL=1`로 설정합니다.
5. 웹을 배포할 때 Vercel의 Root Directory를 `web`, Node.js 버전을 `24.x`로 지정합니다.

공개 V2 화면의 두 정산 사례와 거래 서명은 [데모 데이터](../web/src/lib/devnet-partial-demo.json)에 있습니다. V1 참고 영수증은 `NEXT_PUBLIC_TIDEDEAL_DEMO_VOYAGE`, `NEXT_PUBLIC_TIDEDEAL_DEMO_SIGNATURE`로 바꿀 수 있습니다. V1 프로그램 주소와 테스트 토큰은 `NEXT_PUBLIC_TIDEDEAL_DEVNET_PROGRAM`, `NEXT_PUBLIC_TIDEDEAL_TEST_MINT`에서 설정합니다.
