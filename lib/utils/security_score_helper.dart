class SecurityScoreHelper {
  /// Calculates the Vault Health / Security Score based on a 100-point scale.
  /// 
  /// The formula is:
  /// - Base Score: 50
  /// - Two-Factor Authentication Enabled: +20
  /// - Dead Man's Switch Enabled: +10
  /// - At least one Nominee Added: +15
  /// - At least one File Uploaded: +5
  static int calculateScore({
    required bool has2FA,
    required bool hasEmergencyProtocol,
    required int nomineeCount,
    required int fileCount,
  }) {
    int score = 50;
    if (has2FA) {
      score += 20;
    }
    if (hasEmergencyProtocol) {
      score += 10;
    }
    if (nomineeCount > 0) {
      score += 15;
    }
    if (fileCount > 0) {
      score += 5;
    }
    return score.clamp(0, 100);
  }

  /// Generates recommendations based on the current security setup.
  static List<String> getRecommendations({
    required bool has2FA,
    required bool hasEmergencyProtocol,
    required int nomineeCount,
    required int fileCount,
  }) {
    List<String> recs = [];
    if (!has2FA) {
      recs.add('Enable Two-Factor Authentication in Security Settings.');
    }
    if (!hasEmergencyProtocol) {
      recs.add('Enable Dead Man\'s Switch (Emergency Protocol).');
    }
    if (nomineeCount == 0) {
      recs.add('Add at least one Trusted Nominee for inheritance.');
    }
    if (fileCount == 0) {
      recs.add('Upload your first secure document.');
    }
    if (recs.isEmpty) {
      recs.add('Your vault is fully optimized and secure!');
    }
    return recs;
  }
}
