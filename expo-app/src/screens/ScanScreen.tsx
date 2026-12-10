import React, { useRef, useState } from 'react';
import {
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import { File as ExpoFile } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { GradientButton } from '../components/GradientButton';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import { prepareAndUploadEncryptedFile } from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onScanUploaded: () => void;
  onBack: () => void;
}

export const ScanScreen: React.FC<Props> = ({
  uid,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onScanUploaded,
  onBack,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);

  const handleCaptureAndEncrypt = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (!cameraRef.current || busy) return;
    setBusy(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      if (!photo?.uri) {
        throw new Error('Failed to capture image.');
      }
      const processed = await ImageManipulator.manipulateAsync(
        photo.uri,
        [{ resize: { width: 1600 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
      );
      const fileHandle = new ExpoFile(processed.uri);
      const bytes = new Uint8Array(await fileHandle.bytes());

      await prepareAndUploadEncryptedFile({
        uid,
        item: {
          localId: `scan_${Date.now()}`,
          fileName: `Scan_${Date.now()}.jpg`,
          fileType: 'image/jpeg',
          bytes,
        },
        category: 'Documents',
        ownerRootDEKBase64,
        isInheritable: false,
        storage: getActiveStorageAdapter(),
      });
      Alert.alert('Scan Encrypted', 'Scanned document encrypted and saved.');
      onScanUploaded();
    } catch (err: any) {
      Alert.alert('Scan Error', err?.message || 'Unable to scan document.');
    } finally {
      setBusy(false);
    }
  };

  if (!permission) {
    return (
      <SafeAreaView style={styles.container}>
        <Text style={styles.msg}>Checking camera permissions...</Text>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
            <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Document Scanner</Text>
          <View style={{ width: 30 }} />
        </View>
        <View style={styles.permBox}>
          <Ionicons name="camera-outline" size={48} color={CryptafColors.gold} />
          <Text style={styles.msg}>
            Camera permission is required to scan documents into your encrypted vault.
          </Text>
          <GradientButton
            text="Grant Camera Permission"
            onPressed={requestPermission}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Document Scanner</Text>
        <View style={{ width: 30 }} />
      </View>

      <View style={styles.cameraWrap}>
        <CameraView ref={cameraRef} style={styles.camera} facing="back" />
      </View>

      <View style={styles.controls}>
        <GradientButton
          text={ownerRootDEKBase64 ? 'Capture & Encrypt' : 'Unlock Root Key to Scan'}
          isLoading={busy}
          onPressed={handleCaptureAndEncrypt}
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  permBox: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  msg: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 14,
    textAlign: 'center',
  },
  cameraWrap: {
    flex: 1,
    margin: 16,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
  },
  camera: { flex: 1 },
  controls: { padding: 16 },
});
