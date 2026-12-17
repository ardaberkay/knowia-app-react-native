import { View, StyleSheet, Image, TouchableOpacity, Pressable } from 'react-native';
import { Image as AppImage } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { typography, fontSizes, fonts } from '../../theme/typography';
import ProfileAvatarButton from './ProfileAvatarButton';
import { streakFlame, FLAME_RATIO } from '../../services/StreakService';
import { toggleNavTiming } from '../tools/NavTiming';
import { triggerHaptic } from '../../lib/hapticManager';

const STREAK_FLAME = 20;
// The cream of the logo card, and a deep orange for the count on it.
const STREAK_CREAM = '#FFF1DF';
const STREAK_NUMBER = '#C2410C';

export default function StandardCustomAppBar({
  title,
  showLogo = false,
  isHeroBackground = false,
  // Optional streak button (Home). null = not shown; 0 = shown dimmed.
  streak = null,
  onStreakPress,
  // Home hides it: Profile has its own tab.
  showAvatar = true,
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const textColor = isHeroBackground ? '#FFFFFF' : colors.text;

  return (
    <View
      style={[
        styles.header,
        {
          backgroundColor: isHeroBackground ? 'transparent' : colors.appbar,
          borderBottomColor: isHeroBackground ? 'transparent' : colors.border,
          paddingTop: insets.top,
        },
      ]}
    >
      <View style={styles.headerContent}>
        {showLogo ? (
          // Temporary: holding the logo switches the transition timing readout.
          <Pressable style={styles.logoContainer} delayLongPress={1200} onLongPress={() => { toggleNavTiming(); triggerHaptic('medium'); }}>
            <Image
              source={require('../../assets/images/home_logo.png')}
              style={styles.logoImage}
              resizeMode="contain"
            />
            <Text
              style={[
                typography.styles.body,
                { color: textColor, fontSize: fontSizes.title2, letterSpacing: -1 },
              ]}
            >
              Knowia
            </Text>
          </Pressable>
        ) : (
          <Text style={[typography.styles.bodyLarge, styles.titleText, { color: textColor, fontSize: fontSizes.title2 }]}>
            {title}
          </Text>
        )}

        <View style={styles.headerRight}>
          {streak != null ? (
            // Pill: the 3D flame in the streak's colour with the day count
            // beside it, on the logo's cream on the hero.
            <TouchableOpacity
              onPress={onStreakPress}
              disabled={!onStreakPress}
              activeOpacity={0.75}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={String(streak)}
              style={[
                styles.streak,
                { backgroundColor: isHeroBackground ? STREAK_CREAM : colors.cardBackground },
              ]}
            >
              <AppImage
                source={streakFlame(streak).image}
                style={{ width: STREAK_FLAME, height: STREAK_FLAME * FLAME_RATIO }}
                contentFit="contain"
              />
              <Text
                style={[
                  styles.streakText,
                  {
                    color: streak > 0
                      ? (isHeroBackground ? STREAK_NUMBER : colors.text)
                      : '#8C8C8C',
                  },
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1}
              >
                {streak}
              </Text>
            </TouchableOpacity>
          ) : null}
          {showAvatar ? <ProfileAvatarButton /> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  // 44pt high like the logo; grows with the number (0 .. 365+).
  streak: {
    height: 44,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 12,
    paddingRight: 16,
    shadowColor: '#7A1E00',
    shadowOpacity: 0.14,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  streakText: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  header: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
    width: '100%',
    minHeight: 44,
  },
  logoImage: {
    width: 44,
    height: 44,
  },
  logoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: {
    textAlign: 'center',
    fontFamily: fonts.semibold,
  },
});