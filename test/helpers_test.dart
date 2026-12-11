import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/utils/app_constants.dart';
import 'package:cryptaf/utils/security_score_helper.dart';

void main() {
  group('AppConstants Tests', () {
    test('fileCategories preserves expected values and ordering', () {
      expect(
        AppConstants.fileCategories,
        equals(const [
          'Documents',
          'Medical',
          'Financial',
          'Legal',
          'Personal',
        ]),
      );
    });
  });

  group('SecurityScoreHelper Tests', () {
    test('minimum score is 50 when no security features are enabled', () {
      expect(
        SecurityScoreHelper.calculateScore(
          has2FA: false,
          hasEmergencyProtocol: false,
          nomineeCount: 0,
          fileCount: 0,
        ),
        equals(50),
      );
    });

    test('maximum score is 100 when all security features are enabled', () {
      expect(
        SecurityScoreHelper.calculateScore(
          has2FA: true,
          hasEmergencyProtocol: true,
          nomineeCount: 1,
          fileCount: 1,
        ),
        equals(100),
      );
    });

    test('threshold cases for nomineeCount and fileCount (> 0 vs 0)', () {
      expect(
        SecurityScoreHelper.calculateScore(
          has2FA: false,
          hasEmergencyProtocol: false,
          nomineeCount: 5,
          fileCount: 0,
        ),
        equals(65),
      );
      expect(
        SecurityScoreHelper.calculateScore(
          has2FA: false,
          hasEmergencyProtocol: false,
          nomineeCount: 0,
          fileCount: 10,
        ),
        equals(55),
      );
      expect(
        SecurityScoreHelper.calculateScore(
          has2FA: true,
          hasEmergencyProtocol: true,
          nomineeCount: 0,
          fileCount: 0,
        ),
        equals(80),
      );
    });

    test('recommendations cover all missing items and optimized state', () {
      final allMissing = SecurityScoreHelper.getRecommendations(
        has2FA: false,
        hasEmergencyProtocol: false,
        nomineeCount: 0,
        fileCount: 0,
      );
      expect(allMissing.length, equals(4));

      final optimized = SecurityScoreHelper.getRecommendations(
        has2FA: true,
        hasEmergencyProtocol: true,
        nomineeCount: 1,
        fileCount: 1,
      );
      expect(optimized, equals(['Your vault is fully optimized and secure!']));
    });
  });
}
