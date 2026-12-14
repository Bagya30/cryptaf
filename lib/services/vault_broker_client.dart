import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:http/http.dart' as http;

import 'crypto_service.dart';
import 'provider_staging.dart';

class VaultBrokerClient {
  static const locatorPrefix = 'cryptaf-asset:';
  static const _timeout = Duration(seconds: 25);
  static const maxUploadCiphertextBytes = 10000000;
  static const maxUploadPlaintextBytes = maxUploadCiphertextBytes - 16;
  static const _limit = 25 * 1024 * 1024;

  void _checkSession(String uid) {
    if (FirebaseAuth.instance.currentUser?.uid != uid) {
      throw StateError('Vault session changed.');
    }
  }

  Future<Map<String, dynamic>> call(
      String uid, Map<String, dynamic> operation) async {
    if (!isProviderStaging) {
      throw StateError('Trusted provider storage is unavailable.');
    }
    _checkSession(uid);
    final project = Firebase.app().options.projectId;
    if (project != const String.fromEnvironment('CRYPTAF_STAGING_PROJECT')) {
      throw StateError('Unexpected Firebase storage project.');
    }
    if (isUnifiedVault && isAcademicReview) {
      throw StateError('Conflicting vault broker modes.');
    }
    final Uri uri;
    if (isAcademicReview) {
      final configured = Uri.tryParse(const String.fromEnvironment('CRYPTAF_REVIEW_BROKER_URL'));
      if (configured == null || configured.scheme != 'https' || configured.host.isEmpty ||
          configured.userInfo.isNotEmpty || configured.path != '/vaultAssets' ||
          configured.hasQuery || configured.hasFragment ||
          (configured.hasPort && configured.port != 443)) {
        throw StateError('The review broker needs an explicit HTTPS endpoint.');
      }
      uri = configured;
    } else if (isUnifiedVault) {
      uri = parseUnifiedVaultEndpoint(
          const String.fromEnvironment('CRYPTAF_UNIFIED_BROKER_URL'));
    } else {
      uri = Uri.https('us-central1-$project.cloudfunctions.net', '/vaultAssets');
    }
    final token = await FirebaseAuth.instance.currentUser!.getIdToken();
    _checkSession(uid);
    if (token == null) throw StateError('Sign in to use trusted storage.');
    final client = http.Client();
    try {
      final request = http.Request('POST', uri)
        ..followRedirects = false
        ..headers.addAll({
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json'
        })
        ..body = jsonEncode(operation);
      final result = await client.send(request).timeout(_timeout);
      _checkSession(uid);
      if (result.statusCode != 200) {
        throw StateError(
            'Trusted storage operation failed (HTTP \${result.statusCode}).');
      }
      final response = await http.Response.fromStream(result).timeout(_timeout);
      _checkSession(uid);
      return jsonDecode(response.body) as Map<String, dynamic>;
    } finally {
      client.close();
    }
  }

  Uri _providerUrl(String value, String path) {
    const environment =
        String.fromEnvironment('CRYPTAF_STAGING_CLOUDINARY_CLOUD_NAME');
    final url = Uri.parse(value);
    if (!RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(environment) ||
        url.origin != 'https://api.cloudinary.com' ||
        url.userInfo.isNotEmpty ||
        url.hasFragment ||
        url.path != '/v1_1/$environment/$path') {
      throw StateError('Unexpected staging Cloudinary endpoint.');
    }
    return url;
  }

  Future<void> upload(
      String uid, Uint8List bytes, Map<String, dynamic> record) async {
    if (bytes.length <= 16 || bytes.length > maxUploadCiphertextBytes) {
      throw ArgumentError('Encrypted files must be between 17 bytes and 10 MB.');
    }
    const reviewPrefix = String.fromEnvironment('CRYPTAF_REVIEW_RUN_ID');
    if (isAcademicReview && !RegExp(r'^review_[a-z0-9]{8,24}_$').hasMatch(reviewPrefix)) {
      throw StateError('A review run ID is required.');
    }
    final id = (isAcademicReview ? reviewPrefix : '') +
        CryptoService().generateDEK().replaceAll(RegExp(r'[+/=]'), '_');
    final mode = record['ownerKeyMode'];
    if (mode != null) {
      final capability = await call(uid, {'action': 'password-upload-capability', 'id': id});
      if (capability['ownerKeyMode'] != mode) {
        throw StateError('The broker does not support password uploads.');
      }
    }
    final begin = await call(uid, {
      'action': 'begin', 'id': id, 'bytes': bytes.length,
      if (mode != null) 'ownerKeyMode': mode,
    });
    final upload = begin['upload'] as Map<String, dynamic>;
    final request = http.MultipartRequest(
        'POST', _providerUrl(upload['url'] as String, 'raw/upload'))
      ..followRedirects = false
      ..fields.addAll((upload['fields'] as Map)
          .map((key, value) => MapEntry(key.toString(), value.toString())))
      ..files.add(http.MultipartFile.fromBytes('file', bytes,
          filename: 'encrypted.enc'));
    _checkSession(uid);
    final client = http.Client();
    try {
      final response = await client.send(request).timeout(_timeout);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw StateError(
            'Encrypted transfer failed (HTTP \${response.statusCode}).');
      }
    } finally {
      client.close();
    }
    final finalized =
        await call(uid, {'action': 'finalize', 'id': id, 'record': record});
    if (finalized['id'] != id || finalized['state'] != 'active') {
      throw StateError('Encrypted file was not confirmed.');
    }
  }

  Future<Uint8List> downloadLegacy(String uid, String locator) async {
    final url = Uri.tryParse(locator);
    const cloud = String.fromEnvironment('CRYPTAF_STAGING_CLOUDINARY_CLOUD_NAME');
    if (url == null || url.origin != 'https://res.cloudinary.com' ||
        url.userInfo.isNotEmpty || url.hasFragment ||
        url.pathSegments.length < 4 || url.pathSegments.first != cloud ||
        !['raw', 'image', 'video'].contains(url.pathSegments[1]) ||
        !['upload', 'authenticated', 'private'].contains(url.pathSegments[2])) {
      throw const FormatException('Untrusted legacy storage URL.');
    }
    return _readProviderBytes(uid, url);
  }

  Future<Uint8List> download(String uid, String locator, {String? ownerUid}) async {
    final result = await call(uid, {
      'action': ownerUid == null ? 'download' : 'nominee-download',
      'id': locator.substring(locatorPrefix.length),
      if (ownerUid != null) 'ownerUid': ownerUid,
    });
    return _readProviderBytes(uid, _providerUrl(result['url'] as String, 'asset/download'));
  }

  Future<Uint8List> _readProviderBytes(String uid, Uri url) async {
    _checkSession(uid);
    final client = http.Client();
    try {
      final request = http.Request('GET', url)..followRedirects = false;
      final response = await client.send(request).timeout(_timeout);
      if (response.statusCode != 200) {
        throw StateError('Encrypted asset download failed.');
      }
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in response.stream.timeout(_timeout)) {
        _checkSession(uid);
        if (bytes.length + chunk.length > _limit) {
          throw StateError('Encrypted asset exceeds the download limit.');
        }
        bytes.add(chunk);
      }
      _checkSession(uid);
      return bytes.takeBytes();
    } finally {
      client.close();
    }
  }
}

Uri parseUnifiedVaultEndpoint(String value) {
  final uri = Uri.tryParse(value);
  final host = RegExp(r'^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$');
  if (uri == null || !host.hasMatch(uri.host) ||
      value != 'https://${uri.host}/vaultAssets') {
    throw StateError('Configure the exact HTTPS Vercel vault endpoint.');
  }
  return uri;
}
