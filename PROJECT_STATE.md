# Cryptaf — Project Recovery & Current State

## 1. Branch & Integration Status
- **Active Integration Branch**: `integration/application-recovery` (Draft PR `#1` against `main`, not yet merged)
- **Baseline**: `main` (`610a8da6`)
- **CI Stabilization**:
  - Fixed `flutter analyze` warnings, Gitleaks allowlist for the verified public Firebase client API key (`.gitleaks.toml`), and Node `v22.23.5` / `npm 10.9.9` lockfile consistency (`package-lock.json`, `.nvmrc`).
  - Retired duplicate `deploy-and-test.yml` and broken Appium script references; replaced `android-e2e.yml` with `Android Build Verification`.
  - Added `.github/workflows/ci-tests.yml` running static analysis, Flutter unit/widget tests, Firestore security rules tests (local `demo-cryptaf` emulator), and mocked backend tests (`test/check-emergency-status.test.js`) with `$GITHUB_STEP_SUMMARY` reporting.

## 2. Integrated Application Improvements (`integration/application-recovery`)
- **Shared Utilities**:
  - `lib/utils/app_constants.dart`: Centralized `AppConstants.fileCategories` (`Documents`, `Medical`, `Financial`, `Legal`, `Personal`), integrated in `file_view_screen.dart`, `file_upload_screen.dart`, and `scan_web.dart`.
  - `lib/utils/security_score_helper.dart`: Centralized 100-point Vault Health score and recommendations in `vault_health_screen.dart`. (`dashboard_screen.dart` still uses its own inline score formula and was deferred for separate review.)
- **Encrypted Upload & Owner/Nominee Decryption Compatibility**:
  - `lib/services/vault_upload_service.dart`: Unified encrypted upload pipeline (`VaultUploadService`) supporting legacy AES-CBC owner-only uploads and AES-GCM envelope encryption (`ownerWrappedDEK` + `nomineeWrappedDEK`) for inheritable uploads.
  - Fail-closed inheritance validation (`validateOfflineNomineeKey`: `>= 12` chars, no whitespace, `>= 4` unique chars) before any blob upload or metadata write.
  - `VaultUploadService.decryptOwnerPayload` in `lib/screens/file_view_screen.dart` preserves legacy CBC owner decryption and adds AES-GCM envelope owner decryption with no silent CBC fallback on GCM/auth failures.
  - Existing `nominee_portal_screen.dart` continues using `nomineeWrappedDEK` + `decryptFileGCM`.
- **Batch Identity, Nominee Key Preservation & Failure Handling**:
  - `lib/screens/file_upload_screen.dart` generates and requires explicit user confirmation of the Nominee Offline Access Key **before** any inheritable upload begins, and cancels with zero uploads if declined.
  - Uses per-index batch tracking (`_UploadBatchItem`) and immutable `_ActiveBatchConfig` in memory so duplicate filenames and partially failed batches retry safely while preserving the confirmed nominee key and settings.
  - Reports `Succeeded`, `Failed`, and `Uncertain` upload counts separately.
  - `VaultUploadService` distinguishes deterministic pre-commit `FirebaseException` rejections from ambiguous timeouts/network failures (`isCommitUncertain: true`).
  - Replaced unsupported blanket zero-knowledge UI wording with accurate optional client-side file encryption descriptions.
- **Firestore Composite Index**:
  - Added `files` (`isInheritable` `ASCENDING`, `uploadedAt` `DESCENDING`) composite index in `firestore.indexes.json` matching the `nominee_portal_screen.dart` query.

## 3. Automated Test Coverage (Verified Locally)
- **Flutter Tests (`flutter test --no-pub`)**: **38 passed, 0 failed**
  - `test/crypto_test.dart`: 9
  - `test/helpers_test.dart`: 5
  - `test/inactivity_timer_test.dart`: 2
  - `test/totp_test.dart`: 8
  - `test/vault_upload_service_test.dart`: 8 (mocked Cloudinary/Firestore)
  - `test/file_upload_screen_test.dart`: 5 (mocked `VaultUploadService`, `skipStorageCheck: true`)
  - `test/widget_test.dart`: 1
- **Firestore Security Rules (`test/firestore_rules.test.js`)**: **23 passed** in local `demo-cryptaf` emulator.
- **Backend Emergency Status (`test/check-emergency-status.test.js`)**: **Passed** (mocked `MockFirestore` / `fetchMock`).

## 4. Remaining Security Risks, Pending Work & Deployment Restrictions
- **Pending `MASTER_APP_KEY` Remediation (Separate Security Track)**:
  - `app_config.txt` still contains the shared `MASTER_APP_KEY` used for TOTP secrets, App Lock PINs, Recovery Keys, Master Nominee Keys, Password Manager, Secure Notes, Digital Will, and Backups.
  - Treat the existing shared key as compromised; do not rotate or remove it until per-user DEK/KEK encryption, server-side TOTP verification, strong salted PIN hashing, and idempotent migration + regression tests are implemented.
- **Pending Cloudinary Orphan Reconciliation**:
  - Client-side Cloudinary deletion is disabled (`CLOUDINARY_API_SECRET` is server-only). Definite Firestore rejections after Cloudinary upload require a future authenticated Cloud Function cleanup job; ambiguous timeouts must not auto-delete blobs.
- **Scheduled Workflows Disabled**:
  - `check-document-expiry.yml` and `check-emergency-status.yml` remain `disabled_inactivity` in GitHub Actions. Do not re-enable `Check Emergency Status` until a read-only Firestore dry-run audit confirms no unintended overdue nominee releases.
- **Deferred Items**:
  - `functions/index.js` (`checkDeadMansSwitch` updates), `dashboard_screen.dart` score alignment, `scan_web.dart` image compression, `scan_mobile.dart` refactoring, and `notification_service.dart` VAPID key cleanup remain deferred.
