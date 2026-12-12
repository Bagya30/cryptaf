param(
  [string]$Node = 'node',
  [string]$FirebaseCli
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (!$FirebaseCli) {
  $FirebaseCli = Join-Path $repo 'node_modules/firebase-tools/lib/bin/firebase.js'
}
$nodePath = (Get-Command $Node -ErrorAction Stop).Source
if ((& $nodePath --version) -notmatch '^v22\.') {
  throw 'Use Node 22 to run the vault-key emulator test.'
}
$cliPath = (Resolve-Path -LiteralPath $FirebaseCli).Path
$runner = Join-Path $repo 'expo-app/test/vaultKeyEmulator.integration.test.js'
$compiledSession = Join-Path $repo 'expo-app/.test-dist/services/vaultKeySessionService.js'
if (!(Test-Path -LiteralPath $compiledSession)) {
  throw 'Run Expo npm test under Node 22 first to compile the test modules.'
}

$ports = @(18875, 19875, 14875, 15875, 16875)
$portChecks = @()
try {
  foreach ($port in $ports) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
    $listener.ExclusiveAddressUse = $true
    $listener.Start()
    $portChecks += $listener
  }
} catch {
  throw 'A dedicated test port is already in use. No emulator was started.'
} finally {
  foreach ($listener in $portChecks) { $listener.Stop() }
}

$project = 'demo-cryptaf-key-remediation'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('cryptaf-vault-emulator-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($scratch)
Copy-Item -LiteralPath (Join-Path $repo 'firestore.rules') -Destination (Join-Path $scratch 'firestore.rules')
$config = @{
  firestore = @{ rules = 'firestore.rules' }
  emulators = @{
    singleProjectMode = $true
    auth = @{ host = '127.0.0.1'; port = 18875 }
    firestore = @{ host = '127.0.0.1'; port = 19875; websocketPort = 16875 }
    hub = @{ host = '127.0.0.1'; port = 14875 }
    logging = @{ host = '127.0.0.1'; port = 15875 }
    ui = @{ enabled = $false }
  }
} | ConvertTo-Json -Depth 5
$configPath = Join-Path $scratch 'firebase.json'
[IO.File]::WriteAllText($configPath, $config)
$command = '"{0}" "{1}"' -f $nodePath, $runner
$previousModulePath = $env:NODE_PATH
$toolsModules = (Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $cliPath) '../../..')).Path
$env:NODE_PATH = $toolsModules
$previousProject = $env:CRYPTAF_VAULT_TEST_PROJECT
$env:CRYPTAF_VAULT_TEST_PROJECT = $project

Push-Location -LiteralPath $scratch
try {
  & $nodePath $cliPath emulators:exec --non-interactive --config $configPath --project $project --only auth,firestore $command
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
  $env:CRYPTAF_VAULT_TEST_PROJECT = $previousProject
  $env:NODE_PATH = $previousModulePath
}
