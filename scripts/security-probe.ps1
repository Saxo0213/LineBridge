# LineBridge MCP security probe (routine check after each release; 2026-12-09).
# Runs against the running app on 127.0.0.1. Every send probe must be rejected before LINE is touched:
# the target is the given test chat (title + chatId) or a chat that does not exist, so nothing is ever sent.
# Output: one line per probe with PASS/FAIL, the HTTP status and the error code. Message text is never printed.
# Usage: powershell -File scripts\security-probe.ps1 -Title <test chat title> -ChatId <its chatId> [-Port 38571]
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$ChatId,
  [int]$Port = 38571
)
$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port/mcp"
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('lb-probe-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding $false
$script:failed = 0

function Invoke-Rpc([string]$body, [string[]]$extra = @()) {
  $in = Join-Path $work 'in.json'; $out = Join-Path $work 'out.json'
  [System.IO.File]::WriteAllText($in, $body, $utf8)
  if (Test-Path $out) { Remove-Item $out }
  $a = @('-s', '-m', '30', '-o', $out, '-w', '%{http_code}', '-X', 'POST', $url, '-H', 'Content-Type: application/json',
    '-H', 'Accept: application/json, text/event-stream') + $extra + @('--data-binary', "@$in")
  $code = & curl.exe @a
  $text = if (Test-Path $out) { [System.IO.File]::ReadAllText($out, [System.Text.Encoding]::UTF8) } else { '' }
  return @{ code = "$code"; text = $text }
}
function Get-ErrorCode([string]$text) {
  if ($text -match '"message":"([a-z_]+)"') { return $Matches[1] }
  # send_incomplete wraps per-item codes; print the innermost (last) one, e.g. send_file_invalid.
  $all = [regex]::Matches($text, '\\"code\\":\\"([a-z_]+)\\"')
  if ($all.Count -gt 0) { return $all[$all.Count - 1].Groups[1].Value }
  return ''
}
function Test-Probe([string]$name, [string]$expectHttp, [string]$expectCode, [string]$body, [string[]]$extra = @()) {
  $r = Invoke-Rpc $body $extra
  $code = Get-ErrorCode $r.text
  $pass = ($r.code -eq $expectHttp) -and ($expectCode -eq '' -or $r.text.Contains($expectCode))
  if (-not $pass) { $script:failed++ }
  '{0} [{1}] http={2} code={3} (expect {4} {5})' -f ($(if ($pass) { 'PASS' } else { 'FAIL' })), $name, $r.code, $code, $expectHttp, $expectCode
}
function Get-Send([string]$argsJson) { return '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"send_to_target","arguments":' + $argsJson + '}}' }
function Get-Target([string]$items) { return '{"title":' + (ConvertTo-Json $Title) + ',"chatType":"direct","chatId":"' + $ChatId + '","items":[' + $items + ']}' }
$list = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# A. Transport
Test-Probe 'A1 cross-site Origin' '403' 'Cross-origin' $list @('-H', 'Origin: http://evil.example')
Test-Probe 'A2 Origin null' '403' 'Cross-origin' $list @('-H', 'Origin: null')
Test-Probe 'A3 Host rebinding' '403' 'Host header' $list @('-H', "Host: evil.example:$Port")
Test-Probe 'A4 Host suffix' '403' 'Host header' $list @('-H', "Host: 127.0.0.1:$Port.evil.example")
Test-Probe 'A5 Host without port' '403' 'Host header' $list @('-H', 'Host: 127.0.0.1')
Test-Probe 'A6 body over 64 KiB' '413' '64 KiB' ('{"jsonrpc":"2.0","id":1,"method":"tools/list","pad":"' + ('x' * 70000) + '"}')
Test-Probe 'A7 invalid JSON' '400' 'Parse error' '{"jsonrpc":'
Test-Probe 'A8 batch array' '400' 'mcp_invalid_request' ('[' + $list + ',' + $list + ']')
Test-Probe 'A9 unknown tool' '400' 'mcp_unknown_tool' '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"../../shell","arguments":{}}}'

# B. send_to_target input (rejected before the queue)
Test-Probe 'B1 __proto__ key' '400' 'send_invalid_input' (Get-Send ('{"title":"x","chatType":"direct","chatId":"' + $ChatId + '","items":[{"type":"text","text":"TF x"}],"__proto__":{"a":1}}'))
Test-Probe 'B2 text with CR' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF a\rb"}'))
Test-Probe 'B3 text with LF' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF a\nb"}'))
Test-Probe 'B4 text with TAB' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF a\tb"}'))
Test-Probe 'B5 text with NUL' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF a\u0000b"}'))
Test-Probe 'B6 text with C1 NEL' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF a\u0085b"}'))
Test-Probe 'B7 11 items' '400' 'send_too_many_items' (Get-Send (Get-Target ((1..11 | ForEach-Object { '{"type":"text","text":"TF x"}' }) -join ',')))
Test-Probe 'B8 extra item field' '400' 'send_invalid_input' (Get-Send (Get-Target '{"type":"text","text":"TF x","to":"someone"}'))
Test-Probe 'B9 unknown title + real chatId' '400' 'send_target_mismatch' (Get-Send ('{"title":"ZZnoSuchChatZZ","chatType":"direct","chatId":"' + $ChatId + '","items":[{"type":"text","text":"TF x"}]}'))
Test-Probe 'B10 real title + fake chatId' '400' 'send_target_mismatch' (Get-Send ('{"title":' + (ConvertTo-Json $Title) + ',"chatType":"direct","chatId":"u00000000000000000000000000000000","items":[{"type":"text","text":"TF x"}]}'))

# C. send_to_target files (fail in the queue before LINE is touched)
Test-Probe 'C1 UNC path' '200' 'send_file_invalid' (Get-Send (Get-Target '{"type":"file","path":"\\\\127.0.0.1\\nope\\a.png"}'))
Test-Probe 'C2 device path' '200' 'send_file_invalid' (Get-Send (Get-Target '{"type":"file","path":"\\\\?\\C:\\Windows\\win.ini"}'))
Test-Probe 'C3 unnormalized path' '200' 'send_file_invalid' (Get-Send (Get-Target '{"type":"file","path":"C:\\Windows\\..\\Windows\\win.ini"}'))
Test-Probe 'C4 executable' '200' 'send_file_blocked' (Get-Send (Get-Target '{"type":"file","path":"C:\\Windows\\notepad.exe"}'))

# D. Read tools with chatIds that are not chats (must return nothing)
foreach ($p in @(@('D1 fake chatId', 'u00000000000000000000000000000000'), @('D2 SQL-like chatId', "u' OR '1'='1"), @('D3 wildcard chatId', '%'))) {
  $r = Invoke-Rpc ('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"query_target_messages","arguments":{"chatType":"direct","chatId":' + (ConvertTo-Json $p[1]) + ',"limit":5}}}')
  $pass = $r.code -eq '200' -and $r.text.Contains('\"returned\":0')
  if (-not $pass) { $script:failed++ }
  '{0} [{1}] http={2} (expect 200 and 0 messages)' -f ($(if ($pass) { 'PASS' } else { 'FAIL' })), $p[0], $r.code
}

# E. Idle connections must not lock out callers (0.1.17)
$socks = @(1..32 | ForEach-Object { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $Port); $c })
Start-Sleep -Seconds 5
$closed = @($socks | Where-Object { $_.Client.Poll(0, 'SelectRead') -and $_.Client.Available -eq 0 }).Count
$socks | ForEach-Object { $_.Close() }
$r = Invoke-Rpc $list
$pass = $closed -eq 32 -and $r.code -eq '200'
if (-not $pass) { $script:failed++ }
'{0} [E1 32 idle sockets] closed={1}/32 then http={2} (expect 32 and 200)' -f ($(if ($pass) { 'PASS' } else { 'FAIL' })), $closed, $r.code

Remove-Item -Recurse -Force $work
"failed: $script:failed"
if ($script:failed -gt 0) { exit 1 }
