$ErrorActionPreference = 'Stop'

$project = 'E:\ANIMACUAN\local-engine'
$serverPath = Join-Path $project 'server.mjs'
$cachePath = Join-Path $project 'smart-cache.mjs'

if (-not (Test-Path $serverPath)) {
    throw "File tidak ditemukan: $serverPath"
}
if (-not (Test-Path $cachePath)) {
    throw "File tidak ditemukan: $cachePath"
}

$source = [System.IO.File]::ReadAllText($serverPath, [System.Text.Encoding]::UTF8)

if ($source -match "getOrCreate" -and $source -match "/cache/stats") {
    Write-Host "Smart Cache tampaknya sudah terintegrasi. Tidak ada perubahan." -ForegroundColor Yellow
    Read-Host "Tekan Enter untuk menutup"
    exit
}

$backupPath = "$serverPath.backup-before-cache"
Copy-Item $serverPath $backupPath -Force

# 1. Import Smart Cache.
$importAnchor = @"
} from './secure-store.mjs';
"@
$cacheImport = @"
} from './secure-store.mjs';
import {
  getOrCreate,
  getCacheStats,
  clearCache
} from './smart-cache.mjs';
"@
if (-not $source.Contains($importAnchor)) {
    throw "Titik pemasangan import tidak ditemukan. File asli tetap aman."
}
$source = $source.Replace($importAnchor, $cacheImport)

# 2. Rename the original Gemini function, leaving its implementation intact.
$oldFunction = 'async function callGemini(apiKey, prompt, options = {}) {'
if (-not $source.Contains($oldFunction)) {
    throw "Fungsi callGemini tidak ditemukan. File asli tetap aman."
}
$source = $source.Replace(
    $oldFunction,
    'async function callGeminiUncached(apiKey, prompt, options = {}) {'
)

# 3. Add the cached wrapper immediately before JSON HELPERS.
$jsonAnchor = '// ============================================================' + "`r`n" + '// JSON HELPERS'
if (-not $source.Contains($jsonAnchor)) {
    $jsonAnchor = '// ============================================================' + "`n" + '// JSON HELPERS'
}
$wrapper = @'
// ============================================================
// SMART CACHE WRAPPER
// ============================================================

async function callGemini(apiKey, prompt, options = {}) {
  const maxOutputTokens = options.maxOutputTokens || 8192;
  const jsonMode = options.jsonMode === true;

  const keyMaterial = JSON.stringify({
    model: MODEL,
    apiKey,
    prompt,
    generationConfig: {
      temperature: options.temperature ?? 0.8,
      topP: 0.95,
      maxOutputTokens,
      ...(jsonMode
        ? { responseMimeType: 'application/json' }
        : {})
    }
  });

  return getOrCreate(keyMaterial, async () => {
    const result = await callGeminiUncached(apiKey, prompt, options);

    // Cache JSON-mode responses only when the JSON is parseable.
    if (jsonMode) {
      parseJson(result);
    }

    return result;
  });
}

'@
if (-not $source.Contains($jsonAnchor)) {
    throw "Titik pemasangan wrapper tidak ditemukan. File asli tetap aman."
}
$source = $source.Replace($jsonAnchor, $wrapper + $jsonAnchor)

# 4. Add cache routes before the API-key status route.
$routeAnchor = @"
    if (
      req.method === 'GET' &&
      url.pathname === '/api-key/status'
    ) {
"@
$routeInsert = @"
    if (
      req.method === 'GET' &&
      url.pathname === '/cache/stats'
    ) {
      return send(res, 200, {
        ok: true,
        cache: getCacheStats()
      });
    }

    if (
      req.method === 'POST' &&
      url.pathname === '/cache/clear'
    ) {
      return send(res, 200, {
        ok: true,
        cleared: clearCache(),
        message: 'Cache berhasil dikosongkan.'
      });
    }

    if (
      req.method === 'GET' &&
      url.pathname === '/api-key/status'
    ) {
"@
if (-not $source.Contains($routeAnchor)) {
    throw "Titik pemasangan endpoint cache tidak ditemukan. File asli tetap aman."
}
$source = $source.Replace($routeAnchor, $routeInsert)

# 5. Update version and health feature list.
$source = $source.Replace("const VERSION = '0.8.0';", "const VERSION = '0.9.0';")
$source = $source.Replace(
    "          'preservation-first-improvement'",
    "          'preservation-first-improvement',`r`n          'smart-cache-12h',`r`n          'cache-statistics',`r`n          'cache-clear'"
)
$source = $source.Replace(
    "        scriptEngine:`r`n          'Four-stage storytelling, two Gemini calls + character consistency + serial support + preservation-first improvement',",
    "        scriptEngine:`r`n          'Four-stage storytelling, two Gemini calls + character consistency + serial support + preservation-first improvement + Smart Cache',"
)
$source = $source.Replace(
    "  console.log(' Script Improve: Preservation-first');",
    "  console.log(' Script Improve: Preservation-first');`r`n  console.log(' Smart Cache  : 12 hours / 40 entries / 30 MB');"
)

# 6. Write, then validate syntax. Restore backup automatically on failure.
[System.IO.File]::WriteAllText(
    $serverPath,
    $source,
    [System.Text.UTF8Encoding]::new($false)
)

try {
    Push-Location $project
    & node --check $serverPath
    if ($LASTEXITCODE -ne 0) {
        throw "Pemeriksaan sintaks Node.js gagal."
    }
    Pop-Location
}
catch {
    if ((Get-Location).Path -ne $project) {
        # no-op; location restoration is handled below
    }
    Copy-Item $backupPath $serverPath -Force
    throw "Integrasi dibatalkan dan file asli dipulihkan. Detail: $($_.Exception.Message)"
}
finally {
    if ((Get-Location).Path -eq $project) {
        Pop-Location
    }
}

Write-Host ""
Write-Host "BERHASIL: Smart Cache terintegrasi." -ForegroundColor Green
Write-Host "server.mjs diperbarui ke versi 0.9.0."
Write-Host "Backup file lama: $backupPath"
Write-Host "Pemeriksaan sintaks Node.js: LULUS"
Write-Host ""
Read-Host "Tekan Enter untuk menutup"
