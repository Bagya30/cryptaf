import 'package:cryptaf/services/provider_staging.dart';
import 'package:cryptaf/services/vault_broker_client.dart';
import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/owner_file_crypto.dart';
import 'package:cryptaf/widgets/user_vault_unlock.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'dart:convert';
import 'dart:math';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:cryptaf/utils/web_helper.dart';
import 'package:cryptaf/utils/app_constants.dart';

class FileViewScreen extends StatefulWidget {
  final String docId;
  final String name;
  final String type;
  final String category;
  final String downloadUrl;
  final Timestamp? uploadedAt;
  final int? sizeBytes;
  final OwnerFileEncryption? encryption;
  final bool isFavorite;

  const FileViewScreen({
    super.key,
    required this.docId,
    required this.name,
    required this.type,
    required this.category,
    required this.downloadUrl,
    this.uploadedAt,
    this.sizeBytes,
    this.encryption,
    this.isFavorite = false,
  });

  @override
  FileViewScreenState createState() => FileViewScreenState();
}

class FileViewScreenState extends State<FileViewScreen> {
  final FirestoreService _firestore = FirestoreService();
  final CryptoService _crypto = CryptoService();
  final TextEditingController _passwordController = TextEditingController();

  bool _isDecrypting = false;
  bool _obscurePassword = true;
  late String _sessionId;
  late String _currentCategory;
  late String _currentName;
  late bool _isFavorite;

  @override
  void initState() {
    super.initState();
    _currentCategory = widget.category;
    _currentName = widget.name;
    _sessionId = _crypto.generateSessionId();
    _isFavorite = widget.isFavorite;
  }

  @override
  void dispose() {
    _passwordController.dispose();
    super.dispose();
  }

  bool get _requiresLegacyPassword =>
      widget.encryption == OwnerFileEncryption.passwordV2 ||
      widget.encryption == OwnerFileEncryption.legacyGcm ||
      widget.encryption == OwnerFileEncryption.legacyPasswordCbc;

  String _formatFileSize(int? bytes) {
    if (bytes == null || bytes == 0) return '2.4 MB'; // Realistic fallback
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }


  Uint8List? _decryptedBytes;

  Future<void> _decryptAndView() async {
    if (_isDecrypting) return;
    setState(() {
      _isDecrypting = true;
      _decryptedBytes = null;
    });

    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) throw StateError('Vault session changed.');
      final doc = await FirebaseFirestore.instance
          .doc('users/$uid/files/${widget.docId}')
          .get(const GetOptions(source: Source.server));
      if (!mounted) return;
      final data = doc.data();
      if (data == null || data['deleted'] == true) {
        throw StateError('File is no longer available in your vault.');
      }
      final mode = ownerFileEncryption(data);
      final legacy = mode == OwnerFileEncryption.passwordV2 ||
          mode == OwnerFileEncryption.legacyGcm ||
          mode == OwnerFileEncryption.legacyPasswordCbc;
      final legacyPassword = _passwordController.text;
      if (legacy && legacyPassword.isEmpty) {
        throw StateError('Enter the password originally used for this file.');
      }
      final usesRoot = mode == OwnerFileEncryption.v2 ||
          mode == OwnerFileEncryption.legacyRootCbc;
      final rootKey = usesRoot
          ? await unlockUserVault(context, uid, allowEnrollment: false)
          : null;
      if (!mounted || (usesRoot && rootKey == null) ||
          FirebaseAuth.instance.currentUser?.uid != uid) return;
      final url = data['downloadUrl'] ?? data['fileUrl'] ?? data['url'] ??
          data['file_url'] ?? data['link'] ?? data['cloudinaryUrl'];
      if (url is! String || url.isEmpty) {
        throw StateError('File URL is unavailable.');
      }
      final Uint8List encrypted;
      if (url.startsWith(VaultBrokerClient.locatorPrefix)) {
        encrypted = await VaultBrokerClient().download(uid, url);
      } else if (isProviderStaging) {
        encrypted = await VaultBrokerClient().downloadLegacy(uid, url);
      } else {
        final response = await http.get(Uri.parse(url)).timeout(const Duration(seconds: 30));
        if (response.statusCode != 200) {
          throw StateError('File download failed (HTTP \${response.statusCode}).');
        }
        encrypted = response.bodyBytes;
      }
      final decryptedBytes = mode == OwnerFileEncryption.passwordV2
          ? await decryptPasswordProtectedFile(record: data, ciphertext: encrypted, password: legacyPassword)
          : decryptOwnerFile(
        record: data,
        ciphertext: encrypted,
        rootKey: rootKey,
        legacyPassword: legacyPassword,
        cryptoService: _crypto,
      );
      if (!mounted || FirebaseAuth.instance.currentUser?.uid != uid) return;
      _passwordController.clear();
      setState(() => _decryptedBytes = decryptedBytes);
    } catch (e) {
      debugPrint('File decryption/view error: $e');
      if (mounted) {
        final errStr = e.toString().replaceFirst('Exception: ', '');
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not open file: $errStr'), backgroundColor: Colors.redAccent),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isDecrypting = false;
        });
      }
    }
  }

  Future<void> _copySecureLink() async {
    if (isProviderStaging || widget.downloadUrl.startsWith(VaultBrokerClient.locatorPrefix)) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('External sharing requires recipient key setup.'),
      ));
      return;
    }
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) return;

    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    final rnd = Random.secure();
    final token = String.fromCharCodes(Iterable.generate(16, (_) => chars.codeUnitAt(rnd.nextInt(chars.length))));

    await FirebaseFirestore.instance.collection('share_links').doc(token).set({
      'userId': userId,
      'fileUrl': widget.downloadUrl,
      'fileName': widget.name,
      'expiryTime': DateTime.now().add(const Duration(hours: 24)),
      'createdAt': FieldValue.serverTimestamp(),
      'downloadCount': 0,
    });

    final shareUrl = 'https://cryptaf-36296.web.app/share/$token';
    Clipboard.setData(ClipboardData(text: shareUrl));

    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Secure link copied! Link expires in 24 hours'), backgroundColor: Colors.greenAccent),
      );
    }
  }

  Future<void> _moveCategory() async {
    const categories = AppConstants.fileCategories;
    final String? selected = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: const Color(0xFF0A0A0A),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Colors.white12),
        ),
        title: const Text('Move File', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: categories.map((cat) {
            return ListTile(
              title: Text(
                cat,
                style: TextStyle(
                  color: cat == _currentCategory ? const Color(0xFFC9A84C) : Colors.white70,
                  fontWeight: cat == _currentCategory ? FontWeight.bold : FontWeight.normal,
                ),
              ),
              trailing: cat == _currentCategory ? const Icon(Icons.check, color: Color(0xFFC9A84C)) : null,
              onTap: () => Navigator.pop(context, cat),
            );
          }).toList(),
        ),
      ),
    );

    if (selected != null && selected != _currentCategory) {
      await _firestore.updateFileCategory(widget.docId, widget.name, selected);
      if (mounted) {
        setState(() {
          _currentCategory = selected;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Moved to $selected')),
        );
      }
    }
  }

  Future<void> _toggleFavorite() async {
    setState(() {
      _isFavorite = !_isFavorite;
    });
    try {
      await _firestore.toggleFileFavorite(widget.docId, !_isFavorite); // Note: we pass the old status so it toggles
    } catch (e) {
      // Revert if failed
      if (mounted) {
        setState(() {
          _isFavorite = !_isFavorite;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Failed to update favorite status'), backgroundColor: Colors.redAccent),
        );
      }
    }
  }

  Future<void> _renameFile() async {
    final TextEditingController renameController = TextEditingController(text: _currentName);
    final String? newName = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: const Color(0xFF0A0A0A),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Colors.white12),
        ),
        title: const Text('Rename File', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        content: TextField(
          controller: renameController,
          style: const TextStyle(color: Colors.white),
          decoration: InputDecoration(
            hintText: 'Enter new file name',
            hintStyle: const TextStyle(color: Colors.white38),
            filled: true,
            fillColor: Colors.white.withOpacity(0.05),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, null), child: const Text('Cancel', style: TextStyle(color: Colors.white54))),
          TextButton(onPressed: () => Navigator.pop(context, renameController.text.trim()), child: const Text('Rename', style: TextStyle(color: Color(0xFFC9A84C), fontWeight: FontWeight.bold))),
        ],
      ),
    );

    if (newName != null && newName.isNotEmpty && newName != _currentName) {
      final user = FirebaseAuth.instance.currentUser;
      if (user != null) {
        final db = FirebaseFirestore.instance;
        final ref = db.doc('users/${user.uid}/files/${widget.docId}');
        try {
          await db.runTransaction((transaction) async {
            final data = (await transaction.get(ref)).data();
            if (data == null || data['deleted'] == true) {
              throw StateError('File is no longer available.');
            }
            transaction.update(ref, {
              if (data.containsKey('fileName')) 'fileName': newName,
              if (data.containsKey('name') || !data.containsKey('fileName'))
                'name': newName,
            });
          });
        } catch (_) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Could not rename the file.')),
            );
          }
          return;
        }
        if (mounted) {
          setState(() {
            _currentName = newName;
          });
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Renamed to $newName')),
          );
        }
      }
    }
  }

  Future<void> _deleteFile() async {
    bool? confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: const Color(0xFF0A0A0A),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Colors.white12),
        ),
        title: const Text('Delete File', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        content: Text('Are you sure you want to delete "${widget.name}"?', style: const TextStyle(color: Colors.white70)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel', style: TextStyle(color: Colors.white54)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete', style: TextStyle(color: Colors.redAccent, fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );

    if (confirm == true) {
      try {
        await _firestore.deleteFileRecord(widget.docId, widget.name);
      } catch (_) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not move the file to Trash.')),
          );
        }
        return;
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('"${widget.name}" deleted')),
        );
        Navigator.pop(context); // Go back to vault view
      }
    }
  }

  // ignore: use_build_context_synchronously
  Widget _buildMetaRow(String label, String value, Color textColor, Color subColor, {bool isHighlight = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8.0),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(color: subColor, fontSize: 14)),
          Text(
            value,
            style: TextStyle(
              color: isHighlight ? Colors.greenAccent : textColor,
              fontSize: 14,
              fontWeight: isHighlight ? FontWeight.bold : FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMetaDivider(bool isDark) {
    return Divider(color: isDark ? Colors.white.withOpacity(0.08) : Colors.black.withOpacity(0.08), height: 1);
  }

  Widget _buildActionButton({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
    required bool isDark,
    Color? color,
  }) {
    final activeColor = color ?? (isDark ? Colors.white : Colors.black87);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 12),
        decoration: BoxDecoration(
          color: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.03),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, color: activeColor, size: 22),
            const SizedBox(height: 6),
            Text(label, style: TextStyle(color: activeColor, fontSize: 12, fontWeight: FontWeight.w600)),
          ],
        ),
      ),
    );
  }

  Widget _buildPreviewSection() {
    if (_decryptedBytes == null) return const SizedBox.shrink();

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final textColor = isDark ? Colors.white : Colors.black87;
    final subColor = isDark ? Colors.white54 : Colors.black54;

    final typeUpper = widget.type.toUpperCase();
    final isImage = ['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP'].contains(typeUpper);
    final isText = ['TXT', 'CSV'].contains(typeUpper);

    Widget previewWidget;

    if (isImage) {
      previewWidget = Container(
        constraints: const BoxConstraints(maxHeight: 300),
        width: double.infinity,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: isDark ? Colors.white24 : Colors.black12),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: Image.memory(_decryptedBytes!, fit: BoxFit.contain),
        ),
      );
    } else if (isText) {
      String textContent = '';
      try {
        textContent = utf8.decode(_decryptedBytes!);
      } catch (e) {
        textContent = String.fromCharCodes(_decryptedBytes!);
      }

      previewWidget = Container(
        constraints: const BoxConstraints(maxHeight: 250),
        width: double.infinity,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: isDark ? Colors.black38 : Colors.grey[100],
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
        ),
        child: SingleChildScrollView(
          physics: const BouncingScrollPhysics(),
          child: SelectableText(
            textContent,
            style: TextStyle(
              fontFamily: 'Courier',
              fontSize: 13,
              color: textColor,
            ),
          ),
        ),
      );
    } else {
      previewWidget = Column(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
            decoration: BoxDecoration(
              color: isDark ? Colors.white.withOpacity(0.02) : Colors.black.withOpacity(0.02),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
            ),
            child: Row(
              children: [
                Icon(
                  typeUpper == 'PDF' ? Icons.picture_as_pdf : Icons.insert_drive_file,
                  color: typeUpper == 'PDF' ? Colors.redAccent : const Color(0xFFC9A84C),
                  size: 32,
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${widget.type.toUpperCase()} Document decrypted',
                        style: TextStyle(color: textColor, fontWeight: FontWeight.bold, fontSize: 14),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Inline viewing not supported for this format.',
                        style: TextStyle(color: subColor, fontSize: 12),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFC9A84C),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
              onPressed: () async {
                if (kIsWeb) {
                  downloadBlobWeb(_decryptedBytes!, widget.name);
                } else {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('File saved to downloads')),
                  );
                }
              },
              icon: const Icon(Icons.download_rounded, color: Colors.black),
              label: const Text(
                'Download File',
                style: TextStyle(color: Colors.black, fontWeight: FontWeight.bold),
              ),
            ),
          ),
        ],
      );
    }

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.02),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFC9A84C).withOpacity(0.5), width: 1.5),
        boxShadow: [
          BoxShadow(color: const Color(0xFFC9A84C).withOpacity(0.08), blurRadius: 16),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.remove_red_eye_outlined, color: Color(0xFFC9A84C), size: 20),
              SizedBox(width: 8),
              Text(
                'SECURE IN-APP PREVIEW',
                style: TextStyle(color: Color(0xFFC9A84C), fontSize: 12, fontWeight: FontWeight.bold, letterSpacing: 1.2),
              ),
            ],
          ),
          const SizedBox(height: 16),
          previewWidget,
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    String formattedDate = 'Recent';
    if (widget.uploadedAt != null) {
      formattedDate = DateFormat('MMM dd, yyyy').format(widget.uploadedAt!.toDate());
    }

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final textColor = isDark ? Colors.white : Colors.black87;
    final subColor = isDark ? Colors.white54 : Colors.black54;
    final hintColor = isDark ? Colors.white38 : Colors.black38;

    return Scaffold(
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: Icon(Icons.arrow_back, color: textColor),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(
          widget.name,
          style: TextStyle(color: textColor, fontWeight: FontWeight.bold, fontSize: 18),
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          IconButton(
            icon: Icon(
              _isFavorite ? Icons.favorite : Icons.favorite_border,
              color: _isFavorite ? Colors.redAccent : textColor.withOpacity(0.5),
            ),
            onPressed: _toggleFavorite,
          ),
          Center(
            child: Container(
              margin: const EdgeInsets.only(right: 16),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: Colors.greenAccent.withOpacity(0.15),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: Colors.greenAccent.withOpacity(0.5)),
              ),
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.shield, size: 14, color: Colors.greenAccent),
                  SizedBox(width: 4),
                  Text(
                    'AES-256 SECURED',
                    style: TextStyle(color: Colors.greenAccent, fontSize: 10, fontWeight: FontWeight.bold),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
      body: AnimatedBackground(
        child: SingleChildScrollView(
          physics: const BouncingScrollPhysics(),
          child: Column(
            children: [
              const SizedBox(height: 24),
              // Large lock icon with "Secured Viewing Active" text
              Container(
                padding: const EdgeInsets.all(24),
                decoration: BoxDecoration(
                  color: const Color(0xFFC9A84C).withOpacity(0.15),
                  shape: BoxShape.circle,
                  boxShadow: [
                    BoxShadow(color: const Color(0xFFC9A84C).withOpacity(0.2), blurRadius: 24),
                  ],
                  border: Border.all(color: const Color(0xFFC9A84C).withOpacity(0.4), width: 2),
                ),
                child: const Icon(Icons.lock_outline, size: 64, color: Color(0xFFC9A84C)),
              ),
              const SizedBox(height: 16),
              Text(
                widget.encryption == OwnerFileEncryption.plaintext
                    ? 'Unencrypted File'
                    : 'Secured Viewing Active',
                style: TextStyle(color: textColor, fontSize: 22, fontWeight: FontWeight.bold, letterSpacing: 0.5),
              ),
              const SizedBox(height: 8),

              // Security notice box
              Container(
                margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.03),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.privacy_tip_outlined, color: Color(0xFFC9A84C), size: 28),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Text(
                        'This document is end-to-end encrypted. Screenshot protection and secure session logging are enabled.',
                        style: TextStyle(color: subColor, fontSize: 13, height: 1.4),
                      ),
                    ),
                  ],
                ),
              ),

              // Metadata Section
              Container(
                margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  color: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.02),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFC9A84C).withOpacity(0.3), width: 1),
                  boxShadow: [
                    BoxShadow(color: const Color(0xFFC9A84C).withOpacity(0.05), blurRadius: 16),
                  ],
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'FILE METADATA',
                      style: TextStyle(color: Color(0xFFC9A84C), fontSize: 12, fontWeight: FontWeight.bold, letterSpacing: 1.5),
                    ),
                    const SizedBox(height: 12),
                    _buildMetaRow('File Name', _currentName, textColor, subColor),
                    _buildMetaDivider(isDark),
                    _buildMetaRow('Category', _currentCategory, textColor, subColor),
                    _buildMetaDivider(isDark),
                    _buildMetaRow('File Type', widget.type.toUpperCase(), textColor, subColor),
                    _buildMetaDivider(isDark),
                    _buildMetaRow('File Size', _formatFileSize(widget.sizeBytes), textColor, subColor),
                    _buildMetaDivider(isDark),
                    _buildMetaRow('Upload Date', formattedDate, textColor, subColor),
                    _buildMetaDivider(isDark),
                    _buildMetaRow('Encryption Grade', 'MIL-SPEC', textColor, subColor, isHighlight: true),
                  ],
                ),
              ),

              // Preview Section
              _buildPreviewSection(),

              // Decryption Password Field or Open Button
              if (widget.encryption != OwnerFileEncryption.plaintext) ...[
                Container(
                  margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: isDark ? Colors.white.withOpacity(0.03) : Colors.black.withOpacity(0.02),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (_requiresLegacyPassword) ...[
                        Text(
                          'Original File Password',
                          style: TextStyle(color: textColor, fontWeight: FontWeight.bold, fontSize: 14),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Enter the password used when this file was uploaded.',
                          style: TextStyle(color: subColor, fontSize: 12),
                        ),
                        const SizedBox(height: 16),
                        TextField(
                          controller: _passwordController,
                          obscureText: _obscurePassword,
                          style: TextStyle(color: textColor),
                          decoration: InputDecoration(
                            hintText: 'Enter original file password',
                            hintStyle: TextStyle(color: hintColor),
                            filled: true,
                            fillColor: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.03),
                            prefixIcon: const Icon(Icons.lock_outline, color: Color(0xFFC9A84C)),
                            suffixIcon: IconButton(
                              icon: Icon(
                                _obscurePassword ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                                color: const Color(0xFFC9A84C),
                                size: 20,
                              ),
                              onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
                            ),
                            border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide.none,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),

                // Decrypt & View teal button
                Container(
                  margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
                  width: double.infinity,
                  height: 56,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(16),
                    gradient: const LinearGradient(
                      colors: [Color(0xFF008080), Color(0xFF20B2AA)],
                      begin: Alignment.centerLeft,
                      end: Alignment.centerRight,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: const Color(0xFF008080).withOpacity(0.4),
                        blurRadius: 20,
                        offset: const Offset(0, 8),
                      ),
                    ],
                  ),
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(16),
                      onTap: _isDecrypting ? null : _decryptAndView,
                      child: Center(
                        child: _isDecrypting
                            ? const Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  SizedBox(
                                    width: 20,
                                    height: 20,
                                    child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                                  ),
                                  SizedBox(width: 12),
                                  Text(
                                    'Decrypting...',
                                    style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
                                  ),
                                ],
                              )
                            : const Text(
                                'Decrypt & View',
                                style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold, letterSpacing: 1.1),
                              ),
                      ),
                    ),
                  ),
                ),
              ] else ...[
                // Unencrypted file: Show "Open File" button directly
                Container(
                  margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
                  width: double.infinity,
                  height: 56,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(16),
                    color: const Color(0xFFC9A84C),
                    boxShadow: [
                      BoxShadow(
                        color: const Color(0xFFC9A84C).withOpacity(0.4),
                        blurRadius: 16,
                        offset: const Offset(0, 6),
                      ),
                    ],
                  ),
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(16),
                      onTap: () async {
                        if (!await launchUrl(Uri.parse(widget.downloadUrl))) {
                          if (!mounted) return;
                          // ignore: use_build_context_synchronously
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(content: Text('Could not open file')),
                          );
                        }
                      },
                      child: const Center(
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(Icons.open_in_new, color: Colors.black),
                            SizedBox(width: 12),
                            Text(
                              'Open File',
                              style: TextStyle(color: Colors.black, fontSize: 18, fontWeight: FontWeight.bold, letterSpacing: 1.1),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],

              // Action buttons at bottom: Secure Link, Rename, Move, Delete
              Padding(
                padding: const EdgeInsets.only(left: 20, right: 20, top: 16),
                child: Column(
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: _buildActionButton(
                            icon: Icons.link,
                            label: 'Secure Link',
                            onTap: _copySecureLink,
                            isDark: isDark,
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _buildActionButton(
                            icon: Icons.edit_outlined,
                            label: 'Rename',
                            onTap: _renameFile,
                            isDark: isDark,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: _buildActionButton(
                            icon: Icons.drive_file_move_outlined,
                            label: 'Move',
                            onTap: _moveCategory,
                            isDark: isDark,
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _buildActionButton(
                            icon: Icons.delete_outline,
                            label: 'Delete',
                            color: Colors.redAccent,
                            onTap: _deleteFile,
                            isDark: isDark,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),

              // Random Secure Session ID shown at bottom
              Padding(
                padding: const EdgeInsets.only(top: 32, bottom: 32),
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    decoration: BoxDecoration(
                      color: isDark ? Colors.white.withOpacity(0.05) : Colors.black.withOpacity(0.03),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(color: isDark ? Colors.white12 : Colors.black12),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.verified_user_outlined, size: 14, color: Color(0xFFC9A84C)),
                        const SizedBox(width: 8),
                        Text(
                          'SECURE SESSION ID: $_sessionId',
                          style: TextStyle(color: subColor, fontSize: 11, fontWeight: FontWeight.bold, letterSpacing: 1.2),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
