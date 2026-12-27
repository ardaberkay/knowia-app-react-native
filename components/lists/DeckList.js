import React, {
  useMemo,
  useState,
  useEffect,
  useCallback,
  useRef,
  useLayoutEffect,
} from "react";
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Animated,
  RefreshControl,
  ActivityIndicator,
  useWindowDimensions,
  Platform,
} from "react-native";
import { Image } from "../ui/AppImage";
import { Text } from "../ui/AppText";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../../theme/theme";
import { typography, fontSizes, fonts } from "../../theme/typography";
import { useTranslation } from "react-i18next";
import i18n from "i18next";
import { triggerHaptic } from "../../lib/hapticManager";
import CommunityDeckCard from "../ui/CommunityDeckCard";
import { getCategoryColors, CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR, CARD_TITLE_SHADOW, cardStripColors, cardStripSolidColor } from "../../theme/colors";
import { getCategoryDecorIcon, ICONS } from "../../theme/icons";
import PhosphorIcon from "../ui/PhosphorIcon";
import { ListEmptyState, GridDeckSkeletonCard } from "../skeleton/DeckSkeleton";
import CommunityDeckSkeleton from "../skeleton/CommunityDeckSkeleton";

// Grid deck cards keep a fixed portrait ratio instead of a share of the screen
// height, so they never turn square on short phones or wide on tablets.
// 1.32 matches the original look on the reference phone (≈187×247).
const GRID_PADDING_HORIZONTAL = 12;
const GRID_CARD_GAP = 12;
const GRID_CARD_ASPECT_RATIO = 1.32;
export const useDeckGridCardHeight = () => {
  const { width } = useWindowDimensions();
  return useMemo(() => {
    const cardWidth = (width - GRID_PADDING_HORIZONTAL * 2 - GRID_CARD_GAP) / 2;
    return cardWidth * GRID_CARD_ASPECT_RATIO;
  }, [width]);
};


// 1234 → "1,2B" (TR) / "1.2K": the counts keep a short, fixed width.
const compactCount = (value, lang) => {
  const n = Number(value) || 0;
  if (n < 1000) return String(n);
  const short = (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, "");
  return lang?.startsWith("tr") ? `${short.replace(".", ",")}B` : `${short}K`;
};

// Discover: a ribbon hanging from the card's top edge with the deck's place
// in the list (1-50). Gold / silver / bronze for the first three. Trend: the
// rest in the bottom strip's surface. Popular ('people') and liked ('likes'):
// the tab's icon above the number and the rest in the tab's colour; those
// lists skip decks at 0.
const RANK_MEDALS = {
  1: { body: ["#F5D16A", "#E2AE35"], text: "#4A3300" },
  2: { body: ["#E3E8EC", "#BFC7CF"], text: "#2E3640" },
  3: { body: ["#E8B07F", "#C98450"], text: "#3D1F08" },
};

function getRank(mode, deck) {
  if (!mode || !deck?.rank) return null;
  if (mode === "likes" || mode === "people") {
    const count =
      Number(
        mode === "likes" ? deck.favorite_count : deck.unique_started_count,
      ) || 0;
    if (count <= 0) return null;
  }
  return deck.rank;
}

const RANK_TABS = {
  people: { icon: ICONS.community, color: "#FF6B35" },
  likes: { icon: ICONS.favorite, color: "#F5576C" },
};

const RibbonTail = ({ color, style }) => (
  <View style={[styles.rankRibbonTail, style]}>
    <View style={[styles.rankTailLeft, { borderTopColor: color }]} />
    <View style={[styles.rankTailRight, { borderTopColor: color }]} />
  </View>
);

const RankRibbon = ({ rank, mode, gradientColors }) => {
  const medal = RANK_MEDALS[rank];
  const tab = RANK_TABS[mode];
  // the card gradient under the ribbon (top-right) is about a third along;
  // opaque so iOS can draw the shadow from the bounds
  const plain = tab
    ? tab.color
    : cardStripSolidColor(gradientColors, 0.31) ??
      cardStripColors(gradientColors, 0.31)[0];
  const tail = medal ? medal.body[1] : plain;
  const textColor = medal ? medal.text : "#fff";
  return (
    <View style={styles.rankRibbon} pointerEvents="none">
      {/* solid base under the gradient: iOS draws the shadow from the bounds */}
      <View style={[styles.rankRibbonBodyBase, { backgroundColor: tail }]}>
        <LinearGradient
          colors={medal ? medal.body : [plain, plain]}
          style={[styles.rankRibbonBody, tab && styles.rankRibbonBodyWithIcon]}
        >
          {tab ? (
            <PhosphorIcon icon={tab.icon} size={11} color={textColor} />
          ) : null}
          <Text
            style={[
              styles.rankRibbonText,
              { color: textColor },
            ]}
          >
            {rank}
          </Text>
        </LinearGradient>
      </View>
      {/* forked end: two triangles. A shadow can't follow their shape
          cheaply, so on iOS two faint copies below stand in for it. */}
      <View>
        {Platform.OS === "ios" ? (
          <>
            <RibbonTail color="rgba(0, 0, 0, 0.06)" style={styles.rankTailShadowNear} />
            <RibbonTail color="rgba(0, 0, 0, 0.09)" style={styles.rankTailShadowFar} />
          </>
        ) : null}
        <RibbonTail color={tail} />
      </View>
    </View>
  );
};

/** Portrait deck card of the grid lists (also used by the search page and the deck guide). */
export const DeckCard = React.memo(
  ({
    deck,
    onPress,
    onToggleFavorite,
    isInitiallyFavorite,
    colors,
    variant = "favorite",
    gradientColors,
    categoryIcon,
    cardStyle,
    height,
    marginStyle,
    iconDimensions,
    showPopularityBadge = false,
    // narrower cards than the grid's: smaller names with less space beside them
    compact = false,
    // for the names on a larger card
    titleStyle,
  }) => {
    const [localFavorite, setLocalFavorite] = useState(isInitiallyFavorite);

    // showPopularityBadge: true / 'trend' / 'likes' / 'people' (the list's
    // sort): the deck's place in the list on a ribbon.
    const rank = getRank(showPopularityBadge, deck);

    const progressValue = Math.max(
      0,
      Math.min(1, Number(deck?.deckProgress?.progress || 0)),
    );

    const progressPercent = Math.round(progressValue * 100);

    useEffect(() => {
      setLocalFavorite(isInitiallyFavorite);
    }, [isInitiallyFavorite]);

    const handlePress = () => onPress(deck);

    const handleFavoritePress = () => {
      triggerHaptic("medium");

      setLocalFavorite((prev) => !prev);

      onToggleFavorite(deck.id);
    };

    // alone (no to_name) the name may always take 2 lines
    const renderDeckText = (text, alone = false) => {
      if (!text) {
        return null;
      }

      const isSingleWord = !text.trim().includes(" ");

      if (isSingleWord && !alone) {
        return (
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              typography.styles.headline,
              compact && styles.titleCompact,
              titleStyle,
              {
                color: colors.headText,
                textAlign: "center",
              },
              CARD_TITLE_SHADOW,
            ]}
          >
            {text}
          </Text>
        );
      }

      return (
        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          textBreakStrategy="simple"
          style={[
            typography.styles.headline,
            compact && styles.titleCompact,
              titleStyle,
            {
              color: colors.headText,
              textAlign: "center",
              width: "100%",
            },
            CARD_TITLE_SHADOW,
          ]}
        >
          {text}
        </Text>
      );
    };

    // own decks: one bold row, top centre: cards | chapters (no labels)
    const renderCardCountBadge = () => (
      <View style={styles.countsRow}>
        <PhosphorIcon icon={ICONS.stack} size={17} color="#fff" />
        <Text style={styles.countsText}>
          {compactCount(deck.card_count, i18n.language)}
        </Text>
        <View style={styles.countsDivider} />
        <PhosphorIcon icon={ICONS.chapter} size={16} color="#fff" />
        <Text style={styles.countsText}>
          {compactCount(deck.chapter_count, i18n.language)}
        </Text>
      </View>
    );

    const showProfile = variant === "inProgress" || variant === "favorite";

    const showProgress = variant === "inProgress" || variant === "myDecks";

    // Every card has a nearly opaque strip at the bottom, like the home
    // cards: the heart on the right; on the left the card count, or for
    // decks with progress the percent, with the progress drawn along the
    // strip's top edge.

    const showCardCount = variant === "myDecks";


    return (
      <TouchableOpacity
        activeOpacity={0.93}
        onPress={handlePress}
        style={[
          cardStyle,
          {
            height,
          },
          marginStyle,
        ]}
      >
        <LinearGradient
          colors={gradientColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.deckGradient}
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
          {categoryIcon ? (
            <PhosphorIcon
              icon={categoryIcon}
              size={iconDimensions.verticalIconSize}
              color={CATEGORY_DECOR_COLOR}
              style={[
                styles.backgroundCategoryIcon,
                {
                  right: -iconDimensions.verticalIconSize * 0.34,
                  top: height * 0.16,
                },
              ]}
            />
          ) : null}

          {/* Profile */}
          {showProfile && (
            <View style={styles.deckProfileRow}>
              <Image
                source={
                  deck.is_admin_created
                    ? require("../../assets/images/app_icon.png")
                    : deck.profiles?.image_url
                      ? {
                          uri: deck.profiles.image_url,
                        }
                      : require("../../assets/images/avatar_default.webp")
                }
                style={styles.deckProfileAvatar}
              />

              <View
                style={{
                  flex: 1,
                  marginRight: 4,
                  paddingRight: rank ? 44 : 0,
                }}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={styles.deckProfileUsername}
                >
                  {deck.profiles?.username || "Kullanıcı"}
                </Text>
              </View>
            </View>
          )}

          <View style={styles.cardBorder} pointerEvents="none" />
          {rank ? (
            <RankRibbon
              rank={rank}
              mode={showPopularityBadge}
              gradientColors={gradientColors}
            />
          ) : null}
          {/* Own decks: cards | chapters, one bold row at the top centre */}
          {showCardCount && (
            <View style={[styles.cardCountContainer, styles.cardCountTopLeft]}>
              {renderCardCountBadge()}
            </View>
          )}

          <LinearGradient
            // the card gradient runs corner to corner: under the strip's
            // left end of a portrait card it is about two thirds along
            colors={cardStripColors(gradientColors, 0.67)}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.strip}
          >
            {showProgress ? (
              <>
                {/* progress along the strip's top edge */}
                <View style={styles.stripProgressTrack} pointerEvents="none">
                  <View
                    style={[
                      styles.stripProgressFill,
                      { width: `${progressPercent}%` },
                    ]}
                  />
                </View>
                <Text style={styles.stripPercent}>
                  {progressPercent}
                  <Text style={styles.stripPercentSign}>%</Text>
                </Text>
              </>
            ) : (
              <>
                <PhosphorIcon
                  icon={ICONS.stack}
                  size={15}
                  color="#fff"
                  style={styles.stripIcon}
                />
                <Text style={styles.stripText}>
                  {compactCount(deck.card_count, i18n.language)}
                </Text>
              </>
            )}
            <View style={styles.stripSpacer} />
            {/* own deck shared in the community */}
            {showCardCount && deck.is_shared && (
              <PhosphorIcon
                icon={ICONS.community}
                size={16}
                color="rgba(255, 255, 255, 0.9)"
                style={styles.stripSharedIcon}
              />
            )}
            <TouchableOpacity
              style={[
                styles.stripFavoriteButton,
                { backgroundColor: colors.iconBackground },
              ]}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              onPress={handleFavoritePress}
              activeOpacity={0.7}
            >
              <PhosphorIcon
                icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff}
                size={19}
                color={localFavorite ? "#F98A21" : colors.headText}
              />
            </TouchableOpacity>
          </LinearGradient>

          {/* Deck name: with a to_name the divider sits exactly in the middle
              (name above it, to_name below), whatever their line counts. */}
          <View style={[styles.titleArea, styles.titleAreaWithStrip, compact && styles.titleAreaCompact]}>
            {deck.to_name ? (
              <>
                <View style={styles.titleHalfTop}>
                  {renderDeckText(deck.name)}
                </View>
                <View
                  style={[
                    styles.titleDivider,
                    { backgroundColor: colors.divider },
                  ]}
                />
                <View style={styles.titleHalfBottom}>
                  {renderDeckText(deck.to_name)}
                </View>
              </>
            ) : (
              renderDeckText(deck.name, true)
            )}
          </View>
        </LinearGradient>
      </TouchableOpacity>
    );
  },
);

const DeckList = ({
  decks,
  favoriteDecks,
  onToggleFavorite,
  onPressDeck,
  ListHeaderComponent,
  refreshing = false,
  onRefresh,
  showPopularityBadge = false,
  // 'double': 2-column grid of vertical cards; 'horizontal': wide cards, one per row
  layoutMode = "double",
  cardVariant = "favorite",
  loadingMore = false,
  // first page still loading: skeleton cards instead of the empty state
  loading = false,
  contentPaddingTop = 0,
  contentPaddingBottom = "10%",
  progressViewOffset = 0,
  onScrollBeginDrag,
  // Optional Animated.event (native driver), e.g. for a collapsing header.
  onScroll,
  onEndReached,
  renderLeadingItem = null,
  // rows drawn in the first frame; a screen opened by a push can ask for
  // fewer (only what fits on screen) so its slide-in starts sooner
  initialNumToRender = 6,
  // iOS: 'automatic' for a list under a see-through header (SCROLL_EDGE_HEADER).
  contentInsetAdjustmentBehavior = "never",
  listRef,
  // the header already shows a deck: no "no decks" text under it
  hideEmpty = false,
}) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const DECK_CARD_VERTICAL_HEIGHT = useDeckGridCardHeight();

  const categoryIconDimensions = useMemo(() => {
    const verticalIconSize = 150;

    return {
      verticalIconSize,
    };
  }, []);

  const responsiveSpacing = useMemo(
    () => ({
      cardMargin: 6,
      listPaddingHorizontal: 12,
      listPaddingVertical: 5,
    }),
    [],
  );

  // The screens pass new handler functions on every render; the cards get
  // stable ones that call the latest, so a typed letter or a parent update
  // doesn't redraw every memoised card on screen.
  const handlersRef = useRef({ onPressDeck, onToggleFavorite });
  useLayoutEffect(() => {
    handlersRef.current = { onPressDeck, onToggleFavorite };
  });
  const pressDeck = useCallback(
    (deck) => handlersRef.current.onPressDeck?.(deck),
    [],
  );
  const toggleFavorite = useCallback(
    (deckId) => handlersRef.current.onToggleFavorite?.(deckId),
    [],
  );

  // Fixed style objects (a new one per render breaks the card's memo)
  const marginStyles = useMemo(
    () => ({
      first: { marginRight: responsiveSpacing.cardMargin },
      second: { marginLeft: responsiveSpacing.cardMargin },
    }),
    [responsiveSpacing],
  );

  const isFavorite = useCallback(
    (deck) =>
      deck.is_favorite === true ||
      (Array.isArray(favoriteDecks) && favoriteDecks.includes(deck.id)),
    [favoriteDecks],
  );

  const rows = useMemo(() => {
    if (!Array.isArray(decks)) {
      return [];
    }

    if (decks.length === 0 && !renderLeadingItem) {
      return [];
    }

    const prepareDeck = (deck, index) => ({
      ...deck,

      // place in the list (Discover's ranking ribbon)
      rank: index + 1,

      gradientColors: getCategoryColors(colors, deck.categories?.sort_order),

      categoryIcon: getCategoryDecorIcon(deck.categories?.sort_order),
    });

    const builtRows = [];

    /*
     * 2 - 2 - 2 - 2...
     */
    if (layoutMode === "double") {
      // Optional leading cell (e.g. "create deck" card) occupies the first slot.
      const cells = renderLeadingItem
        ? [{ __leading: true, id: "__leading" }, ...decks.map(prepareDeck)]
        : decks.map(prepareDeck);

      for (let i = 0; i < cells.length; i += 2) {
        builtRows.push({
          type: "double",
          items: cells.slice(i, i + 2),
        });
      }

      return builtRows;
    }

    // 'horizontal': one wide card per row (community decks)
    decks.forEach((deck, index) =>
      builtRows.push({ type: "horizontal", items: [prepareDeck(deck, index)] }),
    );

    return builtRows;
  }, [decks, renderLeadingItem, layoutMode, colors]);

  const renderDoubleRow = useCallback(
    (row) => (
      <View
        style={[
          styles.deckList,
          styles.deckRow,
          {
            paddingHorizontal: responsiveSpacing.listPaddingHorizontal,

            paddingVertical: responsiveSpacing.listPaddingVertical,
          },
        ]}
      >
        {row.items.map((deck, idx) =>
          deck.__leading ? (
            <React.Fragment key="__leading">
              {/* Same cardStyle / height / margin rules as DeckCard so the
                  leading cell is pixel-identical in size to deck cards. */}
              {renderLeadingItem({
                height: DECK_CARD_VERTICAL_HEIGHT,
                style: [
                  styles.deckCardVertical,
                  { height: DECK_CARD_VERTICAL_HEIGHT },
                  row.items.length === 1
                    ? undefined
                    : idx === 0
                      ? { marginRight: responsiveSpacing.cardMargin }
                      : { marginLeft: responsiveSpacing.cardMargin },
                ],
              })}
            </React.Fragment>
          ) : (
            <DeckCard
              key={`${deck.id}_${idx}`}
              deck={deck}
              onPress={pressDeck}
              onToggleFavorite={toggleFavorite}
              isInitiallyFavorite={isFavorite(deck)}
              colors={colors}
              variant={cardVariant}
              gradientColors={deck.gradientColors}
              categoryIcon={deck.categoryIcon}
              cardStyle={styles.deckCardVertical}
              height={DECK_CARD_VERTICAL_HEIGHT}
              marginStyle={
                row.items.length === 1
                  ? undefined
                  : idx === 0
                    ? marginStyles.first
                    : marginStyles.second
              }
              iconDimensions={categoryIconDimensions}
              showPopularityBadge={showPopularityBadge}
            />
          ),
        )}

        {row.items.length === 1 && (
          <View
            style={{
              flex: 1,
              marginLeft: responsiveSpacing.cardMargin,
            }}
          />
        )}
      </View>
    ),
    [
      renderLeadingItem,
      responsiveSpacing,
      marginStyles,
      pressDeck,
      toggleFavorite,
      isFavorite,
      colors,
      cardVariant,
      DECK_CARD_VERTICAL_HEIGHT,
      categoryIconDimensions,
      showPopularityBadge,
    ],
  );

  const renderHorizontalRow = useCallback(
    (row) => (
      <View style={styles.horizontalRow}>
        {row.items.map((deck) => (
          <CommunityDeckCard
            key={deck.id}
            deck={deck}
            colors={colors}
            typography={typography}
            onPress={pressDeck}
            onToggleFavorite={toggleFavorite}
            isFavorite={isFavorite(deck)}
          />
        ))}
      </View>
    ),
    [colors, pressDeck, toggleFavorite, isFavorite],
  );

  const renderListItem = useCallback(
    ({ item: row }) => {
      if (row.type === "double") {
        return renderDoubleRow(row);
      }

      if (row.type === "horizontal") {
        return renderHorizontalRow(row);
      }

      return null;
    },
    [renderDoubleRow, renderHorizontalRow],
  );

  return (
    // Animated.FlatList behaves like FlatList; it also accepts a native
    // Animated.event as onScroll.
    <Animated.FlatList
      ref={listRef}
      data={rows}
      onScroll={onScroll}
      scrollEventThrottle={onScroll ? 16 : undefined}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      keyExtractor={(row, idx) =>
        row?.items?.length
          ? row.items.map((item) => item.id).join("_")
          : `row_${idx}`
      }
      contentContainerStyle={{
        paddingBottom: contentPaddingBottom,
        paddingTop: contentPaddingTop,
      }}
      ListHeaderComponent={ListHeaderComponent}
      removeClippedSubviews={true}
      initialNumToRender={initialNumToRender}
      maxToRenderPerBatch={4}
      windowSize={5}
      renderItem={renderListItem}
      ListEmptyComponent={
        loading ? (
          layoutMode === "horizontal" ? (
            <View style={styles.horizontalRow}>
              {[0, 1, 2, 3].map((i) => (
                <CommunityDeckSkeleton key={i} />
              ))}
            </View>
          ) : (
            <View>
              {[0, 1, 2].map((rowIndex) => (
                <View
                  key={rowIndex}
                  style={[
                    styles.deckRow,
                    {
                      paddingHorizontal: responsiveSpacing.listPaddingHorizontal,
                      paddingVertical: responsiveSpacing.listPaddingVertical,
                    },
                  ]}
                >
                  {[0, 1].map((cardIndex) => (
                    <GridDeckSkeletonCard
                      key={cardIndex}
                      variant={cardVariant}
                      ranked={Boolean(showPopularityBadge)}
                      height={DECK_CARD_VERTICAL_HEIGHT}
                      delay={rowIndex * 100 + cardIndex * 50}
                      style={
                        cardIndex === 0 ? marginStyles.first : marginStyles.second
                      }
                    />
                  ))}
                </View>
              ))}
            </View>
          )
        ) : hideEmpty ? null : (
          <View style={styles.noDecksEmpty}>
            <ListEmptyState
              icon={ICONS.deck}
              text={t("discover.noDecks", "Deste Bulunamadı")}
            />
          </View>
        )
      }
      showsVerticalScrollIndicator={false}
      onScrollBeginDrag={onScrollBeginDrag}
      onEndReached={onEndReached}
      onEndReachedThreshold={onEndReached ? 0.5 : undefined}
      ListFooterComponent={
        loadingMore ? (
          <View
            style={{
              paddingVertical: 16,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ActivityIndicator size="small" color={colors.text} />
          </View>
        ) : null
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          progressViewOffset={progressViewOffset}
          tintColor={colors.text}
          colors={[colors.buttonColor]}
        />
      }
    />
  );
};

const styles = StyleSheet.create({
  deckList: {},

  deckRow: {
    flexDirection: "row",
  },

  deckCardVertical: {
    flex: 1,
    borderRadius: 18,
    overflow: "hidden",
  },

  deckGradient: {
    flex: 1,
    borderRadius: 18,
    padding: 16,
    justifyContent: "center",
  },
  // The thin border is its own layer above the strip and under the ranking
  // ribbon: a border on the card itself is drawn over everything inside it
  // (iOS), so it cut a line across the ribbon's top.
  cardBorder: {
    ...StyleSheet.absoluteFill,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    zIndex: 15,
  },

  // bottom strip of plain list cards (counts left, heart right)
  strip: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    paddingRight: 7,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.32)",
    zIndex: 10,
  },
  stripIcon: {
    marginRight: 5,
  },
  stripText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.footnote,
    color: "#fff",
  },
  stripSpacer: {
    flex: 1,
  },
  // decks with progress: the strip's top edge is the progress bar
  stripProgressTrack: {
    position: "absolute",
    left: 0,
    right: 0,
    top: -1,
    height: 3,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
  },
  stripProgressFill: {
    height: "100%",
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: "#F98A21",
  },
  stripPercent: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.body,
    letterSpacing: -0.3,
    color: "#fff",
  },
  // a little smaller, so the number leads
  stripPercentSign: {
    fontSize: fontSizes.caption - 1,
  },
  stripFavoriteButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  // titles centred between the creator row (ends at 40) and the strip (44)
  titleAreaWithStrip: {
    paddingTop: 24,
    paddingBottom: 28,
  },

  // own decks: cards | chapters, one bold row at the top centre
  countsRow: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  countsText: {
    color: "#fff",
    fontFamily: fonts.bold,
    fontSize: 16,
    letterSpacing: -0.3,
  },
  countsDivider: {
    width: 1,
    height: 16,
    marginHorizontal: 8,
    backgroundColor: "rgba(255, 255, 255, 0.45)",
  },
  stripSharedIcon: {
    marginRight: 8,
  },

  titleArea: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  titleAreaCompact: { paddingHorizontal: 0 },
  titleCompact: { fontSize: fontSizes.subhead },
  titleHalfTop: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  titleHalfBottom: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "flex-start",
  },
  titleDivider: { width: 60, height: 2, borderRadius: 1, marginVertical: 8 },
  cardCountContainer: {
    position: "absolute",
    zIndex: 10,
  },

  cardCountTopLeft: {
    top: 8,
    left: 0,
    right: 0,
    alignItems: "center",
  },

  backgroundCategoryIcon: {
    position: "absolute",
    transform: [{ rotate: "-10deg" }],
  },

  deckProfileRow: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    zIndex: 10,
    top: 8,
    left: 8,
    right: 8,
  },

  deckProfileAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginRight: 5,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.4)",
  },

  deckProfileUsername: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
    color: "rgba(255, 255, 255, 0.8)",
  },

  // Discover place ribbon: 32 wide, 38 body (44 with an icon) + 8 forked end,
  // 12 from the right
  rankRibbon: {
    position: "absolute",
    top: 0,
    right: 12,
    width: 32,
    zIndex: 20,
  },
  rankRibbonBodyBase: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 2,
  },
  rankRibbonBody: {
    height: 38,
    alignItems: "center",
    paddingTop: 6,
  },
  // popular / liked: the tab's icon above the number
  rankRibbonBodyWithIcon: {
    height: 44,
    paddingTop: 5,
  },
  rankRibbonText: {
    fontFamily: fonts.bold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: -0.3,
  },
  rankRibbonTail: {
    flexDirection: "row",
  },
  rankTailShadowNear: {
    position: "absolute",
    top: 1,
    left: 0,
  },
  rankTailShadowFar: {
    position: "absolute",
    top: 2,
    left: 0,
  },
  rankTailLeft: {
    width: 0,
    height: 0,
    borderTopWidth: 8,
    borderRightWidth: 16,
    borderRightColor: "transparent",
  },
  rankTailRight: {
    width: 0,
    height: 0,
    borderTopWidth: 8,
    borderLeftWidth: 16,
    borderLeftColor: "transparent",
  },
  noDecksEmpty: {
    height: 200,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
    marginHorizontal: 16,
    backgroundColor: "transparent",
    flexDirection: "column",
    gap: 10,
    marginTop: 150,
  },

  horizontalRow: {
    marginHorizontal: 4,
  },
});

export default React.memo(DeckList);
