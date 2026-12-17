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

const STREAK_FLAME = 26;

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
            // Round button like an avatar: the 3D flame in the streak's colour,
            // the day count in a small badge on its corner.
            <TouchableOpacity
              onPress={onStreakPress}
              disabled={!onStreakPress}
              activeOpacity={0.75}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={String(streak)}
              style={{ opacity: streak > 0 ? 1 : 0.75 }}
            >
              <View
                style={[
                  styles.streak,
                  {
                    backgroundColor: isHeroBackground
                      ? (streak > 0 ? '#FFFFFF' : 'rgba(255, 255, 255, 0.85)')
                      : colors.cardBackground,
                  },
                ]}
              >
                <AppImage
                  source={streakFlame(streak).image}
                  style={{ width: STREAK_FLAME, height: STREAK_FLAME * FLAME_RATIO }}
                  contentFit="contain"
                />
              </View>
              <View
                style={[
                  styles.streakBadge,
                  {
                    backgroundColor: streak > 0 ? '#D9480F' : '#8C8C8C',
                    borderColor: isHeroBackground ? '#FFFFFF' : colors.background,
                  },
                ]}
              >
                <Text style={styles.streakText} numberOfLines={1} maxFontSizeMultiplier={1}>{streak}</Text>
              </View>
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
  // 44pt circle: same size as the logo, easy to tap.
  streak: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#7A1E00',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  streakBadge: {
    position: 'absolute',
    right: -6,
    bottom: -4,
    minWidth: 22,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  streakText: {
    color: '#FFFFFF',
    fontSize: fontSizes.caption,
    fontFamily: fonts.bold,
    lineHeight: 14,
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