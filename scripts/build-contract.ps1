# Run from the repository root. Standard Visual Studio Build Tools and an
# installed Solana toolchain can also be used via the commands in README.md.
$ErrorActionPreference = 'Stop'
$toolchain = Join-Path $env:LOCALAPPDATA 'TideDeal\toolchain'
$platform = Join-Path $toolchain 'platform-tools-v1.57'
$platformRust = Join-Path $platform 'rust\bin'
$agave = Join-Path $toolchain 'solana-release\bin'
$env:CARGO_HOME = Join-Path $toolchain 'cargo'
$env:RUSTUP_HOME = Join-Path $toolchain 'rustup'
$env:Path = "$platformRust;$agave;$toolchain;$env:CARGO_HOME\bin;$env:Path"
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $platform 'llvm\bin\lld-link.exe'
$env:LIB = "$toolchain\msvc\crt\lib\x86_64;$toolchain\msvc\sdk\lib\um\x86_64;$toolchain\msvc\sdk\lib\ucrt\x86_64"

cargo build-sbf --no-rustup-override --skip-tools-install --tools-version v1.57 --arch v3 -- --locked
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

New-Item -ItemType Directory -Path 'target/idl' -Force | Out-Null
foreach ($program in @('tidedeal', 'tidedeal_v2')) {
    anchor idl build -p $program -o "target/idl/$program.json" -- --locked
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
