import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/**
 * Registers the device's native push token with the salon (FCM on Android).
 * iOS returns an APNs token: delivering through FCM on iOS needs the Firebase
 * iOS SDK in a development build (documented in DEPLOYMENT.md).
 */
export async function registerForPush(): Promise<boolean> {
  if (!Device.isDevice || Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'default', importance: Notifications.AndroidImportance.HIGH });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return false;
  const token = await Notifications.getDevicePushTokenAsync();
  await api.me.registerDevice({ fcm_token: String(token.data), platform: Platform.OS === 'ios' ? 'ios' : 'android' });
  return true;
}
