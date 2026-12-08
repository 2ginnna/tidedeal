# TideDeal 개발 계획

2026-12-08 · Windows x64 · 해커톤 MVP

## 1. 개발 환경 점검

| 항목 | 점검 결과 | MVP 선택 |
| --- | --- | --- |
| 저장소 | 개발 시작 시 기획 PDF 2개만 있었음 | 프로젝트 루트에 Git 저장소 초기화 |
| 프론트엔드 | Node.js 24.12.0, npm 11.6.2, Git 2.52.0 설치됨 | Next.js 16.5.1, React 19, TypeScript, Tailwind CSS 4, shadcn/ui |
| Solana 개발 | 처음에는 Rust·Anchor·Agave 미설치. WSL 실행 파일은 있으나 기능이 비활성화됨 | 관리자 권한 없이 설치 가능한 공식 Windows 배포본부터 검증. Anchor CLI 및 Rust 크레이트 1.2.2, Agave 4.1.2, SBF platform tools v1.57 |
| Solana 브라우저 연동 | Anchor TypeScript 1.2.2는 web3.js v1을 사용 | `@anchor-lang/core` 1.2.2, `@solana/web3.js` 1.99.0, `@solana/spl-token` 0.4.15, Wallet Standard 호환 React 어댑터 |
| 테스트 네트워크 | Devnet RPC의 genesis hash 확인. Windows Agave 검증기는 심볼릭 링크 및 원장 파일 권한 오류 | 공식 Windows SBF + LiteSVM으로 서명 테스트 및 로컬 브라우저 검증. 공개 Devnet은 테스트 SOL 확보 후 별도 배포 |
| 배포 | GitHub CLI 로그인 상태. 초기 저장소·Vercel 프로젝트 연결 전 | GitHub Actions로 검증, Vercel의 Node.js 24 환경에서 `web/` 빌드 |

CLI와 패키지 버전을 고정하고 잠금 파일을 보관한다. Windows 네이티브 빌드 경로에 OS 제약이 생기면 공식 Ubuntu WSL 또는 GitHub Actions Ubuntu에서 동일한 버전으로 검증한다. WSL 최초 활성화는 관리자 PowerShell에서 `wsl --install -d Ubuntu` 후 재부팅이 필요하다. [Anchor 설치 문서](https://www.anchor-lang.com/docs/installation) · [Anchor TypeScript 호환성](https://www.anchor-lang.com/docs/clients/typescript) · [Agave 배포본](https://github.com/anza-xyz/agave/releases/tag/v4.1.2) · [Microsoft WSL 설치](https://learn.microsoft.com/windows/wsl/install)

## 2. 요청 범위와 기획서 사용

채팅 요청에서 정한 계약 우선 구현, Devnet 또는 로컬 환경, 가상 자료 표시, 데이터베이스 제외를 작업 기준으로 삼는다. 사업기획서 3~5쪽과 원페이저의 부속합의 흐름, 가상 항차 경제성, 서명 역할을 제품 설계 입력으로 사용한다. 기획서의 병렬 개발 일정, 인터뷰, 제출, 제휴 및 RWA 심사 관련 문구는 사업 가설과 후속 활동이다.

데모는 가상의 부산 입항 벌크선 1척이다. ETA와 RTA, 기존 대기 시간, 기준 속도와 속도 하한, 연료 사용량 및 단가를 표시한다. 가상 후보 속도를 제한된 범위에서 비교하고, 항해 시간이 늘어날 때 사라지는 대기 시간과 예상 연료비 차이를 일정과 지도에 표시한다. 출발점과 도착점은 지도상의 지리 좌표를 사용하고 항로·선박·일정·연료 수치는 `Simulated voyage`라고 표시한다. 결과는 운항팀 검토를 위한 추정치다.

기획서의 예시는 연료비 절감 $12,000, 추가비용 $2,000, 체선료 이전 $9,000, 공동 순편익 $10,000이다. 정산 전 순이익은 선주 $1,000과 용선자 $9,000이다. 예시 수수료 10%와 50:50 배분이면 용선자가 선주에게 테스트 단위 3,500, 합의된 수수료 계정에 1,000을 지급한다. 두 당사자 순이익은 각각 $4,500이며 예치 한도가 5,000이면 나머지 500 테스트 단위를 용선자에게 돌려준다. 달러 표시는 가상 계산 값이며 에스크로 화면에는 테스트 토큰 단위를 별도로 표시한다.

초기에는 용선자 예치·선주 수취 방향을 지원한다. 계산 결과가 반대 지급 방향이거나 최소이익과 예치 한도를 충족하지 못하면 실행을 거부한다. 항만·AIS API, 상업 원문 저장소, 양방향 에스크로, 데이터 공급자 API, RWA 증서는 후속 범위로 둔다.

## 3. 저장소 구조와 작업 순서

| 경로 | 역할 |
| --- | --- |
| `programs/tidedeal/src` | Anchor 계약, 상태 전이, 정수 정산 계산 |
| `tests` | 로컬 LiteSVM에서 서명과 SPL 계정 잔고 확인 |
| `scripts` | 로컬 검증 및 Devnet 배포 재현 명령 |
| `web` | 영어 Next.js 관제·계약 화면, Wallet Standard 서명, Anchor IDL |
| `README.md` | 비개발자용 설치, 테스트, 지갑 준비, 환경변수, Devnet·Vercel 실행 안내 |

1. **환경과 범위.** 로컬 도구와 공식 문서 확인, PDF 검토, 계획 작성.
2. **계약과 실패 테스트.** SBF 빌드 후 LiteSVM에 프로그램 로드. 정상 지급과 환불 잔고, 잘못된 역할·계정·mint, 분쟁·만료·한도·중복을 검사한다. 8개 통과 후 프론트엔드 구현을 시작했다.
3. **항차 분석과 연결.** Navy·teal·cyan 터미널 화면에서 ETA/RTA, 절감 추정, 항로, 계약 생성을 제공한다. 계정의 실제 온체인 상태를 읽어 지갑별 작업을 표시한다. 테스트 계산, lint, 타입 검사, 프로덕션 빌드, 브라우저 확인을 실행한다.
4. **테스트 네트워크 데모.** Devnet genesis hash와 실행 가능한 프로그램을 확인하고 깨끗한 지갑 3개로 정상 정산 및 실패를 재현한다. 서명과 Explorer 링크의 클러스터를 확인한다. Vercel Preview는 실제 설정으로 검증하고, 연결 단계는 README에 기록한다. [Solana 클러스터](https://solana.com/developers/docs/references/clusters) · [Next.js 설치](https://nextjs.org/docs/app/getting-started/installation) · [shadcn/ui](https://ui.shadcn.com/docs/installation/next) · [Vercel GitHub 배포](https://vercel.com/docs/git/vercel-for-github)

로컬 검증 결과는 계약 테스트 9건, 항차 계산 테스트 3건, lint·타입 검사·프로덕션 빌드 통과다. 브라우저에서 세 지갑의 서명, 5,000 테스트 토큰 예치, 3,500·1,000·500 지급, 별도 분쟁 계약의 합의 환불과 로컬 Explorer 조회를 확인했다. Devnet 및 Vercel Preview 검증은 배포 단계에 남아 있다.

후속 검토에서 약정과 온체인 조건의 대조, 합의된 항차를 기준으로 한 검증 보고서, 초안 생성 전 예치 부족 표시, 계약 주소 기반 정산·환불 거래 조회를 추가했다. 보고서 해시는 계약 주소, 약정 해시, 합의된 항차 기준과 정산 금액을 포함한 JSON을 대상으로 한다.

## 4. 계약 규칙

- 항차 PDA는 선주 공개키와 16바이트 항차 식별자로 파생한다. 양 당사자, 독립 검증자, mint, 수수료 계정 소유자, 계약 해시, 기한, 지급 조건을 고정한다. 계약과 검증 원문은 브라우저에서 해시한다.
- `Draft → Signed → Funded → Attested → Settled`. 선주가 초안을 만들고 선주와 용선자가 각각 동의한다. 용선자가 약정 한도를 PDA vault에 예치한다. 검증자가 증빙 해시와 손익 수치를 제출하고 양 당사자가 해당 결과에 각각 최종 동의한다.
- 정산은 SPL 최소 단위 정수로 계산한다. 수수료와 선주 목표 몫의 소수점 이하는 내림하며 배분 잔여분은 용선자 몫에 남긴다. 지급·수수료·예치 잔액 반환·vault 닫기·상태 변경을 한 트랜잭션에서 처리한다. 수취 계정의 SPL mint·소유자·ATA를 모두 확인한다.
- 어느 당사자든 예치 후 완료 전에 분쟁으로 동결할 수 있다. 두 당사자가 환불에 동의하면 지급이 차단되고 조기 환불할 수 있다. 약정 기한에 도달하면 미정산 에스크로는 용선자가 회수할 수 있고, 분쟁 상태에도 같은 만료 환불 조건이 적용된다. 최종 정산 또는 환불 후 재지급이 불가능하다.

## 5. 기술 위험과 확인 방법

| 위험 | 확인 방법 |
| --- | --- |
| Windows 빌드 도구 및 SBF 호환성 | Anchor, `cargo build-sbf`, 플랫폼 Rust 버전을 분리해 기록. 빌드된 `.so`를 LiteSVM에서 로드 |
| 지급액 변조·역할 오용·계정 바꿔치기 | 서명자와 ATA 제약, 프로그램 내부 금액 산출, 독립 실패 테스트와 잔고 검사 |
| 중복 지급·동시 제출 | 단일 계약 PDA의 상태 검사와 vault 종료. 재호출 실패 확인 |
| 만료 시각 및 분쟁 | 클라이언트 표시와 별개로 온체인 Clock 사용. 약정 규칙을 사용자에게 표시 |
| RPC 또는 faucet 제한 | 로컬 LiteSVM과 자체 로컬 Explorer로 전체 흐름 재현. Devnet 공개 faucet이 airdrop을 거절해 현재 배포 잔고 0 SOL |
| 실제 자금 오사용 | 공개 데모 Devnet 고정, 로컬은 loopback 사용. 브라우저에서 genesis hash 확인 후 서명 활성화 |
| 키 및 상업 데이터 노출 | 배포 키는 저장소 밖. 키 파일과 로컬 환경설정은 Git 제외. 온체인에는 합의·증빙 해시 및 지급에 필요한 상태만 저장 |
