# Build only on Windows. Use a fresh directory for each reviewed release.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$directory = New-Item -ItemType Directory -Path $OutputDirectory
$target = Join-Path $directory.FullName 'builder-worker.exe'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /optimize+ /platform:x64 /reference:System.Web.Extensions.dll "/out:$target" (Join-Path $PSScriptRoot 'Worker.cs')
if ($LASTEXITCODE) { throw 'Worker compilation failed' }
Get-FileHash -Algorithm SHA256 -LiteralPath $target
