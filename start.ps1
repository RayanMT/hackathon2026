$ErrorActionPreference = "Stop"

$ollamaBaseUrl = if ($env:OLLAMA_BASE_URL) {
    $env:OLLAMA_BASE_URL.TrimEnd("/")
} else {
    "http://127.0.0.1:11434"
}
$ollamaModel = if ($env:OLLAMA_MODEL) {
    $env:OLLAMA_MODEL
} else {
    "qwen2.5:1.5b"
}

$ollamaUri = [Uri]$ollamaBaseUrl
if ($ollamaUri.Scheme -ne "http" -or $ollamaUri.Host -notin @("127.0.0.1", "localhost", "::1")) {
    throw "OLLAMA_BASE_URL must point to a local Ollama server."
}

function Test-Ollama {
    try {
        $null = Invoke-RestMethod -Uri "$ollamaBaseUrl/api/tags" -TimeoutSec 2
        return $true
    } catch {
        return $false
    }
}

if (-not (Test-Ollama)) {
    $ollamaCommand = Get-Command ollama -ErrorAction SilentlyContinue
    if (-not $ollamaCommand) {
        throw "Ollama was not found. Install Ollama, then run this script again."
    }

    Write-Host "Starting Ollama..."
    Start-Process -FilePath $ollamaCommand.Source -ArgumentList "serve" -WindowStyle Hidden

    $ollamaReady = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 1
        if (Test-Ollama) {
            $ollamaReady = $true
            break
        }
    }
    if (-not $ollamaReady) {
        throw "Ollama did not start at $ollamaBaseUrl. Start it manually and retry."
    }
} else {
    Write-Host "Ollama is already running."
}

$ollamaTags = Invoke-RestMethod -Uri "$ollamaBaseUrl/api/tags" -TimeoutSec 5
$modelInstalled = $false
foreach ($installedModel in $ollamaTags.models) {
    if ($installedModel.name -eq $ollamaModel) {
        $modelInstalled = $true
        break
    }
}
if (-not $modelInstalled) {
    Write-Warning "Model '$ollamaModel' is not installed. In a terminal, run: ollama pull $ollamaModel"
}

$root = $PSScriptRoot
$backendDir = Join-Path $root "backend"
$frontendDir = Join-Path $root "frontend"
$pythonExe = Join-Path $backendDir ".venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $pythonExe)) {
    $pythonCommand = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCommand) {
        throw "Python was not found. Install the backend requirements and try again."
    }
    $pythonExe = $pythonCommand.Source
}

$backendCommand = "Set-Location -LiteralPath '$backendDir'; & '$pythonExe' -m uvicorn main:app --reload --port 8000"
$backendEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($backendCommand))
Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoExit", "-EncodedCommand", $backendEncoded)

$frontendCommand = "Set-Location -LiteralPath '$frontendDir'; npm run dev"
$frontendEncoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($frontendCommand))
Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoExit", "-EncodedCommand", $frontendEncoded)

Write-Host "Started backend and frontend in separate PowerShell windows."
Write-Host "Frontend: http://localhost:5173"
Write-Host "Backend docs: http://localhost:8000/docs"
