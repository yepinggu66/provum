$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
$env:CGO_ENABLED = "0"
$env:GOTOOLCHAIN = "local"
$env:GOPROXY = "off"
function Check-BuildResult { if ($LASTEXITCODE -ne 0) { throw "Build failed." } }
if ((go env GOOS) -ne "windows" -or (go env GOARCH) -ne "amd64") { throw "Select windows/amd64 first." }
foreach ($name in @("pxvm.exe","ProjectX-Signal.exe","ProjectX-Sets.exe","kernel/Kernel.exe","scalar/Curve.exe","ProjectX-Studio.exe")) {
 if (Test-Path -LiteralPath $name) { throw "Use a new source directory. File already exists: $name" }
}
Push-Location native
try {
 go test -trimpath ./...
 Check-BuildResult
 go test -trimpath -tags desktop ./...
 Check-BuildResult
 go build -trimpath -tags desktop,windowapp -ldflags="-s -w -H windowsgui" -o boot/window.bin .
 Check-BuildResult
 go build -trimpath -tags studio -ldflags="-s -w" -o ../pxvm.exe .
 Check-BuildResult
 go build -trimpath -tags desktop -ldflags="-s -w -H windowsgui" -o ../ProjectX-Signal.exe .
 Check-BuildResult
} finally { Pop-Location }
Push-Location kernel
try {
 go test -trimpath ./...
 Check-BuildResult
 go build -trimpath -ldflags="-s -w" -o Kernel.exe .
 Check-BuildResult
} finally { Pop-Location }
Push-Location scalar
try {
 go test -trimpath ./...
 Check-BuildResult
 go build -trimpath -ldflags="-s -w" -o Curve.exe .
 Check-BuildResult
} finally { Pop-Location }
& .\ide\build.ps1
Check-BuildResult
python pack.py examples/sets.px ProjectX-Sets.exe
Check-BuildResult
.\pxvm.exe bootstrap
Check-BuildResult
