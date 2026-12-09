import { Alert, Platform } from 'react-native';

/** A message the user must see. React Native Web's Alert does nothing, so the web uses window.alert. */
export function notify(title: string, message?: string): void {
  if (Platform.OS === 'web') { if (typeof window !== 'undefined') window.alert(message ? `${title}\n\n${message}` : title); return; }
  Alert.alert(title, message);
}

/** Asks before a destructive action; resolves true when confirmed. */
export function confirmAction(title: string, message: string, labels: { ok: string; cancel: string }): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(typeof window !== 'undefined' && window.confirm(message ? `${title}\n\n${message}` : title));
  return new Promise((resolve) => Alert.alert(title, message, [
    { text: labels.cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: labels.ok, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}
