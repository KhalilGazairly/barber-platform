import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { UploadFile } from '@barber/api-client';

export type PickResult = { file: UploadFile; previewUri: string } | 'denied' | null;

/**
 * Lets the user pick (or shoot) a square picture. The server resizes, re-encodes
 * and strips metadata, so the client only crops and keeps reasonable quality.
 */
export async function pickSquareImage(source: 'library' | 'camera'): Promise<PickResult> {
  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return 'denied';
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets[0]) return null;
  const a = res.assets[0];
  if (Platform.OS === 'web') {
    const blob = a.file ?? (await (await fetch(a.uri)).blob());
    return { file: blob, previewUri: a.uri };
  }
  const type = a.mimeType ?? 'image/jpeg';
  return { file: { uri: a.uri, name: a.fileName ?? `photo.${type.split('/')[1] ?? 'jpg'}`, type }, previewUri: a.uri };
}
