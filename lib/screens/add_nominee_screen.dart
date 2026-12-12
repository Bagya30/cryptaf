import 'package:flutter/material.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

class AddNomineeScreen extends StatefulWidget {
  final String? docId;
  final Map<String, dynamic>? existingData;

  const AddNomineeScreen({super.key, this.docId, this.existingData});

  @override
  State<AddNomineeScreen> createState() => _AddNomineeScreenState();
}


class _AddNomineeScreenState extends State<AddNomineeScreen> {
  static const _gold = Color(0xFFC9A84C);
  static const _bg = Color(0xFF0A0A0A);

  final FirestoreService _firestore = FirestoreService();

  final _formKey = GlobalKey<FormState>();

  final _nameCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _addressCtrl = TextEditingController();

  String _relationship = 'Spouse';
  String _trustLevel = 'Primary Nominee';



  bool _isSaving = false;


  final List<String> _relationships = [
    'Spouse', 'Parent', 'Child', 'Sibling', 'Friend', 'Lawyer', 'Other'
  ];
  final List<String> _trustLevels = [
    'Primary Nominee', 'Secondary Nominee', 'Emergency Contact'
  ];

  bool get _isEditMode => widget.docId != null;

  @override
  void initState() {
    super.initState();
    if (widget.existingData != null) {
      final d = widget.existingData!;
      _nameCtrl.text = d['name'] ?? '';
      _emailCtrl.text = d['email'] ?? '';
      _phoneCtrl.text = d['phone'] ?? '';
      _addressCtrl.text = d['address'] ?? '';
      _relationship = d['relationship'] ?? 'Spouse';
      _trustLevel = d['trustLevel'] ?? 'Primary Nominee';
    }
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    _addressCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveNominee() async {
    if (_isSaving || !_formKey.currentState!.validate()) return;
    setState(() => _isSaving = true);
    final data = {
      'name': _nameCtrl.text.trim(),
      if (!_isEditMode) 'email': _emailCtrl.text.trim().toLowerCase(),
      'phone': _phoneCtrl.text.trim(),
      'relationship': _relationship,
      'trustLevel': _trustLevel,
      'address': _addressCtrl.text.trim(),
    };

    try {
      if (_isEditMode) {
        await _firestore.updateNominee(widget.docId!, data);
      } else {
        await _firestore.addNominee(data);
      }
      if (mounted) {
        _showSnackbar(
            _isEditMode ? 'Nominee updated.' :
              'Nominee saved. Ask them to sign in with this verified email.',
            Icons.check_circle);
        Navigator.pop(context);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _isSaving = false);
      _showError('Save failed: $e');
    }
  }

  // â”€â”€ Build UI â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
        title: Text(
          _isEditMode ? 'Edit Nominee' : 'Add Nominee',
          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
        ),
      ),
      body: AnimatedBackground(
        child: SafeArea(
          child: Column(
            children: [
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(20),
                  child: _buildDetailsForm(),
                ),
              ),
              _buildBottomAction(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildDetailsForm() {
    return GlassContainer(
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _sectionHeader('PERSONAL INFORMATION'),
            const SizedBox(height: 16),
            _field(_nameCtrl, 'Full Name', Icons.person_outline),
            const SizedBox(height: 16),
            _field(_emailCtrl, 'Email Address', Icons.email_outlined,
                keyboardType: TextInputType.emailAddress,
                readOnly: _isEditMode,
                validator: (input) => RegExp(r'^[^\s@/]+@[^\s@/]+\.[^\s@/]+$')
                    .hasMatch(input?.trim() ?? '') ? null : 'Enter a valid email address'),
            const SizedBox(height: 16),
            _field(_phoneCtrl, 'Mobile (10 digits)', Icons.phone_outlined,
                keyboardType: TextInputType.phone,
                validator: (v) {
                  if (v == null || v.isEmpty) return 'Required';
                  final digits = v.replaceAll(RegExp(r'\D'), '');
                  if (digits.length < 10) return 'Enter a valid 10-digit mobile number';
                  return null;
                },
            ),
            const SizedBox(height: 24),
            _sectionHeader('ROLE & RELATIONSHIP'),
            const SizedBox(height: 16),
            _dropdown('Relationship', _relationship, _relationships, (v) => setState(() => _relationship = v!)),
            const SizedBox(height: 16),
            _dropdown('Trust Level', _trustLevel, _trustLevels, (v) => setState(() => _trustLevel = v!)),
            const SizedBox(height: 24),
            _sectionHeader('ADDITIONAL DETAILS'),
            const SizedBox(height: 16),
            _field(_addressCtrl, 'Physical Address (Optional)', Icons.location_on_outlined, maxLines: 3, validator: (v) => null),
          ],
        ),
      ),
    );
  }

  Widget _buildBottomAction() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: _bg,
        border: Border(top: BorderSide(color: Colors.white.withOpacity(0.05))),
      ),
      child: GradientButton(
        text: _isEditMode ? 'Save Changes' : 'Add Nominee',
        isLoading: _isSaving,
        onPressed: _saveNominee,
      ),
    );
  }

  Widget _field(TextEditingController ctrl, String hint, IconData icon,
      {TextInputType? keyboardType, int maxLines = 1, bool readOnly = false, String? Function(String?)? validator}) {
    return TextFormField(
      controller: ctrl,
      keyboardType: keyboardType,
      readOnly: readOnly,
      maxLines: maxLines,
      style: const TextStyle(color: Colors.white),
      validator: validator ?? (v) => (v == null || v.isEmpty) ? 'Required' : null,
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: const TextStyle(color: Colors.white30),
        prefixIcon: Icon(icon, color: _gold, size: 20),
        filled: true,
        fillColor: Colors.white.withOpacity(0.05),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _gold, width: 1.5)),
      ),
    );
  }

  Widget _dropdown(String label, String value, List<String> items, void Function(String?) onChanged) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(color: Colors.white.withOpacity(0.05), borderRadius: BorderRadius.circular(12)),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          dropdownColor: const Color(0xFF0A0A0A),
          style: const TextStyle(color: Colors.white),
          items: items.map((e) => DropdownMenuItem(value: e, child: Text(e))).toList(),
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _sectionHeader(String text) {
    return Text(text, style: const TextStyle(color: _gold, fontSize: 12, fontWeight: FontWeight.bold, letterSpacing: 1.5));
  }

  void _showSnackbar(String msg, IconData icon) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Row(children: [Icon(icon, color: _bg, size: 20), const SizedBox(width: 12), Text(msg, style: const TextStyle(color: _bg))]),
        backgroundColor: _gold,
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }

  void _showError(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: Colors.redAccent, behavior: SnackBarBehavior.floating),
    );
  }
}
