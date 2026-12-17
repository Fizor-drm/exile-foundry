# Run from repository root in a VS x64 Native Tools shell with PowerShell 7.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$lock = Get-Content engine/version-lock.json -Raw | ConvertFrom-Json
New-Item -ItemType Directory .local -Force | Out-Null
if (!(Test-Path .local/pob)) {
    git clone --depth 1 --branch $lock.version $lock.source .local/pob
}
if ((git -C .local/pob rev-parse HEAD) -ne $lock.commit) { throw 'engine_version_mismatch' }
if (!(Test-Path .local/jit)) {
    git init .local/jit
    git -C .local/jit fetch --depth 1 https://github.com/LuaJIT/LuaJIT.git $lock.luajit_commit
    git -C .local/jit checkout --detach FETCH_HEAD
}
if ((git -C .local/jit rev-parse HEAD) -ne $lock.luajit_commit) { throw 'LuaJIT mismatch' }
Push-Location .local/jit/src
$previousPath = $env:Path
try {
    $env:Path = "$PWD;$previousPath"
    cmd.exe /d /c .\msvcbuild.bat
    .\luajit.exe -v
} finally {
    $env:Path = $previousPath
    Pop-Location
}
