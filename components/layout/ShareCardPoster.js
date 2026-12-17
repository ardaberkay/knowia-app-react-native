import { useCallback, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  Image as RNImage,
  TouchableOpacity,
  Modal,
  ScrollView,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import ViewShot, { releaseCapture } from 'react-native-view-shot';
import { useTranslation } from 'react-i18next';
import { Image } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { useTheme } from '../../theme/theme';
import { getCategoryColors, CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR } from '../../theme/colors';
import { getCategoryIcon, getCategoryDecorIcon, ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts, lineHeights } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import StreakWeek from '../streak/StreakWeek';
import { StreakMedalRow } from '../streak/StreakMedals';
import {
  STREAK_BADGES,
  FLAME_RATIO,
  MEDAL_RATIO,
  badgeIndexFor,
  streakFlame,
} from '../../services/StreakService';

const KNOWIA_ICON = require('../../assets/images/app_icon.png');

const MAX_POSTER_WIDTH = 360;
const LONG_QUESTION = 60;
const LONG_DECK_TITLE = 36;
const SHARE_BUTTON_GRADIENT = ['#F98A21', '#FF6B35'];
const VIEWSHOT_OPTIONS = { format: 'png', quality: 1, result: 'tmpfile' };

function withHexAlpha(hex, alphaHex) {
  if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) {
    return `${hex}${alphaHex}`;
  }
  return 'rgba(255, 255, 255, 0.14)';
}

function PosterFooter({ colors }) {
  return (
    <View style={[styles.footer, { borderTopColor: colors.cardBorder }]}>
      <View style={styles.brandRow}>
        <RNImage source={KNOWIA_ICON} style={styles.brandMark} resizeMode="cover" />
        <Text style={[styles.brandName, { color: colors.text }]}>Knowia</Text>
      </View>
      <Text style={[styles.brandUrl, { color: colors.muted }]}>knowia.online</Text>
    </View>
  );
}

function CardPosterBody({ card, deck, colors, t, language }) {
  const sortOrder = deck?.categories?.sort_order;
  const categoryColors = getCategoryColors(colors, sortOrder);
  const accent = categoryColors[0];
  const categoryName = sortOrder != null
    ? t(`categories.${sortOrder}`, deck?.categories?.name || '')
    : deck?.categories?.name;
  const deckTitle = deck?.name && deck?.to_name ? `${deck.name} → ${deck.to_name}` : deck?.name;
  const label = (text) => String(text || '').toLocaleUpperCase(language);
  const question = card?.question || t('cardDetail.unnamed', 'İsimsiz Kart');
  const answer = card?.answer || t('cardDetail.noAnswer', 'Cevap yok');

  return (
    <>
      {categoryName || deckTitle ? (
        <View style={styles.metaRow}>
          {categoryName ? (
            <View style={[styles.categoryChip, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
              <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={13} color={accent} />
              <Text style={[styles.categoryChipText, { color: colors.text }]} numberOfLines={1}>
                {categoryName}
              </Text>
            </View>
          ) : null}
          {deckTitle ? (
            <Text style={[typography.styles.footnote, styles.deckTitleMeta, { color: colors.muted }]} numberOfLines={1}>
              {deckTitle}
            </Text>
          ) : null}
        </View>
      ) : null}

      <LinearGradient
        colors={categoryColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.questionHero}
      >
        <LinearGradient
          colors={CARD_CORNER_LIGHT}
          locations={[0, 0.6]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.7, y: 0.8 }}
          style={StyleSheet.absoluteFill}
        />
        <Text style={styles.heroLabel}>{label(t('cardDetail.question', 'Soru'))}</Text>
        <Text
          numberOfLines={8}
          style={[
            question.length > LONG_QUESTION ? typography.styles.title2 : typography.styles.title1,
            styles.questionText,
            { lineHeight: question.length > LONG_QUESTION ? lineHeights.title2 : lineHeights.title1 },
          ]}
        >
          {question}
        </Text>
        {card?.image ? (
          <View style={styles.imageBox}>
            <Image
              source={{ uri: card.image }}
              style={styles.image}
              contentFit="contain"
            />
          </View>
        ) : null}
      </LinearGradient>

      <View style={[styles.answerSurface, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>
          {label(t('cardDetail.answer', 'Cevap'))}
        </Text>
        <Text numberOfLines={8} style={[typography.styles.title3, styles.answerText, { color: colors.text }]}>
          {answer}
        </Text>
      </View>

      {card?.example ? (
        <View style={styles.exampleSection}>
          <View style={[styles.exampleLine, { backgroundColor: accent }]} />
          <View style={styles.exampleBody}>
            <Text style={[styles.sectionLabel, { color: colors.muted }]}>
              {label(t('cardDetail.example', 'Örnek'))}
            </Text>
            <Text numberOfLines={4} style={[typography.styles.body, styles.exampleText, { color: colors.text }]}>
              {card.example}
            </Text>
          </View>
        </View>
      ) : null}

      <PosterFooter colors={colors} />
    </>
  );
}

function DeckPosterBody({ deck, cardCount, chapterCount, colors, t }) {
  const sortOrder = deck?.categories?.sort_order;
  const categoryColors = getCategoryColors(colors, sortOrder);
  const accent = categoryColors[0];
  const accentTint = withHexAlpha(accent, '2E');
  const categoryName = sortOrder != null
    ? t(`categories.${sortOrder}`, deck?.categories?.name || '')
    : deck?.categories?.name;
  const title = deck?.name || 'Knowia';
  const subtitle = deck?.to_name ? String(deck.to_name).trim() : null;
  const description = deck?.description ? String(deck.description).trim() : null;
  const isOfficial = Boolean(deck?.is_admin_created);
  const authorName = isOfficial ? 'Knowia' : (deck?.profiles?.username || null);
  const authorAvatar = !isOfficial ? deck?.profiles?.image_url : null;
  const totalCards = Number(cardCount ?? deck?.card_count ?? 0);
  const totalChapters = Number(chapterCount ?? 0);

  return (
    <>
      <LinearGradient
        colors={categoryColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.deckHero}
      >
        <LinearGradient
          colors={CARD_CORNER_LIGHT}
          locations={[0, 0.6]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.7, y: 0.8 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.deckHeroDecor} pointerEvents="none">
          <PhosphorIcon
            icon={getCategoryDecorIcon(sortOrder)}
            size={144}
            color={CATEGORY_DECOR_COLOR}
          />
        </View>

        {categoryName ? (
          <View style={styles.deckCategoryPill}>
            <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={13} color="#FFFFFF" />
            <Text style={styles.deckCategoryPillText} numberOfLines={1}>
              {categoryName}
            </Text>
          </View>
        ) : null}

        <Text
          numberOfLines={3}
          style={[
            title.length > LONG_DECK_TITLE ? typography.styles.title2 : typography.styles.title1,
            styles.deckHeroTitle,
            { lineHeight: title.length > LONG_DECK_TITLE ? lineHeights.title2 : lineHeights.title1 },
          ]}
        >
          {title}
        </Text>

        {subtitle ? (
          <Text numberOfLines={2} style={[typography.styles.bodyLarge, styles.deckHeroSubtitle]}>
            {subtitle}
          </Text>
        ) : null}

        {description ? (
          <Text numberOfLines={3} style={[typography.styles.subhead, styles.deckHeroDesc]}>
            {description}
          </Text>
        ) : null}

        {authorName ? (
          <View style={styles.deckCreatorChip}>
            {isOfficial ? (
              <RNImage source={KNOWIA_ICON} style={styles.deckCreatorAvatar} resizeMode="cover" />
            ) : authorAvatar ? (
              <Image source={{ uri: authorAvatar }} style={styles.deckCreatorAvatar} contentFit="cover" />
            ) : (
              <View style={styles.deckCreatorIconFallback}>
                <PhosphorIcon icon={ICONS.user} size={11} color="#FFFFFF" />
              </View>
            )}
            <Text style={styles.deckCreatorName} numberOfLines={1}>
              {authorName}
            </Text>
          </View>
        ) : null}
      </LinearGradient>

      <View style={styles.statsRow}>
        <View style={[styles.statTile, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
          <View style={[styles.statIconBox, { backgroundColor: accentTint }]}>
            <PhosphorIcon icon={ICONS.stack} size={18} color={accent} />
          </View>
          <View style={styles.statTextWrap}>
            <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1}>
              {totalCards}
            </Text>
            <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1}>
              {t('deckDetail.cards', 'Kartlar')}
            </Text>
          </View>
        </View>

        {totalChapters > 0 ? (
          <View style={[styles.statTile, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
            <View style={[styles.statIconBox, { backgroundColor: accentTint }]}>
              <PhosphorIcon icon={ICONS.chapter} size={18} color={accent} />
            </View>
            <View style={styles.statTextWrap}>
              <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1}>
                {totalChapters}
              </Text>
              <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1}>
                {t('deckDetail.chapters', 'Bölümler')}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      <PosterFooter colors={colors} />
    </>
  );
}

// ─── Streak and new badge posters ───

/** `hex` mixed with white (amount 0..1): the light end of a poster gradient. */
function lighten(hex, amount) {
  const n = parseInt(String(hex).slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

function PosterHero({ color, children }) {
  return (
    <LinearGradient colors={[lighten(color, 0.28), color]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={streakStyles.hero}>
      <LinearGradient
        colors={CARD_CORNER_LIGHT}
        locations={[0, 0.6]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.7, y: 0.8 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </LinearGradient>
  );
}

/** "12 gün": a big number and a smaller unit on one line. */
function DayCount({ count, size, unitSize, t }) {
  return (
    <View style={streakStyles.countRow}>
      <Text style={[streakStyles.count, { fontSize: size, lineHeight: size * 1.1 }]} maxFontSizeMultiplier={1}>{count}</Text>
      <Text style={[streakStyles.count, { fontSize: unitSize, lineHeight: unitSize * 1.2 }]} maxFontSizeMultiplier={1}>
        {t('streak.dayUnit', { count, defaultValue: 'gün' })}
      </Text>
    </View>
  );
}

function SectionLabel({ children, right, colors }) {
  return (
    <View style={streakStyles.sectionRow}>
      <Text style={[streakStyles.sectionLabel, { color: colors.muted }]}>{children}</Text>
      {right ? <Text style={[streakStyles.sectionLabel, { color: colors.muted }]}>{right}</Text> : null}
    </View>
  );
}

/**
 * Share image from the Streak page: the streak in the flame's colour, the
 * longest streak and badge count, this week and the badges.
 */
function StreakPosterBody({ summary, colors, isDarkMode, t, language }) {
  const streak = summary?.current_streak ?? 0;
  const best = summary?.best_streak ?? 0;
  const flame = streakFlame(streak);
  const earned = badgeIndexFor(best) + 1;
  const tile = [streakStyles.tile, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }];

  return (
    <>
      <PosterHero color={streak > 0 ? flame.color : '#8C8C8C'}>
        <Image source={flame.image} style={{ width: 96, height: 96 * FLAME_RATIO }} contentFit="contain" />
        <DayCount count={streak} size={60} unitSize={34} t={t} />
      </PosterHero>

      <View style={streakStyles.tiles}>
        <View style={tile}>
          <Text style={[streakStyles.tileValue, { color: colors.text }]} numberOfLines={1}>
            {`${best} ${t('streak.dayUnit', { count: best, defaultValue: 'gün' })}`}
          </Text>
          <Text style={[streakStyles.tileLabel, { color: colors.muted }]} numberOfLines={1}>
            {t('streak.longest', 'En uzun seri')}
          </Text>
        </View>
        <View style={tile}>
          <Text style={[streakStyles.tileValue, { color: colors.text }]} numberOfLines={1}>
            {`${earned}/${STREAK_BADGES.length}`}
          </Text>
          <Text style={[streakStyles.tileLabel, { color: colors.muted }]} numberOfLines={1}>
            {t('streak.badges', 'Rozetler')}
          </Text>
        </View>
      </View>

      <SectionLabel colors={colors}>{t('streak.thisWeek', 'Bu hafta')}</SectionLabel>
      <StreakWeek summary={summary} colors={colors} isDarkMode={isDarkMode} language={language} size={30} />

      <SectionLabel colors={colors}>{t('streak.badges', 'Rozetler')}</SectionLabel>
      <StreakMedalRow bestStreak={best} size={30} />

      <View style={streakStyles.footerGap}><PosterFooter colors={colors} /></View>
    </>
  );
}

/** Share image for a newly earned badge: the badge on its own colour. */
function BadgePosterBody({ badgeIndex, bestStreak, colors, t }) {
  const badge = STREAK_BADGES[badgeIndex] || STREAK_BADGES[0];
  const earned = badgeIndexFor(bestStreak) + 1;

  return (
    <>
      <PosterHero color={badge.color}>
        <View style={streakStyles.eyebrow}>
          <Text style={streakStyles.eyebrowText} numberOfLines={1}>{t('streak.newBadge', 'Yeni rozet')}</Text>
        </View>
        <Image source={badge.medal} style={{ width: 110, height: 110 * MEDAL_RATIO, marginTop: 14 }} contentFit="contain" />
        <DayCount count={badge.days} size={50} unitSize={50} t={t} />
      </PosterHero>

      <SectionLabel colors={colors} right={`${earned}/${STREAK_BADGES.length}`}>
        {t('streak.badges', 'Rozetler')}
      </SectionLabel>
      <StreakMedalRow bestStreak={bestStreak} size={30} />

      <View style={streakStyles.footerGap}><PosterFooter colors={colors} /></View>
    </>
  );
}

/**
 * On-screen share preview + PNG exporter for a Knowia card, deck, streak or new badge.
 *
 * Rendering the poster visibly inside `<ViewShot>` avoids iOS Fabric offscreen
 * layer culling (`left: -9999` / `renderInContext`) so gradients, text, icons
 * and images capture cleanly every time.
 *
 * - `presentation="overlay"`: absolute full-screen overlay inside an already
 *   open sheet (e.g., CardDetailSheet's BottomSheetModal) so no second native
 *   Modal collides with SwiftUI's sheet presentation on iOS.
 * - `presentation="modal"`: native RN `<Modal>` for full screens (DeckDetailScreen).
 */
export default function SharePosterPreview({
  visible,
  kind = 'card',
  card,
  deck,
  cardCount,
  chapterCount,
  // kind 'streak': the activity summary; kind 'badge': the badge index + best streak.
  summary,
  badgeIndex,
  presentation = 'modal',
  onClose,
  onError,
}) {
  const { colors, isDarkMode } = useTheme();
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const shotRef = useRef(null);
  const [capturing, setCapturing] = useState(false);

  const posterWidth = Math.min(Math.max(280, windowWidth - 40), MAX_POSTER_WIDTH);

  const handleShare = useCallback(async () => {
    if (capturing || !shotRef.current) return;
    triggerHaptic('light');
    setCapturing(true);
    let capturedUri = null;
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error('Sharing unavailable');

      // Let the press state commit before taking the snapshot.
      await new Promise((resolve) => requestAnimationFrame(resolve));

      capturedUri = await shotRef.current.capture();
      if (!capturedUri) throw new Error('Empty snapshot URI');

      const shareUri = capturedUri.startsWith('file://') ? capturedUri : `file://${capturedUri}`;
      await Sharing.shareAsync(shareUri, {
        mimeType: 'image/png',
        UTI: 'public.png',
        dialogTitle: t('share.shareImage', 'Görsel olarak paylaş'),
      });
    } catch (err) {
      onError?.(err);
    } finally {
      if (capturedUri) {
        try {
          releaseCapture(capturedUri);
        } catch {
          // ignore cleanup errors
        }
      }
      setCapturing(false);
    }
  }, [capturing, onError, t]);

  if (!visible) return null;
  if (kind === 'card' && !card) return null;
  if (kind === 'deck' && !deck) return null;
  if (kind === 'streak' && !summary) return null;
  if (kind === 'badge' && badgeIndex == null) return null;

  const isOverlay = presentation === 'overlay';
  const topPad = isOverlay ? 16 : Math.max(insets.top + 12, 20);
  const bottomPad = Math.max(insets.bottom + 16, 24);

  const body = (
    <View style={[styles.backdrop, isOverlay ? styles.overlayBackdrop : null]}>
      {/* Header */}
      <View style={[styles.previewHeader, { paddingTop: topPad }]}>
        <Text style={[typography.styles.headline, styles.previewTitle]}>
          {t('share.shareImage', 'Görsel olarak paylaş')}
        </Text>
        <TouchableOpacity
          onPress={() => {
            if (capturing) return;
            triggerHaptic('light');
            onClose?.();
          }}
          disabled={capturing}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('cardDetail.close', 'Kapat')}
          style={[styles.closeButton, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}
        >
          <PhosphorIcon icon={ICONS.close} size={20} color={colors.text} />
        </TouchableOpacity>
      </View>

      {/* Poster Preview (this exact ViewShot is captured as PNG) */}
      <ScrollView
        style={styles.previewScroll}
        contentContainerStyle={styles.previewScrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={styles.posterShadow}>
          <ViewShot
            ref={shotRef}
            options={VIEWSHOT_OPTIONS}
            style={[
              styles.canvas,
              {
                width: posterWidth,
                backgroundColor: colors.background,
                borderColor: colors.cardBorder,
              },
            ]}
          >
            {kind === 'streak' ? (
              <StreakPosterBody summary={summary} colors={colors} isDarkMode={isDarkMode} t={t} language={i18n.language} />
            ) : kind === 'badge' ? (
              <BadgePosterBody badgeIndex={badgeIndex} bestStreak={summary?.best_streak ?? 0} colors={colors} t={t} />
            ) : kind === 'deck' ? (
              <DeckPosterBody
                deck={deck}
                cardCount={cardCount}
                chapterCount={chapterCount}
                colors={colors}
                t={t}
              />
            ) : (
              <CardPosterBody
                card={card}
                deck={deck}
                colors={colors}
                t={t}
                language={i18n.language}
              />
            )}
          </ViewShot>
        </View>
      </ScrollView>

      {/* Primary Share CTA */}
      <View style={[styles.previewFooter, { paddingBottom: bottomPad }]}>
        <TouchableOpacity
          onPress={handleShare}
          disabled={capturing}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t('share.shareButton', 'Paylaş')}
          style={[styles.shareButton, capturing && styles.shareButtonDisabled]}
        >
          <LinearGradient
            colors={SHARE_BUTTON_GRADIENT}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.shareButtonGradient}
          >
            {capturing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <PhosphorIcon icon={ICONS.shareLink} size={20} color="#FFFFFF" />
                <Text style={styles.shareButtonText}>
                  {t('share.shareButton', 'Paylaş')}
                </Text>
              </>
            )}
          </LinearGradient>
        </TouchableOpacity>
      </View>
    </View>
  );

  if (isOverlay) return body;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!capturing) onClose?.();
      }}
    >
      {body}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 10, 0.94)',
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    elevation: 50,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  previewTitle: {
    color: '#FFFFFF',
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewScroll: {
    flex: 1,
  },
  previewScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  posterShadow: {
    borderRadius: 28,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
    elevation: 12,
  },
  canvas: {
    borderRadius: 28,
    borderWidth: 1,
    padding: 20,
    overflow: 'hidden',
  },
  // Card poster
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  categoryChipText: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.semibold,
  },
  deckTitleMeta: {
    flex: 1,
    textAlign: 'right',
  },
  questionHero: {
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 18,
    marginBottom: 14,
    overflow: 'hidden',
  },
  heroLabel: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.semibold,
    letterSpacing: 1.2,
    color: 'rgba(255, 255, 255, 0.82)',
    marginBottom: 8,
  },
  questionText: {
    color: '#FFFFFF',
  },
  imageBox: {
    width: '100%',
    height: 168,
    borderRadius: 12,
    overflow: 'hidden',
    marginTop: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  answerSurface: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.semibold,
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  answerText: {
    lineHeight: lineHeights.title3,
  },
  exampleSection: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  exampleLine: {
    width: 3,
    borderRadius: 2,
    marginRight: 10,
  },
  exampleBody: {
    flex: 1,
  },
  exampleText: {
    lineHeight: lineHeights.body,
  },
  // Deck poster
  deckHero: {
    borderRadius: 22,
    padding: 20,
    marginBottom: 14,
    overflow: 'hidden',
  },
  deckHeroDecor: {
    position: 'absolute',
    right: -28,
    bottom: -24,
    transform: [{ rotate: '-12deg' }],
  },
  deckCategoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    marginBottom: 14,
  },
  deckCategoryPillText: {
    color: '#FFFFFF',
    fontSize: fontSizes.caption,
    fontFamily: fonts.semibold,
  },
  deckHeroTitle: {
    color: '#FFFFFF',
    letterSpacing: -0.4,
  },
  deckHeroSubtitle: {
    color: 'rgba(255, 255, 255, 0.86)',
    fontFamily: fonts.semibold,
    marginTop: 4,
  },
  deckHeroDesc: {
    color: 'rgba(255, 255, 255, 0.82)',
    lineHeight: 20,
    marginTop: 10,
  },
  deckCreatorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 7,
    paddingVertical: 5,
    paddingLeft: 5,
    paddingRight: 11,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    marginTop: 14,
  },
  deckCreatorAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  deckCreatorIconFallback: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deckCreatorName: {
    color: '#FFFFFF',
    fontSize: fontSizes.caption,
    fontFamily: fonts.semibold,
    maxWidth: 200,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  statTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  statValue: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
    lineHeight: 20,
  },
  statLabel: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  // Footer
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 24,
    height: 24,
    borderRadius: 6,
  },
  brandName: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    letterSpacing: -0.2,
  },
  brandUrl: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  // Bottom CTA
  previewFooter: {
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  shareButton: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#F98A21',
  },
  shareButtonDisabled: {
    opacity: 0.7,
  },
  shareButtonGradient: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  shareButtonText: {
    color: '#FFFFFF',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
});

const streakStyles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    borderRadius: 22,
    paddingTop: 22,
    paddingBottom: 20,
    paddingHorizontal: 20,
    overflow: 'hidden',
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 6,
  },
  count: {
    color: '#FFFFFF',
    fontFamily: fonts.bold,
  },
  eyebrow: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  eyebrowText: {
    color: '#FFFFFF',
    fontSize: fontSizes.caption,
    fontFamily: fonts.bold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  tiles: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  tile: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  tileValue: {
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  tileLabel: {
    marginTop: 2,
    fontSize: fontSizes.caption,
  },
  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 10,
    marginHorizontal: 2,
  },
  sectionLabel: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.bold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  footerGap: {
    marginTop: 18,
  },
});
