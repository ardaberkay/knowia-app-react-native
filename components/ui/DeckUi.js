import React, { useCallback, useMemo, useState, useEffect } from 'react';
import { TouchableOpacity, View, StyleSheet, useWindowDimensions } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { triggerHaptic } from '../../lib/hapticManager';
import { fontSizes, fonts } from '../../theme/typography';
import { getCategoryColors, CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR, CARD_TITLE_SHADOW, cardStripColors } from '../../theme/colors';
import { getCategoryDecorIcon, ICONS } from '../../theme/icons';
import PhosphorIcon from './PhosphorIcon';
import StackCarousel from './StackCarousel';
import RankRibbon from './RankRibbon';

// Deck cards are always portrait rectangles: 140 wide (at most 36% of the
// screen on narrow phones) with a fixed 1:1.4 ratio, so they never turn square.
const DECK_CARD_MAX_WIDTH = 140;
const DECK_CARD_ASPECT_RATIO = 1.4;
// Large cards (variant 'featured'): 46% of the screen, at most 190 wide.
const FEATURED_WIDTH_RATIO = 0.46;
const FEATURED_MAX_WIDTH = 190;
export const useDeckCardSize = () => {
  const { width } = useWindowDimensions();
  return useMemo(() => {
    const cardWidth = Math.min(DECK_CARD_MAX_WIDTH, width * 0.36);
    return { width: cardWidth, height: cardWidth * DECK_CARD_ASPECT_RATIO };
  }, [width]);
};

/** Size of the large deck cards (favourites carousel, Sana Özel). */
export const useFeaturedDeckCardSize = () => {
  const { width } = useWindowDimensions();
  return useMemo(() => {
    const cardWidth = Math.min(FEATURED_MAX_WIDTH, width * FEATURED_WIDTH_RATIO);
    return { width: cardWidth, height: cardWidth * DECK_CARD_ASPECT_RATIO };
  }, [width]);
};

// One-line name; a name that doesn't fit ends with "…".
const OneLineText = ({ text, style, maxWidth = 120 }) => (
  <Text style={[style, { maxWidth }]} numberOfLines={1} ellipsizeMode="tail">
    {text}
  </Text>
);

// Fonksiyonu React.memo ile sarmak için const yapısına çevirdik
const DeckCard = ({
  deck,
  colors,
  typography,
  onPress,
  onToggleFavorite,
  isFavorite = false,
  showPopularityBadge = false,
  // place in the list, shown on a ribbon (Trend's first three)
  rank,
  // 'default' | 'inProgress' | 'featured' (large card: given width/height,
  // a fixed filled heart).
  variant = 'default',
  // featured: the chapter count in place of the heart (Sana Özel)
  showChapters = false,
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
  // Bottom strip (same surface as the community card's strip) with the heart
  // on the right; on the left the card count, or for decks in progress the
  // percent, with the progress drawn along the strip's top edge.
  // The favourites carousel's featured cards get it too (a bit taller); their
  // heart is only a mark, as every deck there is a favourite.
  const hasStrip = true;
  const progressValue = Math.max(0, Math.min(1, Number(deck?.deckProgress?.progress || 0)));
  const progressPercent = Math.round(progressValue * 100);

  // Large cards: up to 2 lines each, like the list cards (a single word beside
  // another name stays on one, so it is never cut in two). Small cards: 1 line.
  const renderDeckTitle = (text, alone = false) => {
    if (!text) return null;
    return (
      <Text
        numberOfLines={isFeatured && (alone || text.trim().includes(' ')) ? 2 : 1}
        ellipsizeMode="tail"
        textBreakStrategy="simple"
        style={[typography.styles.body, styles.deckTitleModern, { color: colors.headText }]}
      >
        {text}
      </Text>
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
            color={CATEGORY_DECOR_COLOR}
            style={[
              styles.backgroundCategoryIcon,
              { right: -bgIconSize * 0.34, top: DECK_CARD_HEIGHT * 0.16 },
            ]}
          />
          {rank ? <RankRibbon rank={rank} /> : null}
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
                <OneLineText
                  text={deck.profiles?.username || 'Kullanıcı'}
                  style={styles.deckProfileUsername}
                  maxWidth={rank ? '60%' : '75%'}
                />
              )}
            </View>
            <View style={[styles.centerContentContainer, hasStrip && styles.centerContentWithStrip, isFeatured && styles.centerContentFeatured]}>
              {/* Large cards: the divider stays in the middle, whatever the
                  names' line counts. Small ones are centred as a whole. */}
              <View style={[styles.deckHeaderModern, isFeatured && styles.deckHeaderFeatured]}>
                {deck.to_name ? (
                  <>
                    <View style={[styles.titleHalf, isFeatured && styles.titleHalfTop]}>{renderDeckTitle(deck.name)}</View>
                    <View style={[styles.titleDivider, { backgroundColor: colors.divider }]} />
                    <View style={[styles.titleHalf, isFeatured && styles.titleHalfBottom]}>{renderDeckTitle(deck.to_name)}</View>
                  </>
                ) : (
                  renderDeckTitle(deck.name, true)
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
              style={[styles.strip, isFeatured && styles.stripFeatured]}
            >
              {isInProgressVariant ? (
                <>
                  {/* progress along the strip's top edge */}
                  <View style={styles.stripProgressTrack} pointerEvents="none">
                    <View style={[styles.stripProgressFill, { width: `${progressPercent}%` }]} />
                  </View>
                  <Text style={styles.stripPercent}>
                    {progressPercent}
                    <Text style={styles.stripPercentSign}>%</Text>
                  </Text>
                </>
              ) : (
                <>
                  <PhosphorIcon icon={ICONS.stack} size={isFeatured ? 16 : 14} color="#fff" style={styles.stripIcon} />
                  <Text style={[styles.stripText, isFeatured && styles.stripTextFeatured]}>{deck.card_count || 0}</Text>
                </>
              )}
              {!isInProgressVariant && showPopularityBadge && deck.popularity_score > 0 ? (
                <>
                  <View style={styles.stripDot} />
                  <PhosphorIcon icon={ICONS.trending} size={13} color="#fff" style={styles.stripIcon} />
                  <Text style={styles.stripText}>{Math.round(deck.popularity_score)}</Text>
                </>
              ) : null}
              <View style={styles.stripSpacer} />
              {showChapters ? (
                deck.chapter_count > 0 ? (
                  <View style={styles.stripChapters}>
                    <PhosphorIcon icon={ICONS.chapter} size={16} color="#fff" style={styles.stripIcon} />
                    <Text style={[styles.stripText, styles.stripTextFeatured]}>{deck.chapter_count}</Text>
                  </View>
                ) : null
              ) : isFeatured ? (
                <View
                  style={[styles.stripFavoriteButton, styles.stripFavoriteFeatured, { backgroundColor: colors.iconBackground }]}
                  pointerEvents="none"
                >
                  <PhosphorIcon icon={ICONS.favorite} size={19} color="#F98A21" />
                </View>
              ) : (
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
              )}
            </LinearGradient>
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
      widthRatio={FEATURED_WIDTH_RATIO}
      maxWidth={FEATURED_MAX_WIDTH}
      aspectRatio={DECK_CARD_ASPECT_RATIO}
      activeColor={colors.buttonColor}
      inactiveColor={colors.muted}
      paddingTop={8}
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
  // featured (favourites carousel): taller strip, like the list cards
  stripFeatured: {
    height: 44,
    paddingLeft: 13,
    paddingRight: 6,
  },
  stripTextFeatured: {
    fontSize: fontSizes.subhead,
  },
  stripFavoriteFeatured: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  // mirrors the card count on the left
  stripChapters: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 7,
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
  // decks in progress: the strip's top edge is the progress bar
  stripProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -1,
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  stripProgressFill: {
    height: '100%',
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: '#F98A21',
  },
  stripPercent: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.subhead,
    letterSpacing: -0.3,
    color: '#fff',
  },
  // a little smaller, so the number leads
  stripPercentSign: {
    fontSize: fontSizes.micro - 1,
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
  // featured: 32 photo and a 44 strip
  centerContentFeatured: {
    paddingTop: 36,
  },
  deckHeaderModern: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  deckHeaderFeatured: { flex: 1 },
  titleHalf: { width: '100%', alignItems: 'center' },
  titleHalfTop: { flex: 1, justifyContent: 'flex-end' },
  titleHalfBottom: { flex: 1 },
  titleDivider: { width: 60, height: 2, borderRadius: 1, marginVertical: 10 },
  deckCardFeatured: {
    marginRight: 0,
    marginBottom: 0,
  },
  deckTitleModern: {
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
    color: '#F98A21',
    maxWidth: '95%',
    textAlign: 'center',
    ...CARD_TITLE_SHADOW,
  },
  deckProfileRow: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
    maxWidth: 120,
  },
  // Featured card = the list pages' vertical card: profile row and strip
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
});

export default MemoDeckCard;
