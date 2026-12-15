# Cryptaf Security Findings Report

## 1. Scope & Methodology
- **Branch:** `qa/ci-evidence` (based on commit `610a8da6c0074d38309aab5f38dabd4fb3309728`)
- **Methodology:** Static code inspection, dependency vulnerability audits (`npm audit --omit=dev --json`), Flutter static analysis, and automated emulator/unit test verification on GitHub Actions (`ubuntu-latest`).

## 2. Secret & Credential Hygiene Audit
- `.env` and local secret files are excluded via `.gitignore`.
- CI workflows use Firebase emulators and synthetic data only; no production credentials or tokens are logged.
- **Finding (`SEC-001`):** A legacy shared key configuration is bundled in client assets (`pubspec.yaml:64`) and consumed by legacy crypto paths (`lib/services/crypto_service.dart:194`).

## 3. Cryptographic & Key-Management Review
- **Envelope Encryption:** AES-256-GCM with 32-byte CSPRNG DEK, PBKDF2-HMAC-SHA256 KEK derivation with per-wrap random salt, and double-wrapping (`ownerWrappedDEK` + `nomineeWrappedDEK`).
- **Tamper & Negative Verification:** Verified via `test/crypto_test.dart` and `test/crypto_extended_test.dart` (wrong DEK, wrong Offline Access Key, mutated ciphertext/nonce/MAC all throw authentication errors).

## 4. Authorization & Dead Man's Switch Trust Boundary
- **Firestore Rules:** Verified via `test/firestore_rules.test.js` on the Firebase Firestore Emulator against `firestore.rules` (23 cases covering owner-only writes, server-anchored `request.time` deadlines, nominee email verification, and `privateInheritanceKeys` isolation).
- **Accepted Trade-off (`SEC-004`):** Dead Man's Switch enforcement relies on Firestore Security Rules (`request.time >= emergencyDeadline`) rather than cryptographic time-locking.

## 5. Auth Lifecycle, TOTP & Client Hardening
- **TOTP:** 30-second window with ±1 step tolerance, leading-zero string preservation, and rejection of malformed/out-of-window codes.
- **Dependencies (`SEC-002`, `SEC-003`):** `npm audit --omit=dev --json` reported 5 production advisories in root (0 critical, 4 high, 1 moderate) and 25 in `functions/` (3 critical, 15 high, 7 moderate).
  - **SEC-002 Context:** Firebase Cloud Functions are not deployed in production (Dead Man's Switch alerts run via GitHub Actions cron), so live exposure is mitigated until/unless Functions are deployed.
  - **SEC-003 Context:** Root Node packages are CI/test/script dependencies and are not shipped in the Flutter web/mobile client bundle.

## 6. Structured Findings Table

| ID | Severity | Component | Evidence (File & Symbol) | Status | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SEC-001 | High | Legacy Crypto Path | `lib/services/crypto_service.dart:194`; `pubspec.yaml:64` | Open | Remove bundled legacy shared key once legacy migration is complete. |
| SEC-002 | Critical | Cloud Functions Dependencies | `functions/package-lock.json` (`npm audit --omit=dev`) | Open | Review and upgrade vulnerable transitive dependencies in `functions/`. |
| SEC-003 | High | Root Node Dependencies | `package-lock.json` (`npm audit --omit=dev`) | Open | Update affected root tooling/SDK packages where compatible. |
| SEC-004 | Info | Dead Man's Switch | `firestore.rules` (`request.time` deadline check) | Accepted Trade-off | Document server-authoritative trust boundary in architecture notes. |
| SEC-005 | Low | Android Build Config | `android/app/build.gradle` (debug signing config) | Accepted Trade-off | Use release keystore in CI/CD before Play Store distribution. |
