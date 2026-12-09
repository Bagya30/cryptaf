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
  const FileUploadScreen({super.key});

  @override
  FileUploadScreenState createState() => FileUploadScreenState();
}

class FileUploadScreenState extends State<FileUploadScreen> {
  final CryptoService _crypto = CryptoService();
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

  @override
  void initState() {
    super.initState();
    _calculateStorageUsed();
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
    FilePickerResult? result = await FilePicker.platform.pickFiles(
      withData: true,
      allowMultiple: true,
      type: FileType.custom,
      allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx', 'txt', 'mp4', 'mp3', 'xlsx', 'xls', 'ppt', 'pptx', 'zip'],
    );

    if (result != null) {
      setState(() {
        selectedFiles = result.files;
        uploadProgress = { for (var f in result.files) f.name : "Pending" };
      });
    }
  }

  Future<void> uploadFiles() async {
    if (selectedFiles.isEmpty) return;

    if (isEncrypted && _passwordController.text.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter your vault encryption password'), backgroundColor: Colors.redAccent),
      );
      return;
    }

    setState(() {
      isUploading = true;
    });

    try {
      String? batchOfflineNomineeKey;
      if (isEncrypted && isInheritable && selectedFiles.isNotEmpty) {
        batchOfflineNomineeKey = _crypto.generateOfflineNomineeKey();
      }

      final vaultUploadService = VaultUploadService();

      for (var file in selectedFiles) {
        if (file.bytes == null) continue;

        await vaultUploadService.processAndUploadFile(
          fileBytes: file.bytes!,
          originalFileName: file.name,
          isEncrypted: isEncrypted,
          category: selectedCategory,
          vaultPassword: _passwordController.text,
          isInheritable: isInheritable,
          batchOfflineNomineeKey: batchOfflineNomineeKey,
          onProgress: (status) {
            if (mounted) {
              setState(() {
                uploadProgress[file.name] = status;
              });
            }
          },
        );
      }

      if (mounted) {
        if (batchOfflineNomineeKey != null) {
          showDialog(
            context: context,
            barrierDismissible: false,
            builder: (ctx) => AlertDialog(
              backgroundColor: const Color(0xFF0A0A0A),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(20),
                  side: const BorderSide(color: Colors.white12)),
              title: const Text('Important: Nominee Key',
                  style: TextStyle(
                      color: Colors.white, fontWeight: FontWeight.bold)),
              content: Column(mainAxisSize: MainAxisSize.min, children: [
                const Text(
                    'Write this exact key down and give it to your nominee securely. Cryptaf cannot recover this key:',
                    style: TextStyle(color: Colors.white70)),
                const SizedBox(height: 20),
                Text(batchOfflineNomineeKey!,
                    style: const TextStyle(
                        color: Color(0xFFC9A84C),
                        fontSize: 24,
                        fontWeight: FontWeight.bold,
                        letterSpacing: 2)),
              ]),
              actions: [
                TextButton(
                  onPressed: () {
                    Navigator.pop(ctx);
                    Navigator.pop(context);
                  },
                  child: const Text('I have saved it',
                      style: TextStyle(color: Color(0xFFC9A84C))),
                )
              ],
            ),
          );
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content:
                    const Text('All files encrypted & uploaded successfully!'),
                backgroundColor: Theme.of(context).colorScheme.secondary),
          );
          Navigator.pop(context);
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Upload failed: $e'), backgroundColor: Colors.redAccent),
        );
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

    return Scaffold(
      backgroundColor: const Color(0xFF0A0A0A),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: const Text('Upload File', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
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
                style: TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              const Text(
                'Upload files to your digital vault. They will be encrypted before leaving your device using Zero Knowledge Architecture.',
                style: TextStyle(color: Colors.white70, fontSize: 14),
              ),
              const SizedBox(height: 36),

              if (_showStorageWarning) ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  decoration: BoxDecoration(
                    color: Colors.redAccent.withOpacity(0.1),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Colors.redAccent.withOpacity(0.3)),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.warning_amber_rounded, color: Colors.redAccent),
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

              GlassContainer(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // File Selection Area
                    GestureDetector(
                      onTap: pickFiles,
                      child: Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(vertical: 40),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(0.05),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: teal.withOpacity(0.5), width: 2, style: BorderStyle.solid),
                        ),
                        child: Column(
                          children: [
                            Icon(Icons.cloud_upload_outlined, size: 60, color: teal),
                            const SizedBox(height: 16),
                            Text(
                              selectedFiles.isEmpty ? 'Tap to select files (Bulk Upload)' : '${selectedFiles.length} files selected',
                              style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w500),
                              textAlign: TextAlign.center,
                            ),
                          ],
                        ),
                      ),
                    ),

                    if (selectedFiles.isNotEmpty) ...[
                      const SizedBox(height: 20),
                      const Text('Selected Files', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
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
                            final status = uploadProgress[file.name] ?? "Pending";
                            Color statusColor = Colors.white54;
                            if (status == "Completed") statusColor = Colors.greenAccent;
                            if (status == "Uploading...") statusColor = const Color(0xFFC9A84C);
                            if (status == "Encrypting...") statusColor = Colors.blueAccent;

                            return Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6.0),
                              child: Row(
                                children: [
                                  const Icon(Icons.insert_drive_file_outlined, color: Color(0xFFC9A84C), size: 18),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      file.name,
                                      style: const TextStyle(color: Colors.white, fontSize: 14),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Text(
                                    status,
                                    style: TextStyle(color: statusColor, fontSize: 12, fontWeight: FontWeight.bold),
                                  ),
                                ],
                              ),
                            );
                          }).toList(),
                        ),
                      ),
                    ],

                    const SizedBox(height: 28),

                    // Category Selection
                    const Text('Category', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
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
                          onChanged: (String? newValue) {
                            setState(() {
                              selectedCategory = newValue!;
                            });
                          },
                        ),
                      ),
                    ),

                    const SizedBox(height: 28),

                    // Encryption Toggle
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      activeColor: teal,
                      title: const Text('Zero Knowledge Encrypted', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                      subtitle: const Text('PBKDF2 + AES-256 client-side encryption applied', style: TextStyle(color: Colors.white54)),
                      value: isEncrypted,
                      onChanged: (bool value) {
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
                            'Shares this file with your nominee using Envelope Encryption',
                            style: TextStyle(color: Colors.white54)),
                        value: isInheritable,
                        onChanged: (bool value) {
                          setState(() {
                            isInheritable = value;
                          });
                        },
                      ),

                    if (isEncrypted) ...[
                      const SizedBox(height: 20),
                      const Text('Vault Encryption Password', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _passwordController,
                        obscureText: _obscurePassword,
                        style: const TextStyle(color: Colors.white),
                        decoration: InputDecoration(
                          hintText: 'Enter your vault password',
                          hintStyle: const TextStyle(color: Colors.white38),
                          filled: true,
                          fillColor: Colors.white.withOpacity(0.05),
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

                    const SizedBox(height: 40),

                    // Upload Button
                    GradientButton(
                      text: isEncrypted ? 'Encrypt & Upload' : 'Upload File',
                      isLoading: isUploading,
                      onPressed: selectedFiles.isEmpty ? null : uploadFiles,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
