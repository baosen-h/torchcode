param(
    [string]$Environment = "torchcode",
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 3000,
    [switch]$NoBrowser,
    [switch]$CheckOnly,
    [switch]$SmokeTest
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$webRoot = Join-Path $projectRoot "web"
$ownedProcesses = New-Object System.Collections.ArrayList
$previousApiUrl = $env:TORCHCODE_API_URL
$previousTelemetry = $env:NEXT_TELEMETRY_DISABLED
$previousBuildDirectory = $env:TORCHCODE_FRONTEND_BUILD_DIR
$startupTimer = [Diagnostics.Stopwatch]::StartNew()
$frontendBuildArguments = @("build", "--turbopack")

function Write-StartupTiming([string]$Stage) {
    Write-Host ("[{0:F1}s] {1}" -f $startupTimer.Elapsed.TotalSeconds, $Stage)
}

function Find-Conda {
    $command = Get-Command conda.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $candidates = @($env:TORCHCODE_CONDA_EXE, $env:CONDA_EXE)
    if ($command) { $candidates += $command.Source }
    foreach ($name in @("anaconda3", "miniconda3", "Anaconda3", "Miniconda3")) {
        $candidates += Join-Path $env:USERPROFILE "$name\Scripts\conda.exe"
    }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return $candidate }
    }
    throw "Conda was not found. Open this launcher from Anaconda Prompt, or set TORCHCODE_CONDA_EXE to conda.exe."
}

function Quote-ProcessArgument([string]$Value) {
    return '"' + $Value.Replace('"', '\"') + '"'
}

function Start-OwnedProcess([string]$Executable, [string[]]$Arguments, [string]$Directory, [string]$Name) {
    $argumentString = ($Arguments | ForEach-Object { Quote-ProcessArgument $_ }) -join " "
    $process = Start-Process -FilePath $Executable -ArgumentList $argumentString -WorkingDirectory $Directory -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDirectory "$Name.log") -RedirectStandardError (Join-Path $logDirectory "$Name.error.log")
    [void]$process.Handle
    [void]$ownedProcesses.Add($process)
    return $process
}

function Read-Health([string]$Url) {
    try { return Invoke-RestMethod -Uri $Url -TimeoutSec 2 -UseBasicParsing }
    catch { return $null }
}

function Test-PortInUse([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connection = $client.ConnectAsync("127.0.0.1", $Port)
        if (-not $connection.Wait(500)) { return $false }
        return $client.Connected
    }
    catch { return $false }
    finally { $client.Dispose() }
}

function Test-ProjectHealth($Health) {
    return $Health -and $Health.service -eq "torchcode" -and $Health.project_root -eq $projectRoot
}

function Stop-StaleBackend($Health, [int]$Port) {
    if (-not (Test-ProjectHealth $Health)) { throw "Port $Port does not belong to this project." }
    $runtime = Read-Health "http://127.0.0.1:$Port/api/environments"
    if ($runtime.active_runs -gt 0 -or $runtime.job.status -eq "running") {
        throw "Wait for the current code run or package installation to finish, then launch again."
    }
    $listenerIds = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($listenerIds.Count -ne 1) { throw "Cannot identify the old backend. Close its launcher and retry." }
    $backendProcessId = $listenerIds[0]
    $oldBackend = Get-CimInstance Win32_Process -Filter "ProcessId = $backendProcessId" -ErrorAction Stop
    if ($oldBackend.CommandLine -notmatch 'uvicorn' -or $oldBackend.CommandLine -notmatch 'api\.main:app') {
        throw "The listener is not a TorchCode Python backend. Close the old service and retry."
    }
    Write-Host "Backend code changed; restarting this project's old backend on $Port."
    Stop-Process -Id $backendProcessId -Force -ErrorAction Stop
    $deadline = (Get-Date).AddSeconds(10)
    while (Test-PortInUse $Port) {
        if ((Get-Date) -ge $deadline) { throw "The old backend port did not become free." }
        Start-Sleep -Milliseconds 100
    }
}

function Wait-ProjectHealth([string]$Url, $Process, [string]$Name) {
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline) {
        if ($Process) {
            $Process.Refresh()
            if ($Process.HasExited) { throw "$Name exited. See logs in $logDirectory" }
        }
        $health = Read-Health $Url
        if ((Test-ProjectHealth $health) -and $health.backend_revision -eq $expectedRevision) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "$Name did not become ready within 120 seconds. See logs in $logDirectory"
}

function Get-FrontendRevision {
    $files = @(Get-ChildItem -LiteralPath (Join-Path $webRoot "src") -File -Recurse)
    $files += @(Get-ChildItem -LiteralPath $webRoot -File -Force | Where-Object {
        $_.Name -match '^(package(-lock)?\.json|next\.config\..+|postcss\.config\..+|tsconfig\.json|\.env(\.local|\.production(\.local)?)?)$'
    })
    $inputs = @($env:TORCHCODE_API_URL, (& $node.Source --version)) + $frontendBuildArguments
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        $inputs += $files | Sort-Object FullName | ForEach-Object {
            $stream = [IO.File]::OpenRead($_.FullName)
            try { $_.FullName + ' ' + [BitConverter]::ToString($algorithm.ComputeHash($stream)) }
            finally { $stream.Dispose() }
        }
        $bytes = [Text.Encoding]::UTF8.GetBytes(($inputs -join "`n"))
        return [BitConverter]::ToString($algorithm.ComputeHash($bytes)).Replace("-", "")
    }
    finally { $algorithm.Dispose() }
}

function Test-CurrentFrontendBuild {
    return (Test-Path -LiteralPath $buildIdFile -PathType Leaf) -and
        (Test-Path -LiteralPath $buildRevisionFile -PathType Leaf) -and
        ((Get-Content -LiteralPath $buildRevisionFile -Raw).Trim() -eq $frontendRevision)
}

function Build-Frontend {
    Write-StartupTiming "Building frontend (first launch or frontend files changed)..."
    if (Test-Path -LiteralPath $buildRevisionFile) { Remove-Item -LiteralPath $buildRevisionFile }
    $types = "$($env:TORCHCODE_FRONTEND_BUILD_DIR)/types/**/*.ts"
    $devTypes = "$($env:TORCHCODE_FRONTEND_BUILD_DIR)/dev/types/**/*.ts"
    @{ extends = "./tsconfig.json"; include = @("next-env.d.ts", "src/**/*.ts", "src/**/*.tsx", $types, $devTypes) } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $webRoot "$($env:TORCHCODE_FRONTEND_BUILD_DIR).tsconfig.json") -Encoding ASCII
    $build = Start-OwnedProcess $node.Source (@($next) + $frontendBuildArguments) $webRoot "frontend-build"
    $build.WaitForExit()
    if ($build.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $buildIdFile -PathType Leaf)) {
        throw "Frontend build failed. See $logDirectory"
    }
    if ((Get-FrontendRevision) -ne $frontendRevision) { throw "Frontend files changed during the build. Launch again." }
    Set-Content -LiteralPath $buildRevisionFile -Value $frontendRevision -Encoding ASCII
    Write-StartupTiming "Frontend build complete."
}

function Test-RunningFrontendBuild([string]$SiteUrl) {
    if (-not (Test-CurrentFrontendBuild)) { return $false }
    $buildId = (Get-Content -LiteralPath $buildIdFile -Raw).Trim()
    try {
        $manifest = Invoke-WebRequest -Uri "$SiteUrl/_next/static/$buildId/_buildManifest.js" -TimeoutSec 4 -UseBasicParsing
        return $manifest.StatusCode -eq 200
    }
    catch { return $false }
}

try {
    if ($BackendPort -lt 1024 -or $BackendPort -gt 65535 -or $FrontendPort -lt 1024 -or $FrontendPort -gt 65535 -or $BackendPort -eq $FrontendPort) {
        throw "Choose two different ports between 1024 and 65535."
    }
    if ($env:TORCHCODE_BACKEND_ENV) { $Environment = $env:TORCHCODE_BACKEND_ENV }
    $conda = Find-Conda
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { throw "Node.js was not found. Install Node.js and reopen this launcher." }
    $next = Join-Path $webRoot "node_modules\next\dist\bin\next"
    if (-not (Test-Path -LiteralPath $next -PathType Leaf)) { throw "Frontend dependencies are missing. Run npm install in the web directory once." }
    $logDirectory = Join-Path $projectRoot ("data\startup-logs\" + (Get-Date -Format "yyyyMMdd-HHmmss") + "-$PID")
    [void](New-Item -ItemType Directory -Path $logDirectory -Force)
    $backendExecutable = $conda
    $backendArguments = @("run", "--no-capture-output", "--name", $Environment, "--cwd", $projectRoot, "python")
    $backendSettings = Join-Path $projectRoot "data\startup-backend.json"
    if (Test-Path -LiteralPath $backendSettings) {
        $savedBackend = Get-Content -LiteralPath $backendSettings -Raw | ConvertFrom-Json
        if ($savedBackend.environment -eq $Environment -and (Test-Path -LiteralPath $savedBackend.python -PathType Leaf)) {
            $backendExecutable = $savedBackend.python
            $backendArguments = @()
            $savedPrefix = Split-Path -Parent $savedBackend.python
            if (Test-Path -LiteralPath (Join-Path $savedPrefix "conda-meta")) {
                $backendExecutable = $conda
                $backendArguments = @("run", "--no-capture-output", "--prefix", $savedPrefix, "--cwd", $projectRoot, $savedBackend.python)
            }
        }
    }
    Write-Host "TorchCode - checking backend Python (initial environment: '$Environment')..." -ForegroundColor Cyan
    $checkArguments = $backendArguments + @("-B", "-c", "import sys,fastapi,uvicorn,pydantic; from api.version import backend_revision; print('Backend Python: '+sys.executable); print('TORCHCODE_PYTHON='+sys.executable); print('TORCHCODE_API_REVISION='+backend_revision())")
    $preflight = Start-OwnedProcess $backendExecutable $checkArguments $projectRoot "check"
    if (-not $preflight.WaitForExit(60000)) { throw "Python dependency check timed out. See $logDirectory" }
    if ($preflight.ExitCode -ne 0) { throw "Cannot start the backend in '$Environment'. Check environment name and api/requirements.txt. See $logDirectory" }
    $checkOutput = @(Get-Content -LiteralPath (Join-Path $logDirectory "check.log"))
    $checkOutput | Where-Object { -not $_.StartsWith("TORCHCODE_") } | Write-Host
    $pythonLine = $checkOutput | Where-Object { $_.StartsWith("TORCHCODE_PYTHON=") } | Select-Object -Last 1
    if (-not $pythonLine) { throw "Cannot identify the backend Python. See $logDirectory" }
    $actualPython = $pythonLine.Substring("TORCHCODE_PYTHON=".Length)
    $revisionLine = $checkOutput | Where-Object { $_.StartsWith("TORCHCODE_API_REVISION=") } | Select-Object -Last 1
    if (-not $revisionLine) { throw "Cannot identify the backend code version." }
    $expectedRevision = $revisionLine.Substring("TORCHCODE_API_REVISION=".Length)
    @{ environment = $Environment; python = $actualPython } | ConvertTo-Json | Set-Content -LiteralPath $backendSettings -Encoding UTF8
    Write-Host "Node.js: $($node.Source)"
    Write-StartupTiming "Backend Python check passed."
    if ($CheckOnly) { Write-Host "Startup checks passed." -ForegroundColor Green; exit 0 }

    $apiUrl = "http://127.0.0.1:$BackendPort"
    $siteUrl = "http://127.0.0.1:$FrontendPort"
    $env:TORCHCODE_API_URL = $apiUrl
    $env:NEXT_TELEMETRY_DISABLED = "1"
    $env:TORCHCODE_FRONTEND_BUILD_DIR = ".next-local-$FrontendPort"
    $buildRoot = Join-Path $webRoot $env:TORCHCODE_FRONTEND_BUILD_DIR
    $buildIdFile = Join-Path $buildRoot "BUILD_ID"
    $buildRevisionFile = Join-Path $buildRoot "torchcode-revision"
    $frontendRevision = Get-FrontendRevision
    $backend = $null
    $frontend = $null
    if (Test-PortInUse $BackendPort) {
        $backendHealth = Read-Health "$apiUrl/api/health"
        if (-not (Test-ProjectHealth $backendHealth)) { throw "Port $BackendPort is occupied. Close the old server, or choose -BackendPort with another port." }
        if ($backendHealth.backend_revision -ne $expectedRevision) { Stop-StaleBackend $backendHealth $BackendPort }
        if ($backendHealth.backend_revision -eq $expectedRevision) { Write-Host "Reusing this project's current backend on $BackendPort." }
    }
    if (-not (Test-PortInUse $BackendPort)) {
        Write-Host "Starting backend..."
        $serverArguments = $backendArguments + @("-B", "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", "$BackendPort")
        $backend = Start-OwnedProcess $backendExecutable $serverArguments $projectRoot "backend"
    }
    Wait-ProjectHealth "$apiUrl/api/health" $backend "Backend"
    Write-StartupTiming "Backend ready."
    if (Test-PortInUse $FrontendPort) {
        if (-not (Test-ProjectHealth (Read-Health "$siteUrl/api/health"))) { throw "Port $FrontendPort is occupied. Close the old server, or choose -FrontendPort with another port." }
        if (-not (Test-RunningFrontendBuild $siteUrl)) { throw "Close the previous frontend (press Enter in its launcher window), then start TorchCode again to use the current production build." }
        Write-Host "Reusing this project's current production frontend on $FrontendPort."
    }
    else {
        if (-not (Test-CurrentFrontendBuild)) { Build-Frontend }
        else { Write-StartupTiming "Reusing cached frontend build." }
        Write-Host "Starting production frontend..."
        $frontend = Start-OwnedProcess $node.Source @($next, "start", "--hostname", "127.0.0.1", "--port", "$FrontendPort") $webRoot "frontend"
    }
    Wait-ProjectHealth "$siteUrl/api/health" $frontend "Frontend"
    Write-StartupTiming "Frontend ready."
    Write-Host ""
    Write-Host "TorchCode is ready: $siteUrl/problems" -ForegroundColor Green
    Write-Host "Logs: $logDirectory"
    if (-not $NoBrowser -and -not $SmokeTest) { Start-Process "$siteUrl/problems" }
    if ($SmokeTest) { Write-Host "Startup smoke test passed." -ForegroundColor Green; exit 0 }
    Write-Host "Keep this window open. Press Enter to stop processes started by this launcher."
    [void](Read-Host)
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    if ($logDirectory -and (Test-Path -LiteralPath $logDirectory)) {
        Get-ChildItem -LiteralPath $logDirectory -Filter "*.log" | ForEach-Object {
            if ($_.Length) { Write-Host "--- $($_.Name) ---"; Get-Content -LiteralPath $_.FullName -Tail 15 | Write-Host }
        }
    }
    exit 1
}
finally {
    foreach ($process in $ownedProcesses) {
        try {
            $process.Refresh()
            if (-not $process.HasExited) {
                & taskkill.exe /PID $process.Id /T /F *> $null
            }
        }
        catch { Write-Host "Could not stop PID $($process.Id). Close that server manually." -ForegroundColor Yellow }
    }
    $env:TORCHCODE_API_URL = $previousApiUrl
    $env:NEXT_TELEMETRY_DISABLED = $previousTelemetry
    $env:TORCHCODE_FRONTEND_BUILD_DIR = $previousBuildDirectory
}
