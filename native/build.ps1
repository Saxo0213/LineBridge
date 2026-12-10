# Builds the F1 native bridge (ExternalReaderBridge.exe) and stages the SQLite3MC DLL in resources\js-external-reader\v1\.
# Compiler arguments are copied from D:\LINEJS\apps\desktop\scripts\build-js-external-reader.mjs (csc part).
# Build time only; the app never calls csc.exe at runtime (M2 T2.1).
# ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.
$ErrorActionPreference = 'Stop'

if (-not [Environment]::Is64BitOperatingSystem) { throw 'The native bridge requires Windows x64.' }

$nativeRoot = $PSScriptRoot
$bridgeRoot = Join-Path $nativeRoot 'bridge'
# Same layout as LINEJS dist\js-external-reader\v1: exactly ExternalReaderBridge.exe, controller.mjs, sqlite3mc_x64.dll, manifest.json
# (bridge\resources.ts checks this). controller.mjs and manifest.json are written by native\build-reader.mjs.
$outputRoot = Join-Path (Split-Path $nativeRoot -Parent) 'resources\js-external-reader\v1'

$systemRoot = if ($env:SystemRoot) { $env:SystemRoot } else { 'C:\Windows' }
$frameworkRoot = Join-Path $systemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $frameworkRoot 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "Windows .NET Framework x64 compiler not found: $compiler" }

New-Item -ItemType Directory -Force -Path $outputRoot | Out-Null

# Same source files and order as LINEJS.
$sources = @(
  'ExternalReaderBridge.cs',
  'OfficialLineMainWindowCloser.cs',
  'Sqlite3Mc.cs',
  'NativeSourceArchive.cs',
  'LineEncryptedPageValidator.cs',
  'OfficialSourceInventory.cs',
  'OfficialSourceKeyProbe.cs',
  'LineEncryptedSnapshot.cs'
) | ForEach-Object { Join-Path $bridgeRoot $_ }

$bridgeOutput = Join-Path $outputRoot 'ExternalReaderBridge.exe'
$arguments = @(
  '/nologo', '/target:exe', '/platform:x64', '/optimize+',
  "/out:$bridgeOutput",
  "/reference:$(Join-Path $frameworkRoot 'System.Web.Extensions.dll')"
) + $sources

& $compiler @arguments
if ($LASTEXITCODE -ne 0) { throw "csc failed (exit $LASTEXITCODE)" }

# SQLite3MC 2.5.1: size and SHA-256 pinned to the LINEJS values.
$sqliteSource = Join-Path $bridgeRoot 'sqlite3mc-2.5.1\sqlite3mc_x64.dll'
$expectedBytes = 2442576
$expectedSha256 = '5030decc6d914539e3b9b7e28aa4f6de1e7161dac6fd4b21eb02e6754d9b175e'
$actualBytes = (Get-Item -LiteralPath $sqliteSource).Length
$actualSha256 = (Get-FileHash -LiteralPath $sqliteSource -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualBytes -ne $expectedBytes -or $actualSha256 -ne $expectedSha256) { throw 'SQLite3MC DLL integrity check failed.' }
Copy-Item -LiteralPath $sqliteSource -Destination (Join-Path $outputRoot 'sqlite3mc_x64.dll') -Force

# T2.4: attachment store helper (AttachmentBroker.exe). Compiler arguments are copied from
# D:\LINEJS\packages\line-worker\scripts\build-attachment-broker.mjs (helper only; test fixtures are not built).
$binRoot = Join-Path (Split-Path $nativeRoot -Parent) 'resources\bin'
New-Item -ItemType Directory -Force -Path $binRoot | Out-Null
$brokerOutput = Join-Path $binRoot 'AttachmentBroker.exe'
$brokerArguments = @(
  '/nologo', '/target:exe', '/platform:x64', '/optimize+',
  "/out:$brokerOutput",
  '/r:System.Runtime.Serialization.dll',
  (Join-Path $nativeRoot 'attachment-broker\AttachmentBroker.cs')
)
& $compiler @brokerArguments
if ($LASTEXITCODE -ne 0) { throw "csc failed for AttachmentBroker (exit $LASTEXITCODE)" }

# T5.1: F3 UIA helper (LineUia.exe) and its per-LINE-version structure whitelist (read at startup from the exe folder).
$uiaRoot = Join-Path $nativeRoot 'uia'
$wpfRoot = Join-Path $frameworkRoot 'WPF'
$uiaOutput = Join-Path $binRoot 'LineUia.exe'
# T11.6: Windows.Media.Ocr (WinRT) for the 1:1 caller name. Build time needs the Windows SDK union metadata and the
# .NET Framework System.Runtime facade; at run time Windows 10 provides the WinRT types.
$kitsRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\UnionMetadata'
$winmd = Get-ChildItem -LiteralPath $kitsRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d+(\.\d+){3}$' } |
  Sort-Object { [version]$_.Name } -Descending |
  ForEach-Object { Join-Path $_.FullName 'Windows.winmd' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $winmd) { throw "Windows SDK Windows.winmd not found under $kitsRoot" }
$refRoot = Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies\Microsoft\Framework\.NETFramework'
$facade = Get-ChildItem -LiteralPath $refRoot -Directory -Filter 'v4.*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending |
  ForEach-Object { Join-Path $_.FullName 'Facades\System.Runtime.dll' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $facade) { throw ".NET Framework System.Runtime facade not found under $refRoot" }
$uiaArguments = @(
  '/nologo', '/target:exe', '/platform:x64', '/optimize+', '/nowarn:1701',
  "/out:$uiaOutput",
  "/reference:$(Join-Path $frameworkRoot 'System.Web.Extensions.dll')",
  "/reference:$(Join-Path $wpfRoot 'UIAutomationClient.dll')",
  "/reference:$(Join-Path $wpfRoot 'UIAutomationTypes.dll')",
  "/reference:$(Join-Path $wpfRoot 'WindowsBase.dll')",
  "/reference:$(Join-Path $frameworkRoot 'System.Drawing.dll')",
  "/reference:$(Join-Path $frameworkRoot 'System.Runtime.WindowsRuntime.dll')",
  "/reference:$facade",
  "/reference:$winmd",
  (Join-Path $uiaRoot 'LineUia.cs'),
  (Join-Path $uiaRoot 'LineUia.Locate.cs'),
  (Join-Path $uiaRoot 'LineUia.Act.cs'),
  (Join-Path $uiaRoot 'LineUia.Check.cs'),
  (Join-Path $uiaRoot 'LineUia.Call.cs'),
  (Join-Path $uiaRoot 'LineUia.Delete.cs'),
  (Join-Path $uiaRoot 'LineUia.Mention.cs')
)
& $compiler @uiaArguments
if ($LASTEXITCODE -ne 0) { throw "csc failed for LineUia (exit $LASTEXITCODE)" }
$uiaWhitelist = Join-Path $binRoot 'uia-whitelist.json'
Copy-Item -LiteralPath (Join-Path $uiaRoot 'uia-whitelist.json') -Destination $uiaWhitelist -Force

# T11.3: F9 media helper (LineMedia.exe): WASAPI loopback of device A and call window capture.
$mediaOutput = Join-Path $binRoot 'LineMedia.exe'
$mediaArguments = @(
  '/nologo', '/target:exe', '/platform:x64', '/optimize+',
  "/out:$mediaOutput",
  "/reference:$(Join-Path $frameworkRoot 'System.Web.Extensions.dll')",
  "/reference:$(Join-Path $frameworkRoot 'System.Drawing.dll')",
  "/reference:$(Join-Path $wpfRoot 'UIAutomationClient.dll')",
  "/reference:$(Join-Path $wpfRoot 'UIAutomationTypes.dll')",
  "/reference:$(Join-Path $wpfRoot 'WindowsBase.dll')",
  (Join-Path $nativeRoot 'media\LineMedia.cs')
)
& $compiler @mediaArguments
if ($LASTEXITCODE -ne 0) { throw "csc failed for LineMedia (exit $LASTEXITCODE)" }

foreach ($file in @($bridgeOutput, (Join-Path $outputRoot 'sqlite3mc_x64.dll'), $brokerOutput, $uiaOutput, $uiaWhitelist, $mediaOutput)) {
  $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Output ("{0}  {1} bytes  sha256={2}" -f (Split-Path $file -Leaf), (Get-Item -LiteralPath $file).Length, $hash)
}
