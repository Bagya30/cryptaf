import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:encrypt/encrypt.dart' as enc;
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';

enum CryptoFailureReason {
  malformedRecord,
  invalidKey,
  unsupportedVersion,
  authenticationFailed,
  legacyCbcFailed,
  ambiguousFormat,
}

class CryptoDecryptionException implements Exception {
  final CryptoFailureReason reason;
  final String message;

  const CryptoDecryptionException(this.reason, this.message);

  @override
  String toString() => 'CryptoDecryptionException(${reason.name}): $message';
}

class DecryptStringResult {
  final bool success;
  final String? plaintext;
  final bool isLegacyPlaintext;
  final CryptoFailureReason? failureReason;
  final String? errorMessage;

  const DecryptStringResult._({
    required this.success,
    this.plaintext,
    this.isLegacyPlaintext = false,
    this.failureReason,
    this.errorMessage,
  });

  factory DecryptStringResult.ok(String plaintext, {bool isLegacyPlaintext = false}) =>
      DecryptStringResult._(
        success: true,
        plaintext: plaintext,
        isLegacyPlaintext: isLegacyPlaintext,
      );

  factory DecryptStringResult.err(CryptoFailureReason reason, String message) =>
      DecryptStringResult._(
        success: false,
        failureReason: reason,
        errorMessage: message,
      );
}

class EncryptionResult {
  final Uint8List encryptedBytes;
  final String iv;
  EncryptionResult(this.encryptedBytes, this.iv);
}

class GCMEnvelope {
  final Uint8List ciphertext;
  final String ivBase64;
  final String? saltBase64;
  final int cryptoVersion;

  GCMEnvelope({
    required this.ciphertext,
    required this.ivBase64,
    this.saltBase64,
    this.cryptoVersion = 1,
  });

  Map<String, dynamic> toMap() {
    return {
      'ciphertext': base64.encode(ciphertext),
      'iv': ivBase64,
      if (saltBase64 != null) 'salt': saltBase64,
      'v': cryptoVersion,
    };
  }

  factory GCMEnvelope.fromMap(Map<String, dynamic> map) {
    return GCMEnvelope(
      ciphertext: base64.decode(map['ciphertext'] as String),
      ivBase64: map['iv'] as String,
      saltBase64: map['salt'] as String?,
      cryptoVersion: map['v'] as int? ?? 1,
    );
  }
}

class CryptoService {
  // deriveKey(String password, String salt) - uses PBKDF2 with 10000 iterations to derive AES-256 key from user password
  String deriveKey(String password, String salt) {
    final passBytes = utf8.encode(password);
    final saltBytes = utf8.encode(salt);
    final hmac = Hmac(sha256, passBytes);

    final block1 = Uint8List(saltBytes.length + 4);
    block1.setAll(0, saltBytes);
    block1[saltBytes.length + 3] = 1;

    var u = hmac.convert(block1).bytes;
    final result = Uint8List.fromList(u);

    for (int i = 1; i < 10000; i++) {
      u = hmac.convert(u).bytes;
      for (int j = 0; j < result.length; j++) {
        result[j] ^= u[j];
      }
    }

    final keyBytes = Uint8List.sublistView(result, 0, 32);
    return base64.encode(keyBytes);
  }

  // deriveKeyV2(String password, String salt, {int iterations = 100000}) - uses PBKDF2 to derive AES-256 key from user password
  Future<String> deriveKeyV2(String password, String salt, {int iterations = 100000}) async {
    final passBytes = utf8.encode(password);
    final saltBytes = utf8.encode(salt);
    final hmac = Hmac(sha256, passBytes);

    final block1 = Uint8List(saltBytes.length + 4);
    block1.setAll(0, saltBytes);
    block1[saltBytes.length + 3] = 1;

    var u = hmac.convert(block1).bytes;
    final result = Uint8List.fromList(u);

    for (int i = 1; i < iterations; i++) {
      u = hmac.convert(u).bytes;
      for (int j = 0; j < result.length; j++) {
        result[j] ^= u[j];
      }
      
      // Yield to the event loop every 5000 iterations to prevent UI freezing on Web
      if (i % 5000 == 0) {
        await Future.delayed(Duration.zero);
      }
    }

    final keyBytes = Uint8List.sublistView(result, 0, 32);
    return base64.encode(keyBytes);
  }

  // encryptFile(Uint8List fileBytes, String key) - AES-256-CBC encryption
  EncryptionResult encryptFile(Uint8List fileBytes, String key,
      {String? ivBase64}) {
    final keyObj = enc.Key.fromBase64(key);
    final ivObj = ivBase64 != null
        ? enc.IV.fromBase64(ivBase64)
        : enc.IV.fromSecureRandom(16);

    final encrypter = enc.Encrypter(enc.AES(keyObj, mode: enc.AESMode.cbc));
    final encrypted = encrypter.encryptBytes(fileBytes, iv: ivObj);

    return EncryptionResult(encrypted.bytes, ivObj.base64);
  }

  // decryptFile(Uint8List encryptedBytes, String key) - AES-256-CBC decryption
  Uint8List decryptFile(Uint8List encryptedBytes, String key,
      {String? ivBase64}) {
    final keyObj = enc.Key.fromBase64(key);
    final ivObj =
        ivBase64 != null ? enc.IV.fromBase64(ivBase64) : enc.IV(Uint8List(16));

    final encrypter = enc.Encrypter(enc.AES(keyObj, mode: enc.AESMode.cbc));
    final decrypted =
        encrypter.decryptBytes(enc.Encrypted(encryptedBytes), iv: ivObj);

    return Uint8List.fromList(decrypted);
  }

  // generateDEK() - Generates a 256-bit (32 byte) random DEK
  String generateDEK() {
    return enc.Key.fromSecureRandom(32).base64;
  }

  // generateOfflineNomineeKey() - Generates a 12-character secure string
  String generateOfflineNomineeKey() {
    const chars =
        'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%^&*';
    final rnd = Random.secure();
    return String.fromCharCodes(Iterable.generate(
        12, (_) => chars.codeUnitAt(rnd.nextInt(chars.length))));
  }

  // generateEnrollmentCode() - Generates 16 bytes of randomness and encodes it in base64url without padding
  String generateEnrollmentCode() {
    final randomBytes = enc.IV.fromSecureRandom(16).bytes;
    return base64Url.encode(randomBytes).replaceAll('=', '');
  }

  // encryptFileGCM(Uint8List fileBytes, String key) - AES-256-GCM encryption
  GCMEnvelope encryptFileGCM(Uint8List fileBytes, String key,
      {String? ivBase64, String? saltBase64}) {
    final keyObj = enc.Key.fromBase64(key);
    final ivObj = ivBase64 != null
        ? enc.IV.fromBase64(ivBase64)
        : enc.IV.fromSecureRandom(12); // GCM standard IV size is 12 bytes

    final encrypter = enc.Encrypter(enc.AES(keyObj, mode: enc.AESMode.gcm));
    final encrypted = encrypter.encryptBytes(fileBytes, iv: ivObj);

    return GCMEnvelope(
        ciphertext: encrypted.bytes,
        ivBase64: ivObj.base64,
        saltBase64: saltBase64);
  }

  // decryptFileGCM(Uint8List encryptedBytes, String key) - AES-256-GCM decryption
  Uint8List decryptFileGCM(Uint8List encryptedBytes, String key,
      {String? ivBase64}) {
    final keyObj = enc.Key.fromBase64(key);
    final ivObj =
        ivBase64 != null ? enc.IV.fromBase64(ivBase64) : enc.IV(Uint8List(12));

    final encrypter = enc.Encrypter(enc.AES(keyObj, mode: enc.AESMode.gcm));
    final decrypted =
        encrypter.decryptBytes(enc.Encrypted(encryptedBytes), iv: ivObj);

    return Uint8List.fromList(decrypted);
  }

  // generateSessionId() - random secure session ID like "XF-992"
  String generateSessionId() {
    final num = 100 + Random.secure().nextInt(900);
    return 'XF-$num';
  }

  // Helper to generate a random salt
  String generateSalt() {
    final random = enc.IV.fromSecureRandom(16);
    return random.base64;
  }

  // Master key for internal app-level encryption (e.g. TOTP secrets)
  String get masterAppKey {
    final key = dotenv.env['MASTER_APP_KEY'] ?? '';
    if (key.isEmpty) {
      throw Exception(
          'MASTER_APP_KEY environment variable is missing or empty.');
    }
    return enc.Key.fromUtf8(key).base64;
  }

  String encryptString(String text, String key) {
    final res = encryptFile(utf8.encode(text), key);
    return '${res.iv}:${base64.encode(res.encryptedBytes)}';
  }

  String decryptString(String cipherText, String key,
      {bool allowLegacyPlaintext = false}) {
    return decryptStringStrict(
      cipherText,
      key,
      allowLegacyPlaintext: allowLegacyPlaintext,
    );
  }

  DecryptStringResult tryDecryptString(String cipherText, String key,
      {bool allowLegacyPlaintext = false}) {
    try {
      final isLegacy = allowLegacyPlaintext && !cipherText.contains(':');
      final plain = decryptStringStrict(
        cipherText,
        key,
        allowLegacyPlaintext: allowLegacyPlaintext,
      );
      return DecryptStringResult.ok(plain, isLegacyPlaintext: isLegacy);
    } on CryptoDecryptionException catch (e) {
      return DecryptStringResult.err(e.reason, e.message);
    } catch (e) {
      return DecryptStringResult.err(
          CryptoFailureReason.legacyCbcFailed, 'Decryption failed');
    }
  }

  String decryptStringStrict(String cipherText, String key,
      {bool allowLegacyPlaintext = false}) {
    if (cipherText.isEmpty) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.malformedRecord,
        'Empty encrypted payload.',
      );
    }

    // Validate key material before attempting decryption
    late final Uint8List keyBytes;
    try {
      keyBytes = base64.decode(key);
    } catch (_) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.invalidKey,
        'Encryption key is not valid Base64.',
      );
    }
    if (keyBytes.length != 32) {
      throw CryptoDecryptionException(
        CryptoFailureReason.invalidKey,
        'Invalid AES-256 key length: ${keyBytes.length} bytes.',
      );
    }

    // Support explicit JSON GCM envelope if passed as string
    if (cipherText.trimLeft().startsWith('{')) {
      late final Map<String, dynamic> map;
      try {
        map = Map<String, dynamic>.from(jsonDecode(cipherText) as Map);
      } catch (_) {
        throw const CryptoDecryptionException(
          CryptoFailureReason.malformedRecord,
          'Malformed JSON encrypted envelope.',
        );
      }
      final v = map['v'];
      if (v != 1 && v != 2) {
        throw CryptoDecryptionException(
          CryptoFailureReason.unsupportedVersion,
          'Unsupported envelope version: $v.',
        );
      }
      final iv = map['iv'];
      final ct = map['ciphertext'];
      if (iv is! String || ct is! String) {
        throw const CryptoDecryptionException(
          CryptoFailureReason.malformedRecord,
          'Missing iv or ciphertext in GCM envelope.',
        );
      }
      late final Uint8List ivBytes;
      late final Uint8List ctBytes;
      try {
        ivBytes = base64.decode(iv);
        ctBytes = base64.decode(ct);
      } catch (_) {
        throw const CryptoDecryptionException(
          CryptoFailureReason.malformedRecord,
          'Invalid Base64 in GCM envelope.',
        );
      }
      if (ivBytes.length != 12 || ctBytes.length < 16) {
        throw const CryptoDecryptionException(
          CryptoFailureReason.malformedRecord,
          'Invalid GCM IV or ciphertext length.',
        );
      }
      try {
        final decBytes = decryptFileGCM(ctBytes, key, ivBase64: iv);
        return utf8.decode(decBytes);
      } catch (_) {
        throw const CryptoDecryptionException(
          CryptoFailureReason.authenticationFailed,
          'AES-GCM authentication failed.',
        );
      }
    }

    final parts = cipherText.split(':');
    if (parts.length == 1) {
      if (allowLegacyPlaintext) {
        return cipherText;
      }
      throw const CryptoDecryptionException(
        CryptoFailureReason.ambiguousFormat,
        'Unrecognized or unversioned record format.',
      );
    }
    if (parts.length != 2) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.malformedRecord,
        'Malformed encrypted string format.',
      );
    }

    late final Uint8List ivBytes;
    late final Uint8List encBytes;
    try {
      ivBytes = base64.decode(parts[0]);
      encBytes = base64.decode(parts[1]);
    } catch (_) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.malformedRecord,
        'Invalid Base64 in encrypted string.',
      );
    }

    if (ivBytes.length != 16 || encBytes.isEmpty || encBytes.length % 16 != 0) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.malformedRecord,
        'Invalid CBC IV or ciphertext block length.',
      );
    }

    try {
      final decBytes = decryptFile(encBytes, key, ivBase64: parts[0]);
      return utf8.decode(decBytes);
    } catch (_) {
      throw const CryptoDecryptionException(
        CryptoFailureReason.legacyCbcFailed,
        'Legacy CBC decryption failed.',
      );
    }
  }

  // generate24WordRecoveryKey() - generates a 24-word recovery key
  String generate24WordRecoveryKey() {
    const List<String> wordlist = [
      'abandon',
      'ability',
      'able',
      'about',
      'above',
      'absent',
      'absorb',
      'abstract',
      'absurd',
      'abuse',
      'access',
      'accident',
      'account',
      'accuse',
      'achieve',
      'acid',
      'acoustic',
      'acquire',
      'across',
      'act',
      'action',
      'actor',
      'actress',
      'actual',
      'adapt',
      'add',
      'addict',
      'address',
      'adjust',
      'admit',
      'adult',
      'advance',
      'advice',
      'aerobic',
      'affair',
      'afford',
      'afraid',
      'again',
      'age',
      'agent',
      'agree',
      'ahead',
      'aim',
      'air',
      'airport',
      'aisle',
      'alarm',
      'album',
      'alcohol',
      'alert',
      'alien',
      'all',
      'alley',
      'allow',
      'almost',
      'alone',
      'alpha',
      'already',
      'also',
      'alter',
      'always',
      'amateur',
      'amazing',
      'among',
      'amount',
      'amused',
      'analyst',
      'anchor',
      'ancient',
      'anger',
      'angle',
      'angry',
      'animal',
      'ankle',
      'announce',
      'annual',
      'another',
      'answer',
      'antenna',
      'antique',
      'anxiety',
      'any',
      'apart',
      'apology',
      'appear',
      'apple',
      'approve',
      'april',
      'arch',
      'arctic',
      'area',
      'arena',
      'argue',
      'arm',
      'armed',
      'armor',
      'army',
      'around',
      'arrange',
      'arrest',
      'arrive',
      'arrow',
      'art',
      'artefact',
      'artist',
      'artwork',
      'ask',
      'aspect',
      'assault',
      'asset',
      'assist',
      'assume',
      'asthma',
      'athlete',
      'atom',
      'attack',
      'attend',
      'attitude',
      'attract',
      'auction',
      'audit',
      'august',
      'aunt',
      'author',
      'auto',
      'autumn',
      'average',
      'avocado',
      'avoid',
      'awake',
      'aware',
      'away',
      'awesome',
      'awful',
      'awkward',
      'axis',
      'baby',
      'bachelor',
      'bacon',
      'badge',
      'bag',
      'balance',
      'balcony',
      'ball',
      'bamboo',
      'banana',
      'banner',
      'bar',
      'barely',
      'bargain',
      'barrel',
      'base',
      'basic',
      'basket',
      'battle',
      'beach',
      'bean',
      'beauty',
      'because',
      'become'
    ];
    final random = enc.IV.fromSecureRandom(24);
    List<String> words = [];
    for (int i = 0; i < 24; i++) {
      final index = random.bytes[i] % wordlist.length;
      words.add(wordlist[index]);
    }
    return words.join(' ');
  }

  Future<bool> verifyVaultPassword(String inputPassword) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return false;
    try {
      final doc = await FirebaseFirestore.instance
          .collection('users')
          .doc(user.uid)
          .get();
      final recKeyEnc = doc.data()?['recoveryKey'] as String?;
      final vaultPassEnc = doc.data()?['vaultPasswordEncrypted'] as String?;
      if (recKeyEnc != null && vaultPassEnc != null) {
        final recKey = decryptString(recKeyEnc, masterAppKey);
        final actual = decryptString(vaultPassEnc, recKey);
        if (inputPassword == actual) return true;
      }
      // Do not treat Firebase account reauthentication as proof of vault password possession.
      return false;
    } catch (_) {
      return false;
    }
  }
}
