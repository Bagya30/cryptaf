# Cryptaf — Flutter vs Expo Go Visual & Functional Parity Checklist

Source of Truth: `lib/` (Flutter application)

| Flutter Screen | Expo Screen | Status | Notes |
|---|---|---|---|
| `splash_screen.dart` | `SplashScreen.tsx` | Migrated | Pulsing logo, typing title, `#0A0A0A` + `#C9A84C`, Oxanium font |
| `onboarding_screen.dart` | `OnboardingScreen.tsx` | Migrated | 4 slides, aurora background, gold dots, accurate client-encryption copy |
| `login_screen.dart` | `LoginScreen.tsx` | Migrated | GlassContainer, Firebase Auth email/password and reset; Google users can link a password in Flutter Security Settings |
| `signup_screen.dart` | `SignupScreen.tsx` | Migrated | Firebase Auth registration + auto email verification |
| `email_verification_screen.dart` | `EmailVerificationScreen.tsx` | Migrated | Verification gate + `reload()` refresh + resend |
| `two_factor_verification_screen.dart` | `TwoFactorVerificationScreen.tsx` | Migrated | Firebase provider TOTP challenge for enrolled users; legacy accounts require Flutter or recovery |
| `pin_lock_screen.dart` | `PinLockScreen.tsx` | Migrated | UID-scoped PBKDF2 PIN + throttling + `expo-local-authentication` |
| `dashboard_screen.dart` | `DashboardScreen.tsx` | Migrated | AppBar, 5-tab bottom nav, Profile PIN/Biometrics, Setup card, Vault card |
| `vault_view_screen.dart` | `VaultFilesScreen.tsx` | Migrated | Category chips (`AppConstants.fileCategories`), search, soft delete |
| `file_upload_screen.dart` | `FileUploadScreen.tsx` | Migrated | DocumentPicker, AES-GCM, pre-upload nominee key dialog, partial-batch retry |
| `file_view_screen.dart` | `FileViewScreen.tsx` | Migrated | GCM/legacy CBC decrypt (fail-closed) + on-device Hermes benchmark |
| `search_screen.dart` | `SearchScreen.tsx` | Migrated | Live search across non-deleted files & categories |
| `trash_screen.dart` | `TrashScreen.tsx` | Migrated | Restore & permanent delete |
| `setup_wizard_screen.dart` | `SetupWizardScreen.tsx` | Migrated | 5-step security checklist + root key enrollment trigger |
| `nominee_screen.dart` | `NomineeScreen.tsx` | Migrated | Trusted nominee list, remove nominee, add & portal actions |
| `add_nominee_screen.dart` | `AddNomineeScreen.tsx` | Migrated | Deterministic lowercase email nominee creation |
| `nominee_portal_screen.dart` | `NomineePortalScreen.tsx` | Migrated | Verified email + expired deadline check + Offline Access Key decryption |
| `emergency_screen.dart` | `EmergencyScreen.tsx` | Migrated | Atomic server-anchored Dead Man's Switch enable/disable/check-in |
| `password_manager_screen.dart` | `PasswordManagerScreen.tsx` | Migrated | Per-user `rootDEK` AES-GCM encrypted passwords CRUD |
| `secure_notes_screen.dart` | `SecureNotesScreen.tsx` | Migrated | Per-user `rootDEK` AES-GCM encrypted notes CRUD |
| `digital_will_screen.dart` | `DigitalWillScreen.tsx` | Migrated | Per-user `rootDEK` AES-GCM encrypted Digital Will |
| `document_expiry_screen.dart` | `DocumentExpiryScreen.tsx` | Migrated | Document expiry tracking CRUD |
| `vault_health_screen.dart` | `VaultHealthScreen.tsx` | Migrated | Exact `SecurityScoreHelper` scoring & recommendations |
| `activity_log_screen.dart` | `ActivityLogScreen.tsx` | Migrated | Firestore `activity_logs` viewer |
| `backup_screen.dart` | `BackupScreen.tsx` | Migrated | PBKDF2 v2 + AES-GCM encrypted backup export & restore verification |
| `security_settings_screen.dart` | `SecuritySettingsScreen.tsx` | Migrated | Per-user Root DEK password-change rewrapping |
| `scan_screen.dart` | `ScanScreen.tsx` | Migrated | `expo-camera` + `expo-image-manipulator` + AES-256-GCM upload (no ML auto-edge-crop in Expo Go) |
| `medical_emergency_screen.dart` | `MedicalEmergencyScreen.tsx` | Migrated | Owner-controlled, revocable opaque-token Medical QR (`react-native-qrcode-svg`, no medical PII in QR) |
| `assistant_screen.dart` | `AssistantScreen.tsx` | Migrated | Authenticated `askGemini` Cloud Function client (no client API key) |
| `notifications_screen.dart` | `NotificationsScreen.tsx` | Migrated | Firestore inbox + `expo-notifications` local alerts (remote FCM requires custom build) |
| `terms_screen.dart`, `privacy_policy_screen.dart`, `gdpr_screen.dart`, `app_info_screen.dart` | `InfoLegalScreen.tsx` | Migrated | Terms, Privacy Policy, GDPR & App Information |

## Final Parity & Security Verification Summary
- **Typography & Theme**: `Oxanium` (`400`, `500`, `600`, `700`), `#0A0A0A` background, `#111111` surface, `#C9A84C` gold accent, `#06B6D4` cyan progress, `AnimatedBackground` aurora orbs, `GlassContainer`, `GradientButton`, `SolidButton`.
- **Cross-Platform Crypto & Storage**: Byte-for-byte PBKDF2 v1/v2, AES-256-CBC, AES-256-GCM, `GCMEnvelope` parity verified; live Cloudinary sandbox (`dbkwa74hv`, `cryptaf_vault` preset) upload & AES-256-GCM decrypt verified.
- **Genuine Expo Go SDK 58 Limitations**: Native Google Sign-In OAuth redirects, remote FCM push notifications, and ML Kit document edge-detection require custom native builds outside official Expo Go.
- **Unresolved Infrastructure Requirements**: Server-enforced TOTP verification and authenticated Cloudinary asset deletion require server-side execution (Blaze Cloud Functions or dedicated backend holding `CLOUDINARY_API_SECRET`).
- **Remaining Legacy `masterAppKey` References (Flutter)**: `backup_screen.dart`, `security_settings_screen.dart`, `login_screen.dart`, `signup_screen.dart`, `two_factor_verification_screen.dart`.
