$ErrorActionPreference='Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
 $fx=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
 $csc=Join-Path $fx 'csc.exe'
 $refs=@('WindowsBase','PresentationCore','PresentationFramework')|ForEach-Object { '/reference:'+(Join-Path $fx "WPF\$_.dll") }
 $opts=@('/nologo','/target:winexe','/platform:x64','/codepage:65001','/optimize+','/reference:Microsoft.CSharp.dll','/reference:System.Net.Http.dll','/reference:System.Xaml.dll','/reference:System.Windows.Forms.dll','/reference:System.Web.Extensions.dll','/resource:ide\Studio.xaml,Studio.xaml','/out:ProjectX-Studio.exe')
 if(Test-Path -LiteralPath ProjectX-Studio.exe){throw 'Build in a fresh directory'}
 & $csc @opts @refs ide\*.cs
 if ($LASTEXITCODE -ne 0){throw "Cannot build desktop IDE"}
} finally { Pop-Location }
