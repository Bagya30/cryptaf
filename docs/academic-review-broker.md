# Academic review runbook

Review code is based on Antigravity's combined review commit 691350af3fb9f4c495bed7fd359ee2f92ab5b101. The broker uses Firebase project cryptaf-36296 and Cloudinary environment dbkwa74hv. The normal staging and demo modes remain separate. Do not run the live commands until the project owner approves the exact operation and the review accounts.

## Approval and manual preparation

1. Start with the [review approval checklist](../review-rules/README.md). Request a Hosting preview for self-registration, then approve only the UID for each verified review account. A privileged operator creates the enrollment. Keep it when revoking access and set active to false.
2. Use an approved temporary identity limited to this project. It needs Firebase Rules Viewer for the deployed rules check, Firebase Authentication Viewer for the revocation lookup, and Firestore read/write permission for approved review operations. The Admin SDK bypasses client Firestore rules. IAM cannot limit this credential to the two UIDs, so use the server-managed enrollment and run-ID guard, supervise the process, and remove access afterwards. Prefer local Application Default Credentials (ADC) or service-account impersonation. If a protected credential file is explicitly approved, keep it outside the repo with restricted OS permissions and point GOOGLE_APPLICATION_CREDENTIALS at its path. Do not copy credential JSON or secrets into chat or a client build.
3. After the rule check passes, explicitly approve the synthetic live writes, the review-only Cloudinary transfers, the HTTPS tunnel and the separate Hosting preview. A production rules edit is a separate approval. If the check reports mismatch, stop. The broker does not lower deployed rule protections or accept a different ruleset silently.

## Workstation PowerShell

Use Node 22 and run from the isolated review checkout. These settings and the config check make no network request. Choose a fresh run ID and use the exact same ID in both clients.

    npm --prefix functions ci --no-audit --no-fund
    $env:CLOUDINARY_CLOUD_NAME = 'dbkwa74hv'
    $env:CRYPTAF_REVIEW_RUN_ID = 'review_academic2026_'
    $env:CRYPTAF_WEB_ORIGINS = 'https://<exact-review-web-host>'
    node functions/reviewBroker.js --check-config

After explicit read-only approval, authenticate ADC locally using your approved identity, then run only this read-only check:

    $env:CRYPTAF_REVIEW_LIVE_APPROVED = 'read-only'
    node functions/reviewBroker.js --check-rules

Once synthetic writes and provider access are explicitly approved, in the same PowerShell session provision the existing Cloudinary environment credentials without shell history or an env file:

    $env:CLOUDINARY_API_KEY = Read-Host 'Cloudinary API key' -MaskInput
    $env:CLOUDINARY_API_SECRET = Read-Host 'Cloudinary API secret' -MaskInput
    $env:CRYPTAF_REVIEW_LIVE_APPROVED = 'yes'
    node functions/reviewBroker.js --serve

The process binds to 127.0.0.1:8240. It checks deployed rules before listening and again before each eligible request. It requires a current server-managed enrollment for the configured run. It accepts only begin, finalize and owner download under the approved run ID. After separate tunnel approval, use a trusted HTTPS reverse proxy or an approved temporary tunnel in a separate terminal, for example:

    cloudflared tunnel --url http://127.0.0.1:8240

Use its exact public HTTPS URL plus /vaultAssets. Keep this tunnel running while both clients test. The signed Cloudinary upload and download descriptors contain the public Cloudinary API identifier and short-lived signatures, never the account secret. Keep descriptors and Firebase tokens out of console output and screenshots. [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)

## Client launch

**Expo Go, SDK 58.** In a fresh terminal with Node 22, cd expo-app and set the following variables. Use the values from the exact same Firebase Web app registration. Leave Expo emulator variables, Firebase Storage, Gemini, and unsigned Cloudinary preset configuration unset.

    $env:EXPO_NO_DOTENV='1'
    $env:EXPO_PUBLIC_CRYPTAF_ACADEMIC_REVIEW='true'
    $env:EXPO_PUBLIC_CRYPTAF_STAGING_PROJECT='cryptaf-36296'
    $env:EXPO_PUBLIC_FIREBASE_PROJECT_ID='cryptaf-36296'
    $env:EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN='cryptaf-36296.firebaseapp.com'
    $env:EXPO_PUBLIC_FIREBASE_API_KEY='<public Firebase Web API key>'
    $env:EXPO_PUBLIC_FIREBASE_APP_ID='<public Web app ID>'
    $env:EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID='<public sender ID>'
    $env:EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME='dbkwa74hv'
    $env:EXPO_PUBLIC_CRYPTAF_REVIEW_RUN_ID='review_academic2026_'
    $env:EXPO_PUBLIC_CRYPTAF_REVIEW_BROKER_URL='https://<approved-tunnel-host>/vaultAssets'
    npm ci
    npx expo start --go --lan --port 8097

**Flutter Web.** Use a disposable source copy, replace its app_config.txt with a comments-only file, and create a local JSON file outside the repo with these public defines:

    {
      "CRYPTAF_ACADEMIC_REVIEW": "true",
      "CRYPTAF_STAGING_PROJECT": "cryptaf-36296",
      "CRYPTAF_STAGING_API_KEY": "<same public key>",
      "CRYPTAF_STAGING_APP_ID": "<same public app ID>",
      "CRYPTAF_STAGING_SENDER_ID": "<same public sender ID>",
      "CRYPTAF_STAGING_CLOUDINARY_CLOUD_NAME": "dbkwa74hv",
      "CRYPTAF_REVIEW_RUN_ID": "review_academic2026_",
      "CRYPTAF_REVIEW_BROKER_URL": "https://<approved-tunnel-host>/vaultAssets"
    }

Build and inspect the artifact locally before seeking Hosting approval:

    Set-Content -LiteralPath app_config.txt '# Academic review uses public compile-time options only.'
    flutter pub get
    flutter build web --no-pub --no-tree-shake-icons --pwa-strategy none --dart-define-from-file=C:/path/review.public.json
    node scripts/check-web-artifact.js build/web

After separate Hosting approval, use only a named Hosting preview for the verified artifact, with an explicit cryptaf-36296 project target. Do not deploy rules, functions or the live Hosting channel. Set CRYPTAF_WEB_ORIGINS to the real preview origin on the broker. If Firebase authorized domains needs an addition, obtain approval for that setting too.

## Acceptance and shutdown

Use the approved owner in both clients. Enroll a new vault once, upload a small synthetic file from physical Expo Go, confirm its canonical encrypted file metadata in Firestore and its authenticated raw Cloudinary asset, then unlock the same vault and verify preview/decryption in Flutter Web. Verify the other approved account cannot read the owner's file. Show faculty only the named review UID, canonical record and exact provider asset. Browser CORS, the phone's network and real provider behavior have not yet been verified. If any step fails, report the failure. At the end stop the tunnel and broker, clear the session secrets, and revoke temporary access as approved.

## Second preview and live provider approvals

The first preview is for signup, email verification and login. It uses real Firebase but is compiled without the public broker URL and storage and Gemini fail closed. Use the enrollment sequence in review-rules/README.md. Once authorized, set CRYPTAF_WEB_ORIGINS to the exact assigned preview origin and use the same HTTPS tunnel URL and run ID in the next Flutter build and the Expo Metro session. Use the build path in firebase.academic-preview.json, not an older disposable copy. Update the one-day preview with --no-authorized-domains. Recheck registration, then upload and decrypt both ways with the same verified review owner, and test denial using a second enrolled account.

The tunnel exposes /vaultAssets and /askGemini. Gemini requires a separately approved Gemini API key and supported model, passed only to the Node process. Use Read-Host -MaskInput for GEMINI_API_KEY. Set GEMINI_MODEL to a model ID enabled on your key. Both clients derive /askGemini from the configured HTTPS broker and the server checks revoked sessions, email verification, enrollment, MFA policy and a transactional per-UID quota. No Gemini calls have been made.

The isolated emergency mode requires a one-hour derived deadline from a user's authenticated review check-in. Never shorten a production or legacy account deadline. The first preview has the existing duration selector, and the next broker-configured build adds a review-only one-hour option. The one-shot command is node scripts/check-emergency-status.js --academic-review and must remain stopped until separately authorized. It requires explicit CRYPTAF_REVIEW_EMERGENCY_APPROVED=yes, the exact CRYPTAF_REVIEW_RUN_ID, CRYPTAF_REVIEW_EMERGENCY_OWNER and CRYPTAF_REVIEW_EMERGENCY_NOMINEE UIDs, project-scoped ADC, and the existing EmailJS service/template/user IDs and private key. The UID-scoped mode reads only the two approved enrollment records, the selected owner and nominated recipient and associated state. Verify EmailJS private server-side API access and template recipient mapping before authorizing a test notification. An HTTP acceptance is not inbox receipt. Ambiguous delivery remains in the durable outbox for reconciliation. This sends a review deadline notice; nominee download through the temporary review broker remains gated and requires separate integration testing and authorization.
