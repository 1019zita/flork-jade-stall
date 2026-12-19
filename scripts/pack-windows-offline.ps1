# Run after pnpm package:windows. Use the exact EXE and signed WebView2 redistributable from Tauri's build.
param(
    [string]$ReleaseDir = (Join-Path $PSScriptRoot '..\src-tauri\target\release'),
    [string]$MakeNSIS = (Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe')
)

$ErrorActionPreference = 'Stop'
$ReleaseDir = (Resolve-Path -LiteralPath $ReleaseDir).ProviderPath
$defines = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $ReleaseDir 'nsis\x64\installer.nsi') -Encoding UTF8) {
    if ($line -match '^!define (\w+) "([^"]*)"$') { $defines[$Matches[1]] = $Matches[2] }
}
if ($defines.PRODUCTNAME -ne 'FlorkPet' -or $defines.ARCH -ne 'x64' -or !$defines.WEBVIEW2APPGUID -or
    $defines.INSTALLWEBVIEW2MODE -ne 'offlineInstaller' -or $defines.VERSION -notmatch '^\d+\.\d+\.\d+$') {
    throw 'Expected a FlorkPet x64 offline build. Run pnpm package:windows first.'
}

$app = Get-Item -LiteralPath $defines.MAINBINARYSRCPATH
$runtime = Get-Item -LiteralPath $defines.WEBVIEW2INSTALLERPATH
if ($app.VersionInfo.ProductVersion -ne $defines.VERSION -or $runtime.Name -ne 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe') {
    throw 'Unexpected application version or runtime architecture.'
}
$signature = Get-AuthenticodeSignature -LiteralPath $runtime.FullName
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
    throw 'WebView2 must have a valid Microsoft signature.'
}

$version = $defines.VERSION
$stem = "FlorkPet_${version}_Windows_x64"
$setup = Get-Item -LiteralPath (Join-Path $ReleaseDir "bundle\nsis\FlorkPet_${version}_x64-setup.exe")
$dest = Join-Path $ReleaseDir "bundle\nsis\${stem}_offline.exe"
$options = @(
    '/V2', '/INPUTCHARSET', 'UTF8', "/DOUTPUT=$dest", "/DAPP=$($app.FullName)",
    "/DRUNTIME=$($runtime.FullName)", "/DVERSION=$($defines.VERSION)",
    "/DWEBVIEW2APPGUID=$($defines.WEBVIEW2APPGUID)", (Join-Path $PSScriptRoot 'portable.nsi')
)
& $MakeNSIS @options
if ($LASTEXITCODE -ne 0) { throw "makensis exited with $LASTEXITCODE" }

$out = Join-Path $PSScriptRoot "..\packages.local\$version"
New-Item -ItemType Directory -Path $out -Force | Out-Null
$files = @(
    Copy-Item -LiteralPath $app.FullName -Destination (Join-Path $out "$stem.exe") -PassThru
    Copy-Item -LiteralPath $setup.FullName -Destination (Join-Path $out "${stem}_offline-setup.exe") -PassThru
    Copy-Item -LiteralPath $dest -Destination $out -PassThru
)
$files | ForEach-Object {
    $hash = Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName
    "$($hash.Hash.ToLowerInvariant())  $($_.Name)"
} | Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS-Windows.txt') -Encoding Ascii
$files | Select-Object FullName, Length
