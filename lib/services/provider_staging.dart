import 'package:firebase_core/firebase_core.dart';

const isAcademicReview = bool.fromEnvironment('CRYPTAF_ACADEMIC_REVIEW');
const isUnifiedVault = bool.fromEnvironment('CRYPTAF_UNIFIED_VAULT');
const isProviderStaging = isUnifiedVault || bool.fromEnvironment('CRYPTAF_PROVIDER_STAGING') || isAcademicReview;
const useFirebaseEmulator = bool.fromEnvironment('USE_FIREBASE_EMULATOR');
const allowLegacyProviderSideEffects =
    !isProviderStaging && !useFirebaseEmulator;

FirebaseOptions stagingFirebaseOptions({
  required String projectId,
  required String apiKey,
  required String appId,
  required String messagingSenderId,
}) {
  if (!RegExp(r'^[a-z][a-z0-9-]{4,28}[a-z0-9]$').hasMatch(projectId) ||
      ((isAcademicReview || isUnifiedVault) ? projectId != 'cryptaf-36296' : projectId == 'cryptaf-36296') ||
      projectId.startsWith('demo-') ||
      !RegExp(r'^AIza[A-Za-z0-9_-]{20,}$').hasMatch(apiKey) ||
      !RegExp(r'^[0-9]+$').hasMatch(messagingSenderId) ||
      !RegExp('^1:$messagingSenderId:web:[0-9a-f]+\$').hasMatch(appId)) {
    throw StateError(
        'A separate staging Firebase Web configuration is required.');
  }

  return FirebaseOptions(
    apiKey: apiKey,
    appId: appId,
    messagingSenderId: messagingSenderId,
    projectId: projectId,
    authDomain: '$projectId.firebaseapp.com',
  );
}
