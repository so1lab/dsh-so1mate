#requires -Version 7.4
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $Out){throw "Use a new output directory"}
[void][IO.Directory]::CreateDirectory($Out)
$csc="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$common=@('/nologo','/platform:x64','/optimize+','/codepage:65001','/nowarn:0649',
 '/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.Net.Http.dll',
 "/win32manifest:$PSScriptRoot\manifest.xml","/resource:$PSScriptRoot\Windows.pub.xml,So1Mate.Windows.PublicKey")
& $csc @common /target:winexe /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:Microsoft.CSharp.dll "/out:$Out\So1MateSetup.exe" "$PSScriptRoot\UpdateStore.cs" "$PSScriptRoot\WindowsFeed.cs" "$PSScriptRoot\Setup.cs" "$PSScriptRoot\StartMenu.cs"
if($LASTEXITCODE){throw 'Failed to compile setup'}
