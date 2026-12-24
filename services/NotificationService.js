import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import i18n from '../lib/i18n';

// Hata veren her yerde bunu kullanabilirsin:
import Constants from 'expo-constants';

const projectId = Constants.expoConfig?.extra?.eas?.projectId;

// This phone's token, as last saved on the account. Kept so signing out can
// take exactly this phone off the account (releasePushToken).
const PUSH_TOKEN_KEY = 'push_token_registered';

/**
 * Kullanıcıdan push bildirim izni alır ve Expo push token'ı Supabase'deki profiles tablosuna kaydeder.
 * @param {string} userId - Supabase profil tablosundaki kullanıcı id'si
 * @returns {Promise<string|null>} - Expo push token veya null
 */

export async function registerForPushNotificationsAsync(userId) {
  let token = null;

  if (!userId) return null;

  // Gerçek cihaz değilse push notification kurulumu yapma.
  // Bu bir hata değil.
  if (!Device.isDevice) {
    return null;
  }

  try {
    // Android: the channel reminders arrive on (the server sends without a
    // channelId, so they use 'default'). Created before asking permission,
    // as Android 13+ expects.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: i18n.t('notifications.channelName', 'Çalışma hatırlatmaları'),
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }

    // Mevcut izin durumunu kontrol et
    const { status: existingStatus } =
      await Notifications.getPermissionsAsync();

    let finalStatus = existingStatus;

    // Daha önce izin verilmemişse izin iste
    if (existingStatus !== 'granted') {
      const { status } =
        await Notifications.requestPermissionsAsync();

      finalStatus = status;
    }

    // Kullanıcı izin vermediyse sessizce çık.
    // Bu bir hata değildir.
    if (finalStatus !== 'granted') {
      return null;
    }

    // Expo Push Token al
    const options = projectId ? { projectId } : {};

    token = (
      await Notifications.getExpoPushTokenAsync(options)
    ).data;

    // Token sahipliğini backend'de yönet
    const { error } = await supabase.rpc(
      'claim_push_token',
      {
        p_token: token,
      }
    );

    if (error) {
      if (__DEV__) {
        console.warn(
          'Push token claim edilemedi:',
          error.message
        );
      }

      return null;
    }

    AsyncStorage.setItem(PUSH_TOKEN_KEY, token).catch(() => { });
    return token;
  } catch (e) {
    // Gerçek teknik hatalar burada yakalanır.
    if (__DEV__) {
      console.warn(
        'Push notification kurulumu başarısız:',
        e?.message || e
      );
    }

    return null;
  }
}

/**
 * Sign-out: takes this phone's token off the account, so a signed-out phone
 * stops getting that account's study reminders. Another device's token is
 * left alone (the server compares it: release_push_token). Must run before
 * signOut (it needs the session); never holds the sign-out up for long.
 */
export async function releasePushToken() {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
    if (!token) return;
    await Promise.race([
      supabase.rpc('release_push_token', { p_token: token }),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {
    // signing out matters more than this
  }
}
