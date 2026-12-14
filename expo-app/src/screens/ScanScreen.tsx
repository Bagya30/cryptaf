import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import { readUploadBytes, removeOwnedUploadCacheFile } from '../services/uploadFileReader';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import { prepareAndUploadEncryptedFile } from '../services/vaultService';
import { CryptafCategories, CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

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
  const [capturedUri, setCapturedUri] = useState<string | null>(null);
  const [category, setCategory] = useState<(typeof CryptafCategories)[number]>('Documents');
  const [busy, setBusy] = useState(false);

  useEffect(() => () => {
    if (capturedUri) void removeOwnedUploadCacheFile(capturedUri);
  }, [capturedUri]);

  const handleCapture = async () => {
    if (!cameraRef.current || busy) return;
    setBusy(true);
    let originalUri: string | undefined;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      if (!photo?.uri) throw new Error('Failed to capture image.');
      originalUri = photo.uri;
      const processed = await ImageManipulator.manipulateAsync(
        photo.uri,
        [{ resize: { width: 1600 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
      );
      if (processed.uri === originalUri) originalUri = undefined;
      setCapturedUri(processed.uri);
    } catch (err: any) {
      Alert.alert('Capture Error', err?.message || 'Unable to capture image.');
    } finally {
      if (originalUri) await removeOwnedUploadCacheFile(originalUri);
      setBusy(false);
    }
  };

  const handleUploadCaptured = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (!capturedUri || busy) return;
    setBusy(true);
    let bytes: Uint8Array | undefined;
    try {
      bytes = await readUploadBytes(capturedUri);
      await prepareAndUploadEncryptedFile({
        uid,
        item: {
          localId: `scan_${Date.now()}`,
          fileName: `Scan_${Date.now()}.jpg`,
          fileType: 'image/jpeg',
          bytes,
        },
        category,
        ownerRootDEKBase64,
        isInheritable: false,
        storage: getActiveStorageAdapter(),
      });
      Alert.alert('Scan Encrypted', `Scanned document saved to ${category}.`);
      setCapturedUri(null);
      onScanUploaded();
    } catch (err: any) {
      Alert.alert('Upload Error', err?.message || 'Unable to encrypt and upload scan.');
    } finally {
      bytes?.fill(0);
      setBusy(false);
    }
  };

  if (!permission) {
    return (
      <AnimatedBackground>
      <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
        <Text style={styles.msg}>Checking camera permissions...</Text>
      </SafeAreaView>
      </AnimatedBackground>
    );
  }

  if (!permission.granted) {
    return (
      <AnimatedBackground>
      <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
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
      </AnimatedBackground>
    );
  }

  return (
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {capturedUri ? 'Review & Categorize' : 'Document Scanner'}
        </Text>
        <View style={{ width: 30 }} />
      </View>

      {capturedUri ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
          <Image
            source={{ uri: capturedUri }}
            style={{ width: '100%', height: 340, borderRadius: 16, marginBottom: 16, backgroundColor: '#000' }}
            resizeMode="contain"
          />
          <GlassContainer style={{ marginBottom: 16 }}>
            <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 14, marginBottom: 10 }}>
              Select Category
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {CryptafCategories.map((cat) => {
                const active = category === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setCategory(cat)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: active ? CryptafColors.gold : CryptafColors.borderSubtle,
                      backgroundColor: active ? CryptafColors.goldSoft : 'transparent',
                    }}
                  >
                    <Text style={{ color: active ? CryptafColors.gold : CryptafColors.textSecondary, fontFamily: CryptafFonts.semiBold, fontSize: 12 }}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </GlassContainer>
          <GradientButton
            text={ownerRootDEKBase64 ? 'Use Photo & Encrypt' : 'Unlock Root Key to Upload'}
            isLoading={busy}
            onPressed={handleUploadCaptured}
          />
          <TouchableOpacity
            onPress={() => setCapturedUri(null)}
            disabled={busy}
            style={{ marginTop: 14, alignItems: 'center', paddingVertical: 10 }}
          >
            <Text style={{ color: CryptafColors.textSecondary, fontFamily: CryptafFonts.semiBold, fontSize: 14 }}>
              Retake Photo
            </Text>
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <>
          <View style={styles.cameraWrap}>
            <CameraView ref={cameraRef} style={styles.camera} facing="back" />
          </View>
          <View style={styles.controls}>
            <GradientButton
              text="Capture Document"
              isLoading={busy}
              onPressed={handleCapture}
            />
          </View>
        </>
      )}
    </SafeAreaView>
    </AnimatedBackground>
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
