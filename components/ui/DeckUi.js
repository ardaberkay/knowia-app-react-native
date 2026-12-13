import React, { useCallback, useMemo, useState, useEffect } from 'react';
import { TouchableOpacity, View, StyleSheet, useWindowDimensions } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';
import { triggerHaptic } from '../../lib/hapticManager';
import { fontSizes, fonts } from '../../theme/typography';
import { getCategoryColors, CARD_CORNER_LIGHT, cardStripColors } from '../../theme/colors';
import { getCategoryDecorIcon, ICONS } from '../../theme/icons';
import PhosphorIcon from './PhosphorIcon';
import StackCarousel from './StackCarousel';

// Deck cards are always portrait rectangles: 140 wide (at most 36% of the
// screen on narrow phones) with a fixed 1:1.4 ratio, so they never turn square.
const DECK_CARD_MAX_WIDTH = 140;
const DECK_CARD_ASPECT_RATIO = 1.4;
export const useDeckCardSize = () => {
  const { width } = useWindowDimensions();
  return useMemo(() => {
    const cardWidth = Math.min(DECK_CARD_MAX_WIDTH, width * 0.36);
    return { width: cardWidth, height: cardWidth * DECK_CARD_ASPECT_RATIO };
  }, [width]);
};

const FadeText = ({ text, style, maxWidth = 120, maxChars = 15 }) => {
  const shouldShowFade = text && text.length > maxChars;

  if (!shouldShowFade) {
    return (
      <Text
        style={[style, { maxWidth }]}
        numberOfLines={1}
        ellipsizeMode="clip" // Kısa metinlerde normal davranışı koruyoruz
      >
        {text}
      </Text>
    );
  }

  // SİHİRLİ DOKUNUŞ: Normal boşlukları "bölünemez boşluk" ile değiştiriyoruz.
  // RN bunu tek bir kelime sanıp jilet gibi "clip" yapacak, kelimeyi bütün olarak yutmayacak.
  const singleLineText = text.replace(/ /g, '\u00A0');

  return (
    <MaskedView
      style={[styles.maskedView, { maxWidth, flexDirection: 'row' }]}
      maskElement={
        <LinearGradient
          colors={['black', 'black', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.96, y: 0 }}
          style={[styles.maskGradient, { flex: 1, width: '100%' }]}
        />
      }
    >
      <Text
        style={[style, { flexShrink: 0 }]}
        numberOfLines={1}
        ellipsizeMode="clip" // Tail riskinden kurtulduk, tekrar "clip" kullanıyoruz!
      >
        {singleLineText}
      </Text>
    </MaskedView>
  );
};

// Progress yüzdesine göre chip gradient'ı — açıktan %100 (tik) paletine (#FFCC70 / #FF7505 / #D74400) doğru.
// En alt kademe daha açıktır ama tamamen soluk/krem değil; turuncu doygunluğu korunur.
// Progress chip: a soft orange in the bar's own hue while in progress; the
// deep orange + ✓ at 100 %.
const PROGRESS_CHIP_GRADIENT = ['#FFCC70', '#FF7505', '#D74400'];
const PROGRESS_CHIP_SOFT = ['#FFB466', '#FF9A3D', '#F7852A'];

// Fonksiyonu React.memo ile sarmak için const yapısına çevirdik
const DeckCard = ({
  deck,
  colors,
  typography,
  onPress,
  onToggleFavorite,
  isFavorite = false,
  showPopularityBadge = false,
  // 'default' | 'inProgress' | 'featured' (large card in DeckStackCarousel:
  // given width/height, bigger title, no heart button).
  variant = 'default',
  width,
  height,
}) => {
  const defaultSize = useDeckCardSize();
  const DECK_CARD_WIDTH = width ?? defaultSize.width;
  const DECK_CARD_HEIGHT = height ?? defaultSize.height;
  const isFeatured = variant === 'featured';

  // --- OPTIMISTIC UI: Lokal State ---
  const [localFavorite, setLocalFavorite] = useState(isFavorite);

  // Üstten gelen asıl değer değişirse (örn: sayfa yenilenirse) senkronize et
  useEffect(() => {
    setLocalFavorite(isFavorite);
  }, [isFavorite]);

  // Kalp butonuna basılınca çalışacak hızlandırılmış fonksiyon
  const handleFavoritePress = () => {
    triggerHaptic('medium'); // İsteğe göre 'selection'
    setLocalFavorite(!localFavorite); // Anında UI'ı güncelle
    onToggleFavorite(deck.id); // Arka planda Supabase/DB işlemini yap
  };
  // -----------------------------------


  const gradientColors = getCategoryColors(colors, deck.categories?.sort_order);
  const categoryIcon = getCategoryDecorIcon(deck.categories?.sort_order);
  const bgIconSize = isFeatured ? 170 : 120;
  const isInProgressVariant = variant === 'inProgress';
  // Default cards: counts and heart in a nearly opaque strip at the bottom
  // (same surface as the community card's strip).
  const hasStrip = !isInProgressVariant && !isFeatured;
  const progressValue = Math.max(0, Math.min(1, Number(deck?.deckProgress?.progress || 0)));
  const progressPercent = Math.round(progressValue * 100);
  const isProgressCompleted = progressPercent >= 100;
  // Space before the bar, so it starts right at the percent circle's edge
  // (circle 34 at left -8: its edge is 26 in, the bar row starts at 24).
  const progressChipOverlap = 5;
  const progressFillMinWidth = progressPercent > 0 ? 4 : 0;

  const renderDeckTitle = (text) => {
    if (!text) return null;
    return (
      <FadeText
        text={text}
        style={[typography.styles.body, styles.deckTitleModern, isFeatured && styles.deckTitleFeatured, { color: colors.headText }]}
        maxWidth={'95%'}
        maxChars={isFeatured ? 16 : 12}
      />
    );
  };

  return (
    <View style={[styles.deckCardModern, isFeatured && styles.deckCardFeatured, { width: DECK_CARD_WIDTH, height: DECK_CARD_HEIGHT }]}>
      <TouchableOpacity
        key={`deck-${deck.id}`}
        style={styles.touchableContainer}
        onPress={() => onPress(deck)}
        // Featured cards overlap in the carousel; fading on press would show
        // the deck behind through it.
        activeOpacity={isFeatured ? 1 : 0.7}
      >
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.deckCardGradient, hasStrip && styles.deckCardGradientWithStrip]}
        >
          {/* soft light in the top-left corner */}
          <LinearGradient
            colors={CARD_CORNER_LIGHT}
            locations={[0, 0.6]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.9, y: 0.7 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          {/* category icon, large and tilted, a third of it past the right edge */}
          <PhosphorIcon
            icon={categoryIcon}
            size={bgIconSize}
            color="rgba(255, 255, 255, 0.18)"
            style={[
              styles.backgroundCategoryIcon,
              { right: -bgIconSize * 0.34, top: DECK_CARD_HEIGHT * 0.16 },
            ]}
          />
          <View style={styles.deckCardContentModern}>
            {/* Featured (favourites carousel): the same row as the list pages'
                vertical cards (32 photo, 14 name). */}
            <View style={[styles.deckProfileRow, isFeatured && styles.deckProfileRowFeatured]}>
              <Image
                source={
                  deck.is_admin_created
                    ? require('../../assets/images/app_icon.png')
                    : deck.profiles?.image_url
                      ? { uri: deck.profiles.image_url }
                      : require('../../assets/images/avatar_default.webp')
                }
                style={isFeatured ? styles.deckProfileAvatarFeatured : styles.deckProfileAvatar}
              />
              {isFeatured ? (
                <Text style={styles.deckProfileUsernameFeatured} numberOfLines={1} ellipsizeMode="tail">
                  {deck.profiles?.username || 'Kullanıcı'}
                </Text>
              ) : (
                <FadeText
                  text={deck.profiles?.username || 'Kullanıcı'}
                  style={styles.deckProfileUsername}
                  maxWidth={'75%'}
                  maxChars={12}
                />
              )}
            </View>
            <View style={[styles.centerContentContainer, hasStrip && styles.centerContentWithStrip]}>
              {/* single-line titles here, so the group is centred as a whole */}
              <View style={styles.deckHeaderModern}>
                {deck.to_name ? (
                  <>
                    {renderDeckTitle(deck.name)}
                    <View style={[styles.titleDivider, { backgroundColor: colors.divider }]} />
                    {renderDeckTitle(deck.to_name)}
                  </>
                ) : (
                  renderDeckTitle(deck.name)
                )}
              </View>
            </View>
          </View>

          {hasStrip ? (
            <LinearGradient
              // the card gradient runs corner to corner: under the strip's left
              // end of a portrait card it is about two thirds along
              colors={cardStripColors(gradientColors, 0.67)}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.strip}
            >
              <PhosphorIcon icon={ICONS.stack} size={14} color="#fff" style={styles.stripIcon} />
              <Text style={styles.stripText}>{deck.card_count || 0}</Text>
              {showPopularityBadge && deck.popularity_score > 0 ? (
                <>
                  <View style={styles.stripDot} />
                  <PhosphorIcon icon={ICONS.trending} size={13} color="#fff" style={styles.stripIcon} />
                  <Text style={styles.stripText}>{Math.round(deck.popularity_score)}</Text>
                </>
              ) : null}
              <View style={styles.stripSpacer} />
              <TouchableOpacity
                style={[styles.stripFavoriteButton, { backgroundColor: colors.iconBackground }]}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                onPress={handleFavoritePress}
                activeOpacity={0.7}
              >
                <PhosphorIcon
                  icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff}
                  size={17}
                  color={localFavorite ? '#F98A21' : colors.headText}
                />
              </TouchableOpacity>
            </LinearGradient>
          ) : null}

          {isFeatured ? (
            <View style={styles.featuredCountBadge} pointerEvents="none">
              <PhosphorIcon icon={ICONS.stack} size={14} color="#fff" style={{ marginRight: 3 }} />
              <Text style={styles.featuredCountText}>{deck.card_count || 0}</Text>
            </View>
          ) : null}

          {/* Progress */}
          {isInProgressVariant && (
            <View style={styles.progressBadgeContainer}>
              <View style={[styles.deckCountBadge, styles.progressBottomBadge]}>
                <View style={[
                  styles.progressPercentChip,
                  isProgressCompleted && styles.progressPercentChipCompleted,
                ]}>
                  <LinearGradient
                    colors={isProgressCompleted ? PROGRESS_CHIP_GRADIENT : PROGRESS_CHIP_SOFT}
                    locations={[0, 0.45, 1]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.progressPercentChipGradient}
                  />
                  <View style={styles.progressPercentChipInner}>
                    {isProgressCompleted ? (
                      <PhosphorIcon
                        icon={ICONS.check}
                        size={16}
                        color="#FFFFFF"
                      />
                    ) : (
                      <>
                        <Text style={styles.progressPercentChipNumber}>{progressPercent}</Text>
                        <Text style={styles.progressPercentSign}>%</Text>
                      </>
                    )}
                  </View>
                </View>
                <View style={styles.progressBarRow}>
                  <View style={{ width: progressChipOverlap }} />
                  <View style={styles.progressBottomTrack}>
                    <View
                      style={[
                        styles.progressBottomFill,
                        isProgressCompleted && styles.progressBottomFillCompleted,
                        {
                          width: `${progressPercent}%`,
                          minWidth: progressFillMinWidth,
                        },
                      ]}
                    />
                  </View>
                </View>
              </View>
            </View>
          )}
          {isInProgressVariant ? (
            <TouchableOpacity
              style={[styles.favoriteButton, { backgroundColor: colors.iconBackground }]}
              onPress={handleFavoritePress} // YENİ FONKSİYONUMUZA BAĞLADIK
              activeOpacity={0.7}
            >
              <PhosphorIcon
                icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff} // ARTIK LOKAL STATE'İ DİNLİYOR
                size={18}
                color={localFavorite ? '#F98A21' : colors.headText} // ARTIK LOKAL STATE'İ DİNLİYOR
              />
            </TouchableOpacity>
          ) : null}
        </LinearGradient>
      </TouchableOpacity>
    </View>
  );
};

const MemoDeckCard = React.memo(DeckCard);

// Favourite decks in a stacked carousel (see StackCarousel): large deck
// cards; tapping the front deck opens it.
export function DeckStackCarousel({ decks, colors, typography, onPress }) {
  // Taps are handled by the carousel (onFrontPress); the card gets none.
  // Each card is rasterized, like the cards slider's faces (CardDetailView,
  // FlipCard): its clipped gradient, faded title and photo are drawn once and
  // reused while the carousel moves or scales it, and while iOS scales the
  // page behind an opening or closing sheet.
  const renderItem = useCallback(({ item, width, height }) => (
    <View shouldRasterizeIOS collapsable={false} style={{ width, height }}>
      <MemoDeckCard
        deck={item}
        colors={colors}
        typography={typography}
        variant="featured"
        width={width}
        height={height}
        onPress={noop}
      />
    </View>
  ), [colors, typography]);

  return (
    <StackCarousel
      items={decks}
      keyExtractor={deckKey}
      renderItem={renderItem}
      variant="stack"
      onFrontPress={onPress}
      widthRatio={0.46}
      maxWidth={190}
      aspectRatio={DECK_CARD_ASPECT_RATIO}
      activeColor={colors.buttonColor}
      inactiveColor={colors.muted}
      paddingTop={16}
    />
  );
}
const deckKey = (deck) => String(deck.id);
const noop = () => {};

const styles = StyleSheet.create({
  deckCardModern: {
    backgroundColor: 'transparent',
    borderRadius: 18,
    marginRight: 10,
    marginBottom: 8,
    overflow: 'hidden', // Taşan kısımları gizle
  },
  touchableContainer: {
    flex: 1,
    borderRadius: 18,
  },
  deckCardGradient: {
    flex: 1,
    borderRadius: 18,
    padding: 8,
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  // the strip runs edge to edge at the bottom
  deckCardGradientWithStrip: {
    paddingBottom: 0,
  },
  strip: {
    height: 38,
    marginHorizontal: -8,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 11,
    paddingRight: 5,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.32)',
  },
  stripIcon: {
    marginRight: 4,
  },
  stripText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.caption,
    color: '#fff',
  },
  stripDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
    marginHorizontal: 6,
  },
  stripSpacer: {
    flex: 1,
  },
  stripFavoriteButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deckCardContentModern: {
    flex: 1,
    justifyContent: 'space-between',
  },
  centerContentContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 8,
  },
  // with the strip: centre the titles on the card (the space between the
  // creator row and the strip), not on the area above the strip
  centerContentWithStrip: {
    paddingTop: 32,
    paddingBottom: 4,
  },
  deckHeaderModern: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  titleDivider: { width: 60, height: 2, borderRadius: 1, marginVertical: 10 },
  // same size as the wide (community) card's heart
  favoriteButton: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  deckCardFeatured: {
    marginRight: 0,
    marginBottom: 0,
  },
  deckTitleFeatured: {
    fontSize: fontSizes.title3,
  },
  deckTitleModern: {
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
    color: '#F98A21',
    maxWidth: '95%',
    textAlign: 'center',
  },
  deckCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F98A21',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  deckProfileRow: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
    maxWidth: 120,
  },
  // Featured card = the list pages' vertical card: profile row and count badge
  deckProfileRowFeatured: {
    maxWidth: undefined,
    left: 0,
    right: 0,
  },
  deckProfileAvatarFeatured: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginRight: 5,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  deckProfileUsernameFeatured: {
    flex: 1,
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
    color: 'rgba(255, 255, 255, 0.8)',
  },
  featuredCountBadge: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F98A21',
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  featuredCountText: {
    color: '#fff',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
  },
  deckProfileAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    marginRight: 5,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  // same as every deck card's username: 12 semibold
  deckProfileUsername: {
    fontSize: fontSizes.caption,
    color: 'rgba(255, 255, 255, 0.8)',
    fontFamily: fonts.semibold,
  },
  backgroundCategoryIcon: {
    position: 'absolute',
    transform: [{ rotate: '-10deg' }],
  },
  // Fade efekti için stiller
  maskedView: {
    // flex: 1 kaldırıldı
  },
  maskGradient: {
    flexDirection: 'row',
    height: '100%',
  },
  progressBadgeContainer: {
    position: 'absolute',
    left: 16,
    right: 46,
    bottom: 14,
    zIndex: 10,
  },
  progressBottomBadge: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderRadius: 999,
    paddingLeft: 24,
    paddingRight: 6,
    paddingVertical: 6,
    overflow: 'visible',
  },
  progressBarRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  progressPercentChip: {
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: '#F98A21',
    position: 'absolute',
    left: -8,
    top: '50%',
    transform: [{ translateY: -17 }],
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.38)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.22,
    shadowRadius: 4,
    elevation: 3,
  },
  progressPercentChipGradient: {
    position: 'absolute',
    top: -2,
    left: -2,
    right: -2,
    bottom: -2,
    borderRadius: 999,
  },
  progressPercentChipInner: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    zIndex: 1,
  },
  progressPercentChipNumber: {
    color: '#FFFFFF',
    fontFamily: fonts.bold,
    fontSize: fontSizes.footnote,
    letterSpacing: -0.38,
  },
  // a little smaller than the number's other text, so the number leads
  progressPercentSign: {
    fontSize: fontSizes.micro - 2,
    fontFamily: fonts.bold,
    color: 'rgba(255, 255, 255, 0.92)',
    marginLeft: 0,
    marginBottom: 2,
  },
  progressBottomTrack: {
    flex: 1,
    minWidth: 0,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    overflow: 'hidden',
    marginRight: 2,
  },
  progressBottomFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
  },
  progressBottomFillCompleted: {
    backgroundColor: '#FFFFFF',
  },
  progressPercentChipCompleted: {
    shadowColor: '#FF7505',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 12,
    elevation: 7,
    borderColor: 'rgba(255, 255, 255, 0.6)',
  },
});

export default MemoDeckCard;
