# Latest parity validation

This follow-up starts from `cf3cada245391ad00052a2db75c7368df5afcf93` and integrates screenshot corrections at `d260944dd52100eaac1e870dacd4f0566176ae3c`. The base PR #6 remains the prior checkpoint.

## Changes and compatibility

- The Expo integration retains the Oxanium button and screen typography, soft aurora gradients, Dashboard and setup layout, notification count, and timestamp display. The Dashboard distinguishes absent, checking, unsupported, unavailable, locked and unlocked vault keys.
- Secure-note drafts and revealed content are view-scoped. Flutter drops them on root-session invalidation or backgrounding. Expo unmounts plaintext when it loses its foreground scope or vault, and rejects late results after lock, logout or account change. Closing the note or leaving its screen also drops the UI references. Saves already sent to Firebase contain ciphertext only. These changes do not wipe strings from the Dart or JavaScript runtime heap.
- Flutter hides legacy inline-trash files in the nominee portal like Expo. This is a presentation fix. Firestore's compatible legacy query can still return those records until audited migration and an upgraded query/rules rollout.
- Existing decrypted export cache behavior is unchanged from PR #6. Provider authorization, old nominee ID reconciliation, full Expo Will editing, recipient-encrypted Will inheritance, and physical Android export cleanup remain open. No Cloudinary migration, credential provisioning, or scheduled worker activation is part of this branch.

## Phone and Web comparison

Use a trusted private Wi-Fi network and the same synthetic account on both clients. This validation environment uses a fresh Firebase project named `demo-cryptaf-validation`. Only the Auth and Firestore emulators are enabled. Do not use production credentials or records. The first account is for comparison, and the second is for sign-out and account-switch checks.

| Surface | Isolated address |
| --- | --- |
| Flutter Web on the workstation | http://127.0.0.1:8186 |
| Expo Go on Android | exp://192.168.31.203:8096 |
| Firebase Auth | 192.168.31.203:18927 |
| Firestore | 192.168.31.203:19927 |

Use an Expo Go build that supports SDK 58 and open the Expo URL or scan the validation Metro QR code. From both clients sign into the same seeded account, enroll one synthetic vault key once, and use the same case-sensitive vault passphrase in the other client. Compare Home, empty and enrolled vault states, wizard progress, notifications and activity. For the note regression, reveal a synthetic note, then background the app, lock or sign out and switch accounts. Verify the note and unsaved drafts no longer show. Avoid including passwords, recovery phrases or decrypted content in screenshots. [Expo Go SDK matching](https://docs.expo.dev/troubleshooting/expo-go-version-mismatch/)

If restarting the isolated UI servers from this worktree, use Flutter Web with the flags below and Expo from `expo-app` with Node 22. The host and ports must match the disposable Firebase emulator configuration. Bind Auth and Firestore only to the trusted private interface when doing physical device testing. Never share emulator ports publicly. A LAN IP change requires changing the four host references above and in the launch commands. Use only these isolated server terminals when starting or stopping validation.

```powershell
flutter run -d web-server --web-hostname=127.0.0.1 --web-port=8186 --dart-define=USE_FIREBASE_EMULATOR=true --dart-define=FIREBASE_EMULATOR_PROJECT=demo-cryptaf-validation --dart-define=FIREBASE_EMULATOR_HOST=192.168.31.203 --dart-define=FIREBASE_AUTH_EMULATOR_PORT=18927 --dart-define=FIRESTORE_EMULATOR_PORT=19927
```

```powershell
$env:EXPO_NO_DOTENV = '1'
$env:EXPO_PUBLIC_USE_FIREBASE_EMULATOR = 'true'
$env:EXPO_PUBLIC_FIREBASE_EMULATOR_PROJECT = 'demo-cryptaf-validation'
$env:EXPO_PUBLIC_FIREBASE_EMULATOR_HOST = '192.168.31.203'
$env:EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT = '18927'
$env:EXPO_PUBLIC_FIRESTORE_EMULATOR_PORT = '19927'
$env:EXPO_PUBLIC_ALLOW_ISOLATED_CLOUDINARY_IN_EMULATOR = 'false'
npx expo start --go --lan --port 8096
```

The backend is shared for authentication and encrypted Firestore records. Flutter demo mode blocks Cloudinary writes, login and expiry email requests, and the external login IP lookup. Expo's isolated file adapter is device-local, so a new upload cannot be carried across clients in this environment. Use the synthetic CI fixtures for cross-client file envelope verification. Real provider and device sharing checks still require approved staging.
