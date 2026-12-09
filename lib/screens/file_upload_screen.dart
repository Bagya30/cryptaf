import 'package:flutter/material.dart';
import 'package:file_picker/file_picker.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/vault_upload_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/utils/app_constants.dart';

class FileUploadScreen extends StatefulWidget {
  final VaultUploadService? uploadService;
  final CryptoService? cryptoService;
  final List<PlatformFile>? initialFiles;
  final bool skipStorageCheck;

  const FileUploadScreen({
    super.key,
    this.uploadService,
    this.cryptoService,
    this.initialFiles,
    this.skipStorageCheck = false,
  });

  @override
  FileUploadScreenState createState() => FileUploadScreenState();
}

class FileUploadScreenState extends State<FileUploadScreen> {
  late final CryptoService _crypto;
  late final VaultUploadService _vaultUploadService;
  final TextEditingController _passwordController = TextEditingController();

  List<PlatformFile> selectedFiles = [];
  Map<String, String> uploadProgress = {};

  bool isEncrypted = true;
  bool isInheritable = false;
  bool isUploading = false;
  bool _obscurePassword = true;
  String selectedCategory = 'Documents';
  final List<String> categories = AppConstants.fileCategories;

  bool _showStorageWarning = false;

  // Preserved batch nominee key & confirmation state across retries of the same batch
  String? _batchOfflineNomineeKey;
  bool _batchNomineeKeyConfirmed = false;
  String? _lastBatchSummary;

  @override
  void initState() {
    super.initState();
    _crypto = widget.cryptoService ?? CryptoService();
    _vaultUploadService = widget.uploadService ?? VaultUploadService();
    if (widget.initialFiles != null && widget.initialFiles!.isNotEmpty) {
      selectedFiles = List<PlatformFile>.from(widget.initialFiles!);
      uploadProgress = {for (var f in selectedFiles) f.name: "Pending"};
    }
    if (!widget.skipStorageCheck) {
      _calculateStorageUsed();
    }
  }

  @override
  void dispose() {
    _passwordController.dispose();
    super.dispose();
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
    if (isUploading) return;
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

    if (result != null) {
      setState(() {
        selectedFiles = result.files;
        uploadProgress = {for (var f in result.files) f.name: "Pending"};
        // New batch selection resets any previous batch key/confirmation
        _batchOfflineNomineeKey = null;
        _batchNomineeKeyConfirmed = false;
        _lastBatchSummary = null;
      });
    }
  }

  Future<bool> _confirmNomineeKeyBeforeUpload(String nomineeKey) async {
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
    if (isUploading || selectedFiles.isEmpty) return;

    // Snapshot batch settings at start so UI edits cannot mutate an active batch
    final List<PlatformFile> batchFiles = List<PlatformFile>.from(selectedFiles);
    final bool batchEncrypted = isEncrypted;
    final bool batchInheritable = isEncrypted && isInheritable;
    final String batchCategory = selectedCategory;
    final String batchPassword = _passwordController.text;

    if (batchEncrypted && batchPassword.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text('Please enter your vault encryption password'),
            backgroundColor: Colors.redAccent),
      );
      return;
    }

    // Generate and confirm nominee key BEFORE any upload starts;
    // reuse the same confirmed key when retrying a partially failed batch.
    if (batchEncrypted && batchInheritable) {
      _batchOfflineNomineeKey ??= _crypto.generateOfflineNomineeKey();
      if (!_batchNomineeKeyConfirmed) {
        final confirmed =
            await _confirmNomineeKeyBeforeUpload(_batchOfflineNomineeKey!);
        if (!confirmed) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                content: Text('Upload cancelled. Save the nominee key to proceed.'),
                backgroundColor: Colors.orangeAccent,
              ),
            );
          }
          return;
        }
        _batchNomineeKeyConfirmed = true;
      }
    }

    setState(() {
      isUploading = true;
      _lastBatchSummary = null;
    });

    int succeededCount = 0;
    int failedCount = 0;
    int uncertainCount = 0;

    try {
      for (final file in batchFiles) {
        final currentStatus = uploadProgress[file.name];
        // Skip files already completed or uncertainly committed on retries
        if (currentStatus == 'Completed' || currentStatus == 'Uncertain') {
          if (currentStatus == 'Completed') {
            succeededCount++;
          } else {
            uncertainCount++;
          }
          continue;
        }

        if (file.bytes == null) {
          failedCount++;
          if (mounted) {
            setState(() {
              uploadProgress[file.name] = 'Failed';
            });
          }
          continue;
        }

        try {
          await _vaultUploadService.processAndUploadFile(
            fileBytes: file.bytes!,
            originalFileName: file.name,
            isEncrypted: batchEncrypted,
            category: batchCategory,
            vaultPassword: batchPassword,
            isInheritable: batchInheritable,
            batchOfflineNomineeKey:
                batchInheritable ? _batchOfflineNomineeKey : null,
            onProgress: (status) {
              if (mounted) {
                setState(() {
                  uploadProgress[file.name] = status;
                });
              }
            },
          );
          succeededCount++;
        } on UploadReconciliationException catch (e) {
          if (e.isCommitUncertain) {
            uncertainCount++;
            if (mounted) {
              setState(() {
                uploadProgress[file.name] = 'Uncertain';
              });
            }
          } else {
            failedCount++;
            if (mounted) {
              setState(() {
                uploadProgress[file.name] = 'Failed';
              });
            }
          }
        } catch (_) {
          failedCount++;
          if (mounted) {
            setState(() {
              uploadProgress[file.name] = 'Failed';
            });
          }
        }
      }

      if (mounted) {
        if (failedCount == 0 && uncertainCount == 0) {
          final successMsg = batchEncrypted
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
      }
    } finally {
      if (mounted) {
        setState(() {
          isUploading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final teal = Theme.of(context).colorScheme.secondary;

    return PopScope(
      canPop: !isUploading,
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
            onPressed: isUploading ? null : () => Navigator.pop(context),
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
                      // File Selection Area (disabled during active upload)
                      GestureDetector(
                        onTap: isUploading ? null : pickFiles,
                        child: Opacity(
                          opacity: isUploading ? 0.5 : 1.0,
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
                                  selectedFiles.isEmpty
                                      ? 'Tap to select files (Bulk Upload)'
                                      : '${selectedFiles.length} files selected',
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

                      if (selectedFiles.isNotEmpty) ...[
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
                            children: selectedFiles.map((file) {
                              final status =
                                  uploadProgress[file.name] ?? "Pending";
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
                                  children: [
                                    const Icon(Icons.insert_drive_file_outlined,
                                        color: Color(0xFFC9A84C), size: 18),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        file.name,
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

                      // Category Selection (disabled during active upload)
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
                            onChanged: isUploading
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

                      // Encryption Toggle (disabled during active upload)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        activeColor: teal,
                        title: const Text('Client-Side File Encryption',
                            style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold)),
                        subtitle: const Text(
                            'Optional AES encryption with your vault password before upload',
                            style: TextStyle(color: Colors.white54)),
                        value: isEncrypted,
                        onChanged: isUploading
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
                          onChanged: isUploading
                              ? null
                              : (bool value) {
                                  setState(() {
                                    isInheritable = value;
                                  });
                                },
                        ),

                      if (isEncrypted) ...[
                        const SizedBox(height: 20),
                        const Text('Vault Encryption Password',
                            style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold)),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _passwordController,
                          enabled: !isUploading,
                          obscureText: _obscurePassword,
                          style: const TextStyle(color: Colors.white),
                          decoration: InputDecoration(
                            hintText: 'Enter your vault password',
                            hintStyle: const TextStyle(color: Colors.white38),
                            filled: true,
                            fillColor: Colors.white.withOpacity(0.05),
                            prefixIcon: const Icon(Icons.lock_outline,
                                color: Color(0xFFC9A84C)),
                            suffixIcon: IconButton(
                              icon: Icon(
                                _obscurePassword
                                    ? Icons.visibility_off_outlined
                                    : Icons.visibility_outlined,
                                color: const Color(0xFFC9A84C),
                                size: 20,
                              ),
                              onPressed: isUploading
                                  ? null
                                  : () => setState(() =>
                                      _obscurePassword = !_obscurePassword),
                            ),
                            border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide.none,
                            ),
                          ),
                        ),
                      ],

                      const SizedBox(height: 40),

                      // Upload Button
                      GradientButton(
                        text: isEncrypted ? 'Encrypt & Upload' : 'Upload File',
                        isLoading: isUploading,
                        onPressed: (selectedFiles.isEmpty || isUploading)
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
