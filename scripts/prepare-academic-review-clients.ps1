param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^https://[a-zA-Z0-9.-]+/vaultAssets$')]
    [string] $BrokerUrl,
    [switch] $BuildWeb,
    [switch] $StartExpo
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location $repo
try {
    if ((node --version) -notmatch '^v22\.') { throw 'Use Node 22.' }
    if (-not ($BuildWeb -or $StartExpo)) { throw 'Select BuildWeb or StartExpo.' }
    if ($BuildWeb -and $StartExpo) { throw 'Run Web build and Metro in separate terminals.' }
    $defines = Get-Content -LiteralPath 'build/academic-review.public.json' -Raw | ConvertFrom-Json -AsHashtable
    if ($defines.CRYPTAF_STAGING_PROJECT -cne 'cryptaf-36296' -or $defines.CRYPTAF_ACADEMIC_REVIEW -cne 'true' -or
        $defines.USE_FIREBASE_EMULATOR -cne 'false' -or $defines.CRYPTAF_REVIEW_RUN_ID -cne 'review_academic2026_') {
        throw 'Unexpected review Firebase configuration.'
    }
    if ($BuildWeb) {
        $defines.CRYPTAF_REVIEW_BROKER_URL = $BrokerUrl
        $file = Join-Path $repo 'build/academic-review.live-public.json'
        $defines | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding utf8
        $source = Join-Path $repo 'build/academic-review-current'
        New-Item -ItemType Directory -Force -Path $source | Out-Null
        git archive --format=tar --output=build/academic-review-current.tar HEAD
        if ($LASTEXITCODE -ne 0) { throw 'Could not archive the verified revision.' }
        tar -xf build/academic-review-current.tar -C $source
        if ($LASTEXITCODE -ne 0) { throw 'Could not extract the disposable source.' }
        Set-Content -LiteralPath (Join-Path $source 'app_config.txt') '# Review build uses public Firebase settings only.'
        Push-Location $source
        try {
            flutter pub get
            if ($LASTEXITCODE -ne 0) { throw 'Flutter dependency setup failed.' }
            flutter build web --no-pub --no-tree-shake-icons --pwa-strategy none "--dart-define-from-file=$file"
            if ($LASTEXITCODE -ne 0) { throw 'Flutter Web build failed.' }
            node scripts/check-web-artifact.js build/web
            if ($LASTEXITCODE -ne 0) { throw 'Web artifact verification failed.' }
        } finally { Pop-Location }
    } else {
        $env:EXPO_NO_DOTENV = '1'
        foreach ($key in @('EXPO_PUBLIC_USE_FIREBASE_EMULATOR', 'EXPO_PUBLIC_FIREBASE_EMULATOR_HOST', 'EXPO_PUBLIC_FIREBASE_EMULATOR_PROJECT')) {
            [Environment]::SetEnvironmentVariable($key, $null, 'Process')
        }
        $env:EXPO_PUBLIC_CRYPTAF_ACADEMIC_REVIEW = 'true'
        $env:EXPO_PUBLIC_CRYPTAF_STAGING_PROJECT = 'cryptaf-36296'
        $env:EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'cryptaf-36296'
        $env:EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN = 'cryptaf-36296.firebaseapp.com'
        $env:EXPO_PUBLIC_FIREBASE_API_KEY = $defines.CRYPTAF_STAGING_API_KEY
        $env:EXPO_PUBLIC_FIREBASE_APP_ID = $defines.CRYPTAF_STAGING_APP_ID
        $env:EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID = $defines.CRYPTAF_STAGING_SENDER_ID
        $env:EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME = 'dbkwa74hv'
        $env:EXPO_PUBLIC_CRYPTAF_REVIEW_RUN_ID = $defines.CRYPTAF_REVIEW_RUN_ID
        $env:EXPO_PUBLIC_CRYPTAF_REVIEW_BROKER_URL = $BrokerUrl
        Push-Location expo-app
        try {
            node node_modules/expo/bin/cli start --go --lan --port 8097
            if ($LASTEXITCODE -ne 0) { throw 'Expo Metro failed.' }
        } finally { Pop-Location }
    }
} finally { Pop-Location }
