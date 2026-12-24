import { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Switch, Alert, Linking } from 'react-native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { useProfile } from '../../contexts/ProfileContext';
import { updateNotificationPreference, clearPushToken, syncProfileLanguage } from '../../services/ProfileService';
import { registerForPushNotificationsAsync } from '../../services/NotificationService';
import { getHapticPreference, setHapticPreference, triggerHaptic } from '../../lib/hapticManager';
import LanguageSelector from '../../components/modals/LanguageSelector';
import { ProfileMenuCard } from './ProfileScreen';
import { fontSizes, fonts } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { appLanguageName } from '../../lib/i18n';

/**
 * Profile › Settings (the gear on Profile): Account, then language, haptics,
 * notifications, then Info & support.
 * (The dark mode switch is hidden while the app is dark-only; see theme.js.)
 */
export default function SettingsScreen({ navigation }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const authUserId = session?.user?.id;
  const { profile: contextProfile, refetch: refetchProfile } = useProfile();

  // Haptics
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  useEffect(() => { getHapticPreference().then(setHapticsEnabled); }, []);
  const handleToggleHaptics = async (value) => {
    setHapticsEnabled(value);
    await setHapticPreference(value);
    if (value) triggerHaptic('success');
  };

  // Notifications: on only if the profile wants them and the OS allows them.
  const [notificationsEnabled, setNotificationsEnabled] = useState(!!contextProfile?.notifications_enabled);
  useEffect(() => {
    let active = true;
    Notifications.getPermissionsAsync().then(({ status }) => {
      if (active) setNotificationsEnabled(status === 'granted' && !!contextProfile?.notifications_enabled);
    }).catch(() => { });
    return () => { active = false; };
  }, [contextProfile?.notifications_enabled]);
  const handleToggleNotifications = async (value) => {
    try {
      if (value) {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status === 'granted') {
          setNotificationsEnabled(true);
          await updateNotificationPreference(authUserId, true);
          if (authUserId) await registerForPushNotificationsAsync(authUserId);
        } else {
          setNotificationsEnabled(false);
          await updateNotificationPreference(authUserId, false);
          Alert.alert(
            t('profile.notifications'),
            t('notifications.openSettingsHint', 'Bildirimleri açmak için Ayarlar\'a gidin.'),
            [
              { text: t('common.cancel', 'İptal'), style: 'cancel' },
              { text: t('notifications.openSettings', 'Ayarlar'), onPress: () => Linking.openSettings() },
            ]
          );
        }
      } else {
        setNotificationsEnabled(false);
        await updateNotificationPreference(authUserId, false);
        if (authUserId) await clearPushToken(authUserId);
      }
    } catch (e) {
      if (__DEV__) console.warn('Notification toggle failed:', e?.message);
    } finally {
      // Keep the shared profile in sync so this screen and Home read the new value.
      refetchProfile();
    }
  };


  // Language
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const handleLanguageChange = useCallback(async (lng) => {
    await i18n.changeLanguage(lng);
    setLanguageModalVisible(false);
    // reminders follow the app language
    syncProfileLanguage(authUserId, lng);
  }, [i18n, authUserId]);
  const languageName = appLanguageName(i18n.language);

  const switchProps = (value) => ({
    trackColor: { false: '#ccc', true: '#5AA3F0' },
    thumbColor: value ? colors.secondary : '#f4f3f4',
    ios_backgroundColor: '#ccc',
  });

  const items = [
    {
      key: 'language',
      icon: ICONS.language,
      label: t('profile.language'),
      onPress: () => {
        triggerHaptic('selection');
        setLanguageModalVisible(true);
      },
      right: (
        <View style={styles.languageRow}>
          {languageName ? (
            <Text style={{ color: colors.subtext, fontSize: fontSizes.footnote, fontFamily: fonts.semibold }}>{i18n.language.toUpperCase()}</Text>
          ) : null}
          <Text style={{ color: colors.text, fontSize: fontSizes.body }}>{languageName}</Text>
        </View>
      ),
      chevron: true,
    },
    {
      key: 'haptics',
      icon: ICONS.haptics,
      label: t('profile.haptics', 'Titreşim'),
      right: <Switch value={hapticsEnabled} onValueChange={handleToggleHaptics} {...switchProps(hapticsEnabled)} />,
    },
    {
      key: 'notifications',
      icon: ICONS.notifications,
      label: t('profile.notifications'),
      right: (
        <Switch
          value={notificationsEnabled}
          onValueChange={(value) => {
            triggerHaptic('light');
            handleToggleNotifications(value);
          }}
          {...switchProps(notificationsEnabled)}
        />
      ),
    },
  ];

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic" showsVerticalScrollIndicator={false}>
        <ProfileMenuCard
          colors={colors}
          items={[
            { key: 'account', icon: ICONS.user, label: t('profile.account', 'Hesap'), chevron: true, onPress: () => navigation.navigate('ProfileAccount') },
          ]}
        />
        <View style={styles.gap} />
        <ProfileMenuCard items={items} colors={colors} />
        <View style={styles.gap} />
        <ProfileMenuCard
          colors={colors}
          items={[
            { key: 'info', icon: ICONS.info, label: t('profile.info', 'Bilgi ve destek'), chevron: true, onPress: () => navigation.navigate('ProfileInfo') },
          ]}
        />
      </ScrollView>
      <LanguageSelector
        isVisible={languageModalVisible}
        onClose={() => setLanguageModalVisible(false)}
        onLanguageChange={handleLanguageChange}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 40,
  },
  gap: {
    height: 20,
  },
  languageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
