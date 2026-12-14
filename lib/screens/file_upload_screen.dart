import 'package:flutter/material.dart';
import 'package:file_picker/file_picker.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/provider_staging.dart';
import 'package:cryptaf/services/vault_upload_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'package:cryptaf/widgets/user_vault_unlock.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/utils/app_constants.dart';

class _UploadBatchItem {
  final int index;
  final PlatformFile file;
  String status = 'Pending';

  _UploadBatchItem({
    required this.index,
    required this.file,
  });
}

class _ActiveBatchConfig {
  final bool isEncrypted;
  final bool isInheritable;
  final String category;
  String? ownerUid;
  String? nomineeKey;
  bool nomineeKeyConfirmed = false;

  _ActiveBatchConfig({
    required this.isEncrypted,
    required this.isInheritable,
    required this.category,
  });
}

class FileUploadScreen extends StatefulWidget {
  final VaultUploadService? uploadService;
  final CryptoService? cryptoService;
  final List<PlatformFile>? initialFiles;
  final bool skipStorageCheck;
  final Future<bool> Function(String nomineeKey)? confirmNomineeKeyOverride;
  final Future<({String uid, String key})?> Function()? unlockRootKey;

  const FileUploadScreen({
    super.key,
    this.uploadService,
    this.cryptoService,
    this.initialFiles,
    this.skipStorageCheck = false,
    this.confirmNomineeKeyOverride,
    this.unlockRootKey,
  });

  @override
  FileUploadScreenState createState() => FileUploadScreenState();
}

class FileUploadScreenState extends State<FileUploadScreen> {
  late final CryptoService _crypto;
  late final VaultUploadService _vaultUploadService;
  final _uploadPassword = TextEditingController();
  bool _obscurePassword = true;

  @override
  void dispose() {
    _uploadPassword.dispose();
    super.dispose();
  }

  List<_UploadBatchItem> _batchItems = [];

  bool isEncrypted = true;
  bool isInheritable = false;
  bool isUploading = false;
  bool _isConfirmingNomineeKey = false;
  bool _isUnlockingVault = false;
  String selectedCategory = 'Documents';
  final List<String> categories = AppConstants.fileCategories;

  bool _showStorageWarning = false;

  // Immutable in-memory batch snapshot preserved across partial-failure retries
  _ActiveBatchConfig? _activeBatch;
  String? _lastBatchSummary;

  bool get _settingsLocked => isUploading || _isConfirmingNomineeKey || _isUnlockingVault || _activeBatch != null;

  @override
  void initState() {
    super.initState();
    _crypto = widget.cryptoService ?? CryptoService();
    _vaultUploadService = widget.uploadService ?? VaultUploadService();
    if (widget.initialFiles != null && widget.initialFiles!.isNotEmpty) {
      _batchItems = [
        for (int i = 0; i < widget.initialFiles!.length; i++)
          _UploadBatchItem(index: i, file: widget.initialFiles![i]),
      ];
    }
    if (!widget.skipStorageCheck) {
      _calculateStorageUsed();
    }
  }

  Future<void> _calculateStorageUsed() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    try {
      final snap = await FirebaseFirestore.instance
          .collection('users')
          .doc(uid)
          .collection('files')
          .get();
      int total = 0;
      for (var doc in snap.docs) {
        final data = doc.data();
        final int size = data['sizeBytes'] as int? ?? 0;
        total += size;
      }
      if (mounted) {
        setState(() {
          // 80% of 1GB (1GB = 1024 * 1024 * 1024 bytes = 1,073,741,824 bytes).
          // 80% of 1GB = 858,993,459 bytes.
          _showStorageWarning = total >= 858993459;
        });
      }
    } catch (e) {
      debugPrint('Error calculating storage used: $e');
    }
  }

  Future<void> pickFiles() async {
    if (isUploading || _isConfirmingNomineeKey || _isUnlockingVault) return;
    FilePickerResult? result = await FilePicker.platform.pickFiles(
      withData: true,
      allowMultiple: true,
      type: FileType.custom,
      allowedExtensions: [
        'pdf',
        'jpg',
        'jpeg',
        'png',
        'doc',
        'docx',
        'txt',
        'mp4',
        'mp3',
        'xlsx',
        'xls',
        'ppt',
        'pptx',
        'zip'
      ],
    );

    if (!mounted) return;
    if (result != null) {
      setState(() {
        _batchItems = [
          for (int i = 0; i < result.files.length; i++)
            _UploadBatchItem(index: i, file: result.files[i]),
        ];
        // New batch selection clears any previous batch snapshot
        _activeBatch = null;
        _lastBatchSummary = null;
      });
    }
  }

  Future<bool> _confirmNomineeKeyBeforeUpload(String nomineeKey) async {
    if (widget.confirmNomineeKeyOverride != null) {
      return widget.confirmNomineeKeyOverride!(nomineeKey);
    }
    final bool? confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => PopScope(
        canPop: false,
        child: AlertDialog(
          backgroundColor: const Color(0xFF0A0A0A),
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
              side: const BorderSide(color: Colors.white12)),
          title: const Text('Save Nominee Access Key Before Upload',
              style:
                  TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text(
                'Write this exact key down and share it securely with your nominee before uploading. Cryptaf cannot recover this key if an upload partially fails or after you leave:',
                style: TextStyle(color: Colors.white70)),
            const SizedBox(height: 20),
            SelectableText(nomineeKey,
                style: const TextStyle(
                    color: Color(0xFFC9A84C),
                    fontSize: 22,
                    fontWeight: FontWeight.bold,
                    letterSpacing: 2)),
          ]),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child:
                  const Text('Cancel', style: TextStyle(color: Colors.white54)),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('I Have Saved This Key',
                  style: TextStyle(
                      color: Color(0xFFC9A84C), fontWeight: FontWeight.bold)),
            ),
          ],
        ),
      ),
    );
    return confirmed == true;
  }

  Future<void> uploadFiles() async {
    if (isUploading || _isConfirmingNomineeKey || _isUnlockingVault || _batchItems.isEmpty) return;

    // Initialize or reuse immutable batch config across retries
    _ActiveBatchConfig batch = _activeBatch ??
        _ActiveBatchConfig(
          isEncrypted: isUnifiedVault || isEncrypted,
          isInheritable: isEncrypted && isInheritable,
          category: selectedCategory,
        );

    ({String uid, String key})? credentials;
    final uploadPassword = isUnifiedVault ? _uploadPassword.text : '';
    if (isUnifiedVault) {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || (batch.ownerUid != null && batch.ownerUid != user.uid)) return;
      if (uploadPassword.length < 12 || uploadPassword.length > 256 || uploadPassword.trim().isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Enter a strong Vault Encryption Password of at least 12 characters.')),
        );
        return;
      }
      batch.ownerUid = user.uid;
    } else if (batch.isEncrypted) {
      setState(() => _isUnlockingVault = true);
      try {
        credentials = await (widget.unlockRootKey?.call() ??
            unlockVaultForFileUpload(context));
      } finally {
        if (mounted) setState(() => _isUnlockingVault = false);
      }
      if (!mounted || credentials == null) return;
      if (batch.ownerUid != null && batch.ownerUid != credentials.uid) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('This upload belongs to another vault.')),
        );
        return;
      }
      batch.ownerUid = credentials.uid;
    }

    // Generate and confirm nominee key BEFORE any upload starts;
    // guard against duplicate submissions during async confirmation.
    if (batch.isEncrypted && batch.isInheritable) {
      batch.nomineeKey ??= _crypto.generateOfflineNomineeKey();
      if (!batch.nomineeKeyConfirmed) {
        setState(() {
          _isConfirmingNomineeKey = true;
        });
        bool confirmed = false;
        try {
          confirmed = await _confirmNomineeKeyBeforeUpload(batch.nomineeKey!);
        } finally {
          if (mounted) {
            setState(() {
              _isConfirmingNomineeKey = false;
            });
          } else {
            _isConfirmingNomineeKey = false;
          }
        }
        if (!mounted) return;
        if (!confirmed) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content:
                  Text('Upload cancelled. Save the nominee key to proceed.'),
              backgroundColor: Colors.orangeAccent,
            ),
          );
          return;
        }
        batch.nomineeKeyConfirmed = true;
      }
    }

    // Lock batch configuration in memory for this batch and any retries
    _activeBatch = batch;
    final List<_UploadBatchItem> itemsSnapshot =
        List<_UploadBatchItem>.from(_batchItems);

    setState(() {
      isUploading = true;
      _lastBatchSummary = null;
    });

    int succeededCount = 0;
    int failedCount = 0;
    int uncertainCount = 0;

    try {
      for (final item in itemsSnapshot) {
        if (item.status == 'Completed') {
          succeededCount++;
          continue;
        }
        if (item.status == 'Uncertain') {
          uncertainCount++;
          continue;
        }

        if (item.file.bytes == null) {
          failedCount++;
          if (mounted) {
            setState(() {
              item.status = 'Failed';
            });
          }
          continue;
        }

        try {
          await _vaultUploadService.processAndUploadFile(
            fileBytes: item.file.bytes!,
            originalFileName: item.file.name,
            isEncrypted: batch.isEncrypted,
            category: batch.category,
            ownerUid: batch.ownerUid ?? credentials?.uid,
            vaultPassword: uploadPassword,
            ownerRootDEKBase64: credentials?.key,
            isInheritable: batch.isInheritable,
            batchOfflineNomineeKey:
                batch.isInheritable ? batch.nomineeKey : null,
            onProgress: (status) {
              if (mounted) {
                setState(() {
                  item.status = status;
                });
              }
            },
          );
          if (mounted) {
            setState(() {
              item.status = 'Completed';
            });
          } else {
            item.status = 'Completed';
          }
          succeededCount++;
        } on UploadReconciliationException catch (e) {
          if (e.isCommitUncertain) {
            uncertainCount++;
            if (mounted) {
              setState(() {
                item.status = 'Uncertain';
              });
            } else {
              item.status = 'Uncertain';
            }
          } else {
            failedCount++;
            if (mounted) {
              setState(() {
                item.status = 'Failed';
              });
            } else {
              item.status = 'Failed';
            }
          }
        } catch (_) {
          failedCount++;
          if (mounted) {
            setState(() {
              item.status = 'Failed';
            });
          } else {
            item.status = 'Failed';
          }
        }
      }

      if (!mounted) return;
      if (failedCount == 0 && uncertainCount == 0) {
        _activeBatch = null;
        final successMsg = batch.isEncrypted
            ? 'All $succeededCount file(s) encrypted & uploaded successfully!'
            : 'All $succeededCount file(s) uploaded successfully!';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(successMsg),
              backgroundColor: Theme.of(context).colorScheme.secondary),
        );
        Navigator.pop(context);
      } else {
        final summary =
            'Batch finished — Succeeded: $succeededCount, Failed: $failedCount, Uncertain (check vault before retry): $uncertainCount';
        setState(() {
          _lastBatchSummary = summary;
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(summary),
            backgroundColor: Colors.redAccent,
            duration: const Duration(seconds: 6),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          isUploading = false;
        });
      } else {
        isUploading = false;
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final teal = Theme.of(context).colorScheme.secondary;
    final bool busy = isUploading || _isConfirmingNomineeKey || _isUnlockingVault;

    return PopScope(
      canPop: !busy,
      child: Scaffold(
        backgroundColor: const Color(0xFF0A0A0A),
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          elevation: 0,
          title: const Text('Upload File',
              style:
                  TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          leading: IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: busy ? null : () => Navigator.pop(context),
          ),
        ),
        body: AnimatedBackground(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24.0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Secure your documents',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 24,
                      fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Upload files to your digital vault. Enable optional client-side encryption to encrypt files before upload.',
                  style: TextStyle(color: Colors.white70, fontSize: 14),
                ),
                const SizedBox(height: 36),

                if (_showStorageWarning) ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                        horizontal: 16, vertical: 12),
                    decoration: BoxDecoration(
                      color: Colors.redAccent.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(12),
                      border:
                          Border.all(color: Colors.redAccent.withOpacity(0.3)),
                    ),
                    child: const Row(
                      children: [
                        Icon(Icons.warning_amber_rounded,
                            color: Colors.redAccent),
                        SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            "You are using 80% of your vault storage",
                            style: TextStyle(
                              color: Colors.redAccent,
                              fontWeight: FontWeight.bold,
                              fontSize: 14,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                ],

                if (_lastBatchSummary != null) ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                        horizontal: 16, vertical: 12),
                    decoration: BoxDecoration(
                      color: Colors.orangeAccent.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                          color: Colors.orangeAccent.withOpacity(0.4)),
                    ),
                    child: Text(
                      _lastBatchSummary!,
                      style: const TextStyle(
                        color: Colors.orangeAccent,
                        fontWeight: FontWeight.bold,
                        fontSize: 13,
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                ],

                GlassContainer(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // File Selection Area (disabled while busy)
                      GestureDetector(
                        onTap: busy ? null : pickFiles,
                        child: Opacity(
                          opacity: busy ? 0.5 : 1.0,
                          child: Container(
                            width: double.infinity,
                            padding: const EdgeInsets.symmetric(vertical: 40),
                            decoration: BoxDecoration(
                              color: Colors.white.withOpacity(0.05),
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(
                                  color: teal.withOpacity(0.5),
                                  width: 2,
                                  style: BorderStyle.solid),
                            ),
                            child: Column(
                              children: [
                                Icon(Icons.cloud_upload_outlined,
                                    size: 60, color: teal),
                                const SizedBox(height: 16),
                                Text(
                                  _batchItems.isEmpty
                                      ? 'Tap to select files (Bulk Upload)'
                                      : '${_batchItems.length} files selected',
                                  style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 16,
                                      fontWeight: FontWeight.w500),
                                  textAlign: TextAlign.center,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                      if (_batchItems.isNotEmpty) ...[
                        const SizedBox(height: 20),
                        const Text('Selected Files',
                            style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold)),
                        const SizedBox(height: 10),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.white.withOpacity(0.03),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Colors.white12),
                          ),
                          child: Column(
                            children: _batchItems.map((item) {
                              final status = item.status;
                              Color statusColor = Colors.white54;
                              if (status == "Completed") {
                                statusColor = Colors.greenAccent;
                              } else if (status == "Uploading...") {
                                statusColor = const Color(0xFFC9A84C);
                              } else if (status == "Encrypting...") {
                                statusColor = Colors.blueAccent;
                              } else if (status == "Failed") {
                                statusColor = Colors.redAccent;
                              } else if (status == "Uncertain") {
                                statusColor = Colors.orangeAccent;
                              }

                              return Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 6.0),
                                child: Row(
                                  key: ValueKey('batch_item_${item.index}'),
                                  children: [
                                    const Icon(Icons.insert_drive_file_outlined,
                                        color: Color(0xFFC9A84C), size: 18),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        item.file.name,
                                        style: const TextStyle(
                                            color: Colors.white, fontSize: 14),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      status,
                                      style: TextStyle(
                                          color: statusColor,
                                          fontSize: 12,
                                          fontWeight: FontWeight.bold),
                                    ),
                                  ],
                                ),
                              );
                            }).toList(),
                          ),
                        ),
                      ],

                      const SizedBox(height: 28),

                      // Category Selection (locked during active/retry batch)
                      const Text('Category',
                          style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.bold)),
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(0.05),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: DropdownButtonHideUnderline(
                          child: DropdownButton<String>(
                            value: selectedCategory,
                            dropdownColor: const Color(0xFF0A0A0A),
                            isExpanded: true,
                            style: const TextStyle(color: Colors.white),
                            items: categories.map((String category) {
                              return DropdownMenuItem<String>(
                                value: category,
                                child: Text(category),
                              );
                            }).toList(),
                            onChanged: _settingsLocked
                                ? null
                                : (String? newValue) {
                                    setState(() {
                                      selectedCategory = newValue!;
                                    });
                                  },
                          ),
                        ),
                      ),

                      const SizedBox(height: 28),

                      // Encryption Toggle (locked during active/retry batch)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        activeColor: teal,
                        title: const Text(isUnifiedVault ? 'Zero Knowledge Encrypted' : 'Client-Side File Encryption',
                            style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold)),
                        subtitle: const Text(
                            'Encrypts files on this device',
                            style: TextStyle(color: Colors.white54)),
                        value: isUnifiedVault || isEncrypted,
                        onChanged: (_settingsLocked || isUnifiedVault)
                            ? null
                            : (bool value) {
                                setState(() {
                                  isEncrypted = value;
                                  if (!value) isInheritable = false;
                                });
                              },
                      ),

                      if (isEncrypted)
                        SwitchListTile(
                          contentPadding: EdgeInsets.zero,
                          activeColor: teal,
                          title: const Text('Allow Nominee Auto-Inheritance',
                              style: TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.bold)),
                          subtitle: const Text(
                              'Wraps file key with a Nominee Access Key using AES-GCM envelope encryption',
                              style: TextStyle(color: Colors.white54)),
                          value: isInheritable,
                          onChanged: _settingsLocked
                              ? null
                              : (bool value) {
                                  setState(() {
                                    isInheritable = value;
                                  });
                                },
                        ),

                      const SizedBox(height: 40),

                      // Upload Button
                      if (isUnifiedVault) ...[
                        const Text('Vault Encryption Password',
                            style: TextStyle(color: Colors.white)),
                        const SizedBox(height: 8),
                        TextField(
                          controller: _uploadPassword,
                          enabled: !_settingsLocked,
                          obscureText: _obscurePassword,
                          maxLength: 256,
                          autocorrect: false,
                          enableSuggestions: false,
                          style: const TextStyle(color: Colors.white),
                          decoration: InputDecoration(
                            hintText: 'Enter your vault password',
                            hintStyle: const TextStyle(color: Colors.white54),
                            counterText: '',
                            filled: true,
                            fillColor: const Color(0x0DFFFFFF),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            suffixIcon: IconButton(
                              tooltip: _obscurePassword ? 'Show password' : 'Hide password',
                              icon: Icon(_obscurePassword ? Icons.visibility : Icons.visibility_off),
                              onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
                            ),
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],
                      GradientButton(
                        text: (isUnifiedVault || isEncrypted) ? 'Encrypt & Upload' : 'Upload File',
                        isLoading: busy,
                        onPressed: (_batchItems.isEmpty || busy)
                            ? null
                            : uploadFiles,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
