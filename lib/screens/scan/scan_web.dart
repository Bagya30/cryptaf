// ignore_for_file: avoid_web_libraries_in_flutter
import 'dart:html' as html;
import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../../services/vault_upload_service.dart';
import '../../widgets/solid_button.dart';
import '../../widgets/user_vault_unlock.dart';
import '../../utils/app_constants.dart';

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key});

  @override
  ScanScreenState createState() => ScanScreenState();
}

class ScanScreenState extends State<ScanScreen> {
  Uint8List? _capturedBytes;
  bool _isProcessing = false;
  String _selectedCategory = 'Documents';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openWebCamera();
    });
  }

  void _openWebCamera() {
    final html.FileUploadInputElement input = html.FileUploadInputElement()
      ..accept = 'image/*';
    input.setAttribute('capture', 'camera');
    input.click();

    input.onChange.listen((e) {
      if (input.files != null && input.files!.isNotEmpty) {
        final file = input.files!.first;
        final reader = html.FileReader();
        reader.readAsArrayBuffer(file);
        reader.onLoadEnd.listen((e) {
          if (mounted) {
            setState(() {
              _capturedBytes = reader.result as Uint8List;
            });
          }
        });
      }
    });
  }

  void _showCategorySelection() {
    showModalBottomSheet(
      context: context,
      backgroundColor: const Color(0xFF141414),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            return Padding(
              padding: const EdgeInsets.all(24.0),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Select Category',
                    style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 16),
                  DropdownButtonFormField<String>(
                    value: _selectedCategory,
                    dropdownColor: const Color(0xFF1E1E1E),
                    style: const TextStyle(color: Colors.white),
                    decoration: InputDecoration(
                      filled: true,
                      fillColor: Colors.white.withOpacity(0.05),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide(color: const Color(0xFFC9A84C).withOpacity(0.4)),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide(color: const Color(0xFFC9A84C).withOpacity(0.4)),
                      ),
                    ),
                    items: AppConstants.fileCategories
                        .map((cat) => DropdownMenuItem(value: cat, child: Text(cat)))
                        .toList(),
                    onChanged: (val) {
                      if (val != null) {
                        setModalState(() {
                          _selectedCategory = val;
                        });
                      }
                    },
                  ),
                  const SizedBox(height: 24),
                  SolidButton(
                    text: _isProcessing ? 'Saving...' : 'Save to Vault',
                    isLoading: _isProcessing,
                    onPressed: () async {
                      if (_isProcessing) return;
                      setModalState(() => _isProcessing = true);
                      setState(() => _isProcessing = true);
                      try {
                        final credentials = await unlockVaultForFileUpload(context);
                        if (!mounted || !ctx.mounted || credentials == null) return;
                        final fileName = 'Scan_${DateTime.now().millisecondsSinceEpoch}.jpg';
                        await VaultUploadService().processAndUploadFile(
                          fileBytes: _capturedBytes!,
                          originalFileName: fileName,
                          isEncrypted: true,
                          category: _selectedCategory,
                          ownerUid: credentials.uid,
                          ownerRootDEKBase64: credentials.key,
                          fileTypeOverride: 'image/jpeg',
                        );
                        if (!mounted || !ctx.mounted) return;
                        Navigator.pop(ctx);
                        ScaffoldMessenger.of(this.context).showSnackBar(
                          const SnackBar(content: Text('Document scanned and saved to vault!')),
                        );
                        Navigator.pop(this.context);
                      } catch (e) {
                        if (!mounted) return;
                        ScaffoldMessenger.of(this.context).showSnackBar(
                          SnackBar(content: Text('Upload failed: $e')),
                        );
                      } finally {
                        if (mounted) setState(() => _isProcessing = false);
                        if (ctx.mounted) setModalState(() {});
                      }
                    },
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0A0A),
      appBar: AppBar(
        backgroundColor: const Color(0xFF0A0A0A),
        elevation: 0,
        title: const Text('Scan Document (Web)', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        iconTheme: const IconThemeData(color: Colors.white),
      ),
      body: Column(
        children: [
          Container(
            width: double.infinity,
            margin: const EdgeInsets.all(16),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFC9A84C).withOpacity(0.15),
              border: Border.all(color: const Color(0xFFC9A84C)),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Row(
              children: [
                Icon(Icons.info_outline, color: Color(0xFFC9A84C)),
                SizedBox(width: 12),
                Expanded(
                  child: Text(
                    'ðŸ“± Document scanning via camera is available on Android app only. You can still upload files using the Upload button.',
                    style: TextStyle(color: Color(0xFFC9A84C), fontWeight: FontWeight.bold, height: 1.4),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: _capturedBytes != null
          ? Column(
              children: [
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.all(16.0),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: Image.memory(_capturedBytes!, fit: BoxFit.contain),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(24.0),
                  child: Row(
                    children: [
                      Expanded(
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: Colors.white.withOpacity(0.1),
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 16),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          onPressed: () {
                            setState(() {
                              _capturedBytes = null;
                            });
                            _openWebCamera();
                          },
                          child: const Text('Retake'),
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: SolidButton(
                          text: 'Use Photo',
                          onPressed: _showCategorySelection,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            )
          : Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(Icons.camera_alt_outlined, size: 64, color: Color(0xFFC9A84C)),
                  const SizedBox(height: 16),
                  const Text('Waiting for document capture...', style: TextStyle(color: Colors.white70)),
                  const SizedBox(height: 24),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 48.0),
                    child: SolidButton(
                      text: 'Open Device Camera',
                      onPressed: _openWebCamera,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
