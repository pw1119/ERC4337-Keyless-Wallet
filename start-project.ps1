param(
    [switch]$OpenBrowser,
    [switch]$DeployIfMissing,
    [switch]$RestartUnhealthy
)

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ContractsDir = Join-Path $Root 'contracts'
$BackendDir = Join-Path $Root 'backend'
$FrontendDir = Join-Path $Root 'frontend'

function Test-PortListening {
    param([int]$Port)
    $connection = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -eq $Port } |
        Select-Object -First 1
    return $null -ne $connection
}

function Get-ListeningProcessId {
    param([int]$Port)
    $connection = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalPort -eq $Port } |
        Select-Object -First 1
    if ($null -eq $connection) {
        return $null
    }
    return $connection.OwningProcess
}

function Stop-PortProcess {
    param([int]$Port)
    $processId = Get-ListeningProcessId -Port $Port
    if ($null -ne $processId) {
        Write-Host "[restart] Stopping process $processId on port $Port." -ForegroundColor Yellow
        Stop-Process -Id $processId -Force
        Start-Sleep -Seconds 2
    }
}

function Start-DevProcess {
    param(
        [string]$Title,
        [string]$WorkingDirectory,
        [string]$Command
    )

    Start-Process powershell -ArgumentList @(
        '-NoExit',
        '-ExecutionPolicy', 'Bypass',
        '-Command', "Set-Location -LiteralPath '$WorkingDirectory'; `$Host.UI.RawUI.WindowTitle = '$Title'; $Command"
    ) | Out-Null
}

function Wait-ForPort {
    param(
        [int]$Port,
        [int]$TimeoutSeconds = 30
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-PortListening -Port $Port) {
            return $true
        }
        Start-Sleep -Seconds 1
    }
    return $false
}

function Test-HttpOk {
    param([string]$Url)
    try {
        $response = Invoke-WebRequest -Uri $Url -TimeoutSec 5 -UseBasicParsing
        return $response.StatusCode -ge 200 -and $response.StatusCode -lt 400
    } catch {
        return $false
    }
}

function Wait-ForHttpOk {
    param(
        [string]$Url,
        [int]$TimeoutSeconds = 30
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-HttpOk -Url $Url) {
            return $true
        }
        Start-Sleep -Seconds 1
    }
    return $false
}

function Get-HealthyFrontendPort {
    foreach ($port in 5173..5179) {
        if (Test-HttpOk -Url "http://localhost:$port/") {
            return $port
        }
    }
    return $null
}

function Wait-ForFrontendPort {
    param([int]$TimeoutSeconds = 30)

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $port = Get-HealthyFrontendPort
        if ($null -ne $port) {
            return $port
        }
        Start-Sleep -Seconds 1
    }
    return $null
}

function Test-ChainOk {
    try {
        $body = '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'
        $response = Invoke-RestMethod -Uri 'http://127.0.0.1:8545' -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 5
        return $response.result -eq '0xd8bd6'
    } catch {
        return $false
    }
}

$FrontendPort = $null

Write-Host '========================================'
Write-Host ' AnonAA project launcher'
Write-Host '========================================'
Write-Host "Project root: $Root"

if (-not (Test-Path (Join-Path $BackendDir 'node_modules'))) {
    Write-Host '[deps] backend/node_modules missing. Run: npm --prefix backend install' -ForegroundColor Yellow
}
if (-not (Test-Path (Join-Path $FrontendDir 'node_modules'))) {
    Write-Host '[deps] frontend/node_modules missing. Run: npm --prefix frontend install' -ForegroundColor Yellow
}
if (-not (Test-Path (Join-Path $ContractsDir 'node_modules'))) {
    Write-Host '[deps] contracts/node_modules missing. Run: npm --prefix contracts install' -ForegroundColor Yellow
}

if ((Test-PortListening -Port 8545) -and (Test-ChainOk)) {
    Write-Host '[chain] Local chain is ready on 8545, chainId=887766.' -ForegroundColor Green
} elseif (Test-PortListening -Port 8545) {
    Write-Host '[chain] Port 8545 is listening, but JSON-RPC chainId is not 887766.' -ForegroundColor Red
    if ($RestartUnhealthy) {
        Stop-PortProcess -Port 8545
    } else {
        throw 'Port 8545 is unhealthy or belongs to another chain. Close it or re-run with -RestartUnhealthy.'
    }
}

if (-not (Test-PortListening -Port 8545)) {
    Write-Host '[chain] Port 8545 is not listening. Starting Hardhat node.' -ForegroundColor Yellow
    Start-DevProcess -Title 'AnonAA Local Chain' -WorkingDirectory $ContractsDir -Command 'npx hardhat node'
    if (Wait-ForPort -Port 8545 -TimeoutSeconds 45) {
        Write-Host '[chain] Hardhat node started.' -ForegroundColor Green
        if ($DeployIfMissing) {
            Write-Host '[deploy] Deploying contracts to local chain...' -ForegroundColor Yellow
            Push-Location $ContractsDir
            try {
                npm run compile
                npm run deploy:local
                npm run deploy:paymaster:local
                npm run deploy:mock-account:local
                npm run deploy:demo-smart-account:local
            } finally {
                Pop-Location
            }
        } else {
            Write-Host '[hint] New Hardhat node has no previous deployment state. Re-run with -DeployIfMissing when needed.' -ForegroundColor Yellow
        }
    } else {
        throw 'Local chain startup timed out. Check contracts dependencies or start port 8545 manually.'
    }
}

if (Test-HttpOk -Url 'http://localhost:3001/api/health') {
    Write-Host '[backend] Health check passed: http://localhost:3001/api/health' -ForegroundColor Green
} elseif (Test-PortListening -Port 3001) {
    Write-Host '[backend] Port 3001 is listening, but health check failed.' -ForegroundColor Red
    if ($RestartUnhealthy) {
        Stop-PortProcess -Port 3001
    } else {
        throw 'Port 3001 is unhealthy or belongs to another service. Close it or re-run with -RestartUnhealthy.'
    }
} else {
    Write-Host '[backend] Starting backend dev server...' -ForegroundColor Cyan
    Start-DevProcess -Title 'AnonAA Backend' -WorkingDirectory $BackendDir -Command 'npm run dev'
    if (Wait-ForHttpOk -Url 'http://localhost:3001/api/health' -TimeoutSeconds 30) {
        Write-Host '[backend] Started and healthy: http://localhost:3001/api' -ForegroundColor Green
    } else {
        throw 'Backend did not become healthy in time. Check the AnonAA Backend window.'
    }
}

if ($RestartUnhealthy -and -not (Test-HttpOk -Url 'http://localhost:3001/api/health')) {
    Write-Host '[backend] Starting backend dev server...' -ForegroundColor Cyan
    Start-DevProcess -Title 'AnonAA Backend' -WorkingDirectory $BackendDir -Command 'npm run dev'
    if (Wait-ForHttpOk -Url 'http://localhost:3001/api/health' -TimeoutSeconds 30) {
        Write-Host '[backend] Started and healthy: http://localhost:3001/api' -ForegroundColor Green
    } else {
        throw 'Backend did not become healthy in time. Check the AnonAA Backend window.'
    }
}

$FrontendPort = Get-HealthyFrontendPort
if ($null -ne $FrontendPort) {
    Write-Host "[frontend] Health check passed: http://localhost:$FrontendPort/" -ForegroundColor Green
} elseif (Test-PortListening -Port 5173) {
    Write-Host '[frontend] Port 5173 is listening, but frontend health check failed.' -ForegroundColor Red
    if ($RestartUnhealthy) {
        Stop-PortProcess -Port 5173
    } else {
        throw 'Port 5173 is unhealthy or belongs to another service. Close it or re-run with -RestartUnhealthy.'
    }
} else {
    Write-Host '[frontend] Starting frontend dev server...' -ForegroundColor Cyan
    Start-DevProcess -Title 'AnonAA Frontend' -WorkingDirectory $FrontendDir -Command 'npm run dev'
    $FrontendPort = Wait-ForFrontendPort -TimeoutSeconds 30
    if ($null -ne $FrontendPort) {
        Write-Host "[frontend] Started and healthy: http://localhost:$FrontendPort/" -ForegroundColor Green
    } else {
        throw 'Frontend did not become healthy in time. Check the AnonAA Frontend window.'
    }
}

$FrontendPort = Get-HealthyFrontendPort
if ($RestartUnhealthy -and $null -eq $FrontendPort) {
    Write-Host '[frontend] Starting frontend dev server...' -ForegroundColor Cyan
    Start-DevProcess -Title 'AnonAA Frontend' -WorkingDirectory $FrontendDir -Command 'npm run dev'
    $FrontendPort = Wait-ForFrontendPort -TimeoutSeconds 30
    if ($null -ne $FrontendPort) {
        Write-Host "[frontend] Started and healthy: http://localhost:$FrontendPort/" -ForegroundColor Green
    } else {
        throw 'Frontend did not become healthy in time. Check the AnonAA Frontend window.'
    }
}

if ($null -eq $FrontendPort) {
    $FrontendPort = Get-HealthyFrontendPort
}

Write-Host ''
Write-Host '========================================'
Write-Host ' Startup complete'
Write-Host '========================================'
Write-Host "Frontend: http://localhost:$FrontendPort/"
Write-Host "ERC-4337 demo: http://localhost:$FrontendPort/erc4337"
Write-Host 'Backend health: http://localhost:3001/api/health'
Write-Host 'Local RPC: http://127.0.0.1:8545'

if ($OpenBrowser) {
    Start-Process "http://localhost:$FrontendPort/erc4337"
}
