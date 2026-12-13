param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('CheckConfig', 'CheckRules', 'Serve')]
    [string] $Mode,
    [string] $GeminiModel
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location $repo
try {
    if ((node --version) -notmatch '^v22\.') { throw 'Use Node 22.' }
    $env:CLOUDINARY_CLOUD_NAME = 'dbkwa74hv'
    $env:CRYPTAF_WEB_ORIGINS = 'https://cryptaf-36296--academic-review-joaa4bjd.web.app'
    $env:CRYPTAF_REVIEW_RUN_ID = 'review_academic2026_'
    if ($Mode -eq 'CheckConfig') {
        node functions/reviewBroker.js --check-config
    } elseif ($Mode -eq 'CheckRules') {
        $env:CRYPTAF_REVIEW_LIVE_APPROVED = 'read-only'
        node functions/reviewBroker.js --check-rules
    } else {
        if ($env:CRYPTAF_REVIEW_LIVE_APPROVED -ne 'yes') {
            throw 'Explicit live review approval is required before starting the broker.'
        }
        $defaultAdc = Join-Path $env:APPDATA 'gcloud/application_default_credentials.json'
        if (-not $env:GOOGLE_APPLICATION_CREDENTIALS -and -not (Test-Path -LiteralPath $defaultAdc)) {
            $credential = Read-Host 'Local path to approved Firebase ADC JSON (path only)'
            if (-not (Test-Path -LiteralPath $credential -PathType Leaf)) { throw 'Firebase credential file unavailable.' }
            $env:GOOGLE_APPLICATION_CREDENTIALS = (Resolve-Path -LiteralPath $credential).Path
        }
        $env:CRYPTAF_REVIEW_LIVE_APPROVED = 'read-only'
        node functions/reviewBroker.js --check-rules
        if ($LASTEXITCODE -ne 0) { throw 'Firebase rules preflight failed. Broker was not started.' }
        $env:CRYPTAF_REVIEW_LIVE_APPROVED = 'yes'
        if (-not $env:CLOUDINARY_API_KEY) {
            $env:CLOUDINARY_API_KEY = Read-Host 'Cloudinary API key' -MaskInput
        }
        if (-not $env:CLOUDINARY_API_SECRET) {
            $env:CLOUDINARY_API_SECRET = Read-Host 'Cloudinary API secret' -MaskInput
        }
        if ($GeminiModel) {
            $env:GEMINI_MODEL = $GeminiModel
            if (-not $env:GEMINI_API_KEY) {
                $env:GEMINI_API_KEY = Read-Host 'Gemini API key' -MaskInput
            }
        }
        node functions/reviewBroker.js --serve
    }
    if ($LASTEXITCODE -ne 0) { throw "Review broker command failed ($LASTEXITCODE)." }
} finally {
    foreach ($key in @('CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'GEMINI_API_KEY', 'CRYPTAF_REVIEW_LIVE_APPROVED')) {
        [Environment]::SetEnvironmentVariable($key, $null, 'Process')
    }
    Pop-Location
}
