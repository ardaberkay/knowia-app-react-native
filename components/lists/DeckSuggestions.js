import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { Easing, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import { Image } from '../ui/AppImage';
import PhosphorIcon from '../ui/PhosphorIcon';
import CategoryGrid, { CATEGORY_GRID_SIDE } from '../ui/CategoryGrid';
import CreateButton from '../tools/CreateButton';
import { FormRow, FormRows } from '../layout/FormField';
import SuggestionSettingsModal, { useLanguageNames } from '../modals/SuggestionSettingsModal';
import DeckCard, { useFeaturedDeckCardSize } from '../ui/DeckUi';
import { GridDeckSkeletonCard } from '../skeleton/DeckSkeleton';
import { SectionHead } from './DeckRow';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { ICONS, getCategoryIcon } from '../../theme/icons';
import { fontSizes, fonts, lineHeights, typography } from '../../theme/typography';
import { spacing } from '../../theme/layout';
import { triggerHaptic } from '../../lib/hapticManager';
import { qk, queryClient } from '../../lib/queryClient';
import { addFavoriteDeck } from '../../services/FavoriteService';
import {
  dropCachedSuggestion, getDeckSuggestions, peekDeckSuggestions, saveSuggestionSettings, skipDeckSuggestion,
} from '../../services/SuggestionService';

const TOPIC_ICON = 26;
const TOPIC_OVERLAP = 7;
const MAX_TOPIC_ICONS = 3;
const BUTTON = 56;
const STACK = 3; // cards on show, the ones behind the first tilted
const LIKE = 1;
const SKIP = -1;
const SWIPE_DISTANCE = 80;
const SWIPE_SPEED = 600;
const SETTLE = { duration: 240, easing: Easing.out(Easing.cubic) };
const LEAVE = { duration: 260, easing: Easing.out(Easing.quad) };
const DEPTHS = [0, 1, 2, 3];
const TILT = [0, -6, 7, 7];
const SCALE = [1, 0.98, 0.95, 0.9];
const DROP = [0, 4, 10, 10];

/**
 * One deck of the stack. depth: 0 = on top. leaving: LIKE / SKIP once it was
 * swiped or its button pressed; it flies out and calls onGone.
 */
const StackCard = memo(function StackCard({ deck, depth, leaving, width, height, screenWidth, colors, onPress, onSwipe, onGone }) {
  const x = useSharedValue(0);
  const place = useSharedValue(depth + (depth === 0 ? 0 : 1));
  const gradientColors = getCategoryColors(colors, deck.categories?.sort_order);

  useEffect(() => {
    place.value = withTiming(depth, SETTLE);
  }, [depth, place]);

  useEffect(() => {
    if (!leaving) return;
    x.value = withTiming(leaving * screenWidth * 1.2, LEAVE, () => runOnJS(onGone)(deck.id));
  }, [leaving, deck.id, onGone, screenWidth, x]);

  const pan = useMemo(() => Gesture.Pan()
    .enabled(depth === 0 && !leaving)
    .activeOffsetX([-10, 10])
    .failOffsetY([-12, 12])
    .onUpdate((e) => { x.value = e.translationX; })
    .onEnd((e) => {
      const far = Math.abs(e.translationX) > SWIPE_DISTANCE;
      const fast = Math.abs(e.velocityX) > SWIPE_SPEED && e.velocityX * e.translationX > 0;
      if (far || fast) {
        const direction = e.translationX > 0 ? LIKE : SKIP;
        x.value = withTiming(direction * screenWidth * 1.2, LEAVE);
        runOnJS(onSwipe)(deck.id, direction);
      } else {
        x.value = withSpring(0, { damping: 18, stiffness: 180 });
      }
    }), [deck.id, depth, leaving, onSwipe, screenWidth, x]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: interpolate(place.value, [2, 3], [1, 0], 'clamp'),
    transform: [
      { translateX: x.value },
      { translateY: interpolate(place.value, DEPTHS, DROP, 'clamp') },
      { rotate: `${interpolate(place.value, DEPTHS, TILT, 'clamp') + (x.value / screenWidth) * 14}deg` },
      { scale: interpolate(place.value, DEPTHS, SCALE, 'clamp') },
    ],
  }));
  // Behind the first card only the colour shows, not half of a name.
  const coverStyle = useAnimatedStyle(() => ({ opacity: interpolate(place.value, [0, 1], [0, 1], 'clamp') }));

  return (
    <GestureDetector gesture={pan}>
      <Reanimated.View
        pointerEvents={depth === 0 && !leaving ? 'auto' : 'none'}
        accessibilityElementsHidden={depth > 0}
        importantForAccessibility={depth > 0 ? 'no-hide-descendants' : 'auto'}
        style={[styles.stackCard, { width, height, zIndex: leaving ? STACK + 1 : STACK - depth }, cardStyle]}
      >
        <DeckCard
          deck={deck}
          colors={colors}
          typography={typography}
          variant="featured"
          width={width}
          height={height}
          onPress={onPress}
          showChapters
        />
        <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.card, coverStyle]}>
          <LinearGradient colors={gradientColors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        </Reanimated.View>
      </Reanimated.View>
    </GestureDetector>
  );
});

const RoundButton = ({ icon, color, label, onPress }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [styles.round, pressed && styles.pressed]}
  >
    <PhosphorIcon icon={icon} size={26} color={color} />
  </Pressable>
);

/** Topics of the decks on Home's "Çalıştığım Desteler", latest first. From the cache, no request. */
const studiedTopics = (userId) => {
  const studied = queryClient.getQueryData(qk.homeDecks(userId, 'inProgressDecks'))?.decks || [];
  return [...new Set(studied.map((deck) => deck.categories?.sort_order).filter(Boolean))];
};

/** The topics as small overlapping category icons ("+2" for the rest); a plus without any. */
const TopicIcons = memo(function TopicIcons({ topics }) {
  const { colors } = useTheme();
  const shown = topics.slice(0, MAX_TOPIC_ICONS);
  const more = topics.length - shown.length;
  const ring = { backgroundColor: colors.background }; // parts the overlapping icons
  return (
    <View style={styles.topicIcons}>
      {shown.map((topic) => (
        <View key={topic} style={[styles.topicRing, ring]}>
          <LinearGradient colors={getCategoryColors(colors, topic)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.topicIcon}>
            <PhosphorIcon icon={getCategoryIcon(topic)} size={15} color="#fff" />
          </LinearGradient>
        </View>
      ))}
      {more > 0 || !shown.length ? (
        <View style={[styles.topicRing, ring]}>
          <View style={[styles.topicIcon, styles.topicMore]}>
            {more > 0
              ? <Text style={[styles.topicCount, { color: colors.text }]} maxFontSizeMultiplier={1}>{`+${more}`}</Text>
              : <PhosphorIcon icon={ICONS.add} size={14} color={colors.text} />}
          </View>
        </View>
      ) : null}
    </View>
  );
});

/**
 * "Sana Özel" on Keşfet: today's decks as a stack. Right or the heart adds the
 * deck to the favourites, left or ✕ leaves it out for a while, a tap opens it.
 * Without decks it asks for topics or languages. ref: { refresh() }.
 */
const DeckSuggestions = forwardRef(function DeckSuggestions({ userId, onPressDeck, onLiked }, ref) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { width: screenWidth } = useWindowDimensions();
  const [data, setData] = useState(() => peekDeckSuggestions(userId));
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState({}); // deck id → LIKE / SKIP, while it flies out
  const [topics, setTopics] = useState([]);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(null); // null | 'all' | 'languages'
  const answered = useRef(new Set()); // swiped in this session: never back from a slower answer
  const { names } = useLanguageNames(data?.language_ids);
  // Without picked topics the decks follow what the person studies: show those.
  const activeTopics = useMemo(() => (data?.topics?.length ? data.topics : studiedTopics(userId)), [data, userId]);

  const show = useCallback((next) => setData({
    ...next,
    decks: (next.decks || []).filter((d) => !answered.current.has(d.id)),
  }), []);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      show(await getDeckSuggestions(userId));
      setFailed(false);
    } catch (error) {
      console.error('Error loading suggestions:', error);
      setFailed(true);
    }
  }, [show, userId]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useImperativeHandle(ref, () => ({ refresh: load }), [load]);

  const answerDeck = useCallback(async (deckId, direction) => {
    if (answered.current.has(deckId)) return;
    answered.current.add(deckId);
    triggerHaptic(direction === LIKE ? 'medium' : 'light');
    setLeaving((prev) => ({ ...prev, [deckId]: direction }));
    dropCachedSuggestion(userId, deckId);
    try {
      if (direction === LIKE) {
        await addFavoriteDeck(userId, deckId);
        onLiked?.(deckId);
      } else {
        await skipDeckSuggestion(deckId);
      }
    } catch (error) {
      console.error('Error answering a suggestion:', error);
      answered.current.delete(deckId); // not saved: it comes back with the next answer
    }
  }, [onLiked, userId]);

  // The finger lifting after a swipe is not a tap.
  const openDeck = useCallback((deck) => { if (!answered.current.has(deck.id)) onPressDeck(deck); }, [onPressDeck]);

  const handleGone = useCallback((deckId) => {
    setData((prev) => prev && ({ ...prev, decks: prev.decks.filter((d) => d.id !== deckId) }));
    setLeaving(({ [deckId]: _gone, ...rest }) => rest);
  }, []);

  const save = async (values) => {
    setSettings(null);
    if (values.topics === null && values.languageIds === null) return;
    setSaving(true);
    try {
      show(await saveSuggestionSettings(userId, values));
    } catch (error) {
      console.error('Error saving suggestion settings:', error);
    } finally {
      setSaving(false);
    }
  };

  const { width: cardWidth, height: cardHeight } = useFeaturedDeckCardSize();
  const decks = data?.decks || [];
  const waiting = decks.filter((d) => !leaving[d.id]);
  const onShow = [...decks.filter((d) => leaving[d.id]), ...waiting.slice(0, STACK)];
  const top = waiting[0];
  const status = data?.status === 'ready' && !decks.length ? 'done' : data?.status;

  const renderStack = () => (
    <View style={styles.stackRow}>
      <RoundButton icon={ICONS.close} color={colors.text} label={t('discover.notForMe', 'Bana göre değil')} onPress={() => top && answerDeck(top.id, SKIP)} />
      <View style={[styles.stack, { width: cardWidth, height: cardHeight }]}>
        {data && !saving ? onShow.map((deck) => (
          <StackCard
            key={deck.id}
            deck={deck}
            depth={leaving[deck.id] ? 0 : waiting.indexOf(deck)}
            leaving={leaving[deck.id]}
            width={cardWidth}
            height={cardHeight}
            screenWidth={screenWidth}
            colors={colors}
            onPress={openDeck}
            onSwipe={answerDeck}
            onGone={handleGone}
          />
        )) : <GridDeckSkeletonCard variant="favorite" height={cardHeight} style={[styles.card, { width: cardWidth }]} />}
      </View>
      <RoundButton icon={ICONS.favorite} color={colors.buttonColor} label={t('cardDetail.addFavorite', 'Favorilere Ekle')} onPress={() => top && answerDeck(top.id, LIKE)} />
    </View>
  );

  const renderTopics = () => (
    <View style={styles.ask}>
      <Text style={[styles.askText, { color: colors.muted }]}>{t('discover.pickTopics', 'Birkaç konu seç, sana deste önerelim.')}</Text>
      <CategoryGrid
        selected={topics}
        onPress={(sortOrder) => setTopics((prev) => (prev.includes(sortOrder) ? prev.filter((c) => c !== sortOrder) : [...prev, sortOrder]))}
        multiple
        style={styles.topics}
      />
      <View style={[styles.askButton, !topics.length && styles.disabled]}>
        <CreateButton
          text={t('discover.showSuggestions', 'Önerileri göster')}
          disabled={!topics.length || saving}
          onPress={() => { triggerHaptic('medium'); save({ topics, languageIds: null }); }}
        />
      </View>
    </View>
  );

  const renderLanguages = () => (
    <View style={styles.ask}>
      <Text style={[styles.askText, { color: colors.text }]}>{t('discover.askLanguages', 'Öneriler hangi dillerde olsun?')}</Text>
      <FormRows style={styles.askRows}>
        <FormRow icon={ICONS.language} label={t('discover.languages', 'Öneri dilleri')} value={names} onPress={() => setSettings('languages')} />
      </FormRows>
    </View>
  );

  const renderDone = () => (
    <View style={styles.done}>
      <Image source={require('../../assets/images/mascot/wave.webp')} style={styles.mascot} contentFit="contain" />
      <Text style={[styles.doneTitle, { color: colors.text }]}>{t('discover.doneTitle', 'Bugünlük bu kadar')}</Text>
      <Text style={[styles.doneText, { color: colors.muted }]}>{t('discover.doneText', 'Yeni öneriler yarın burada olacak.')}</Text>
    </View>
  );

  // Nothing to show and no way to ask (offline, first visit): leave it out.
  if (!data && failed) return null;

  return (
    <View style={styles.section}>
      <SectionHead
        title={t('discover.forYou', 'Sana Özel')}
        right={data && status !== 'ask_topics' ? (
          <Pressable
            onPress={() => { triggerHaptic('light'); setSettings('all'); }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`${t('discover.forYou', 'Sana Özel')}, ${t('discover.topics', 'Konular')}`}
            style={({ pressed }) => pressed && styles.pressed}
          >
            <TopicIcons topics={activeTopics} />
          </Pressable>
        ) : null}
      />
      {saving ? renderStack()
        : status === 'ask_topics' ? renderTopics()
          : status === 'ask_languages' ? renderLanguages()
            : status === 'done' ? renderDone()
              : renderStack()}
      <SuggestionSettingsModal
        visible={settings !== null}
        onlyLanguages={settings === 'languages'}
        onClose={() => setSettings(null)}
        topics={activeTopics}
        languageIds={data?.language_ids}
        languageOptions={data?.language_options}
        onSave={save}
      />
    </View>
  );
});

export default DeckSuggestions;

const styles = StyleSheet.create({
  section: { marginBottom: 36 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.4 },

  // As high as the title beside it, so the row keeps its height.
  topicIcons: { flexDirection: 'row', marginVertical: -4, marginRight: -2, paddingLeft: TOPIC_OVERLAP },
  topicRing: { padding: 2, borderRadius: TOPIC_ICON / 2 + 2, marginLeft: -TOPIC_OVERLAP },
  topicIcon: { width: TOPIC_ICON, height: TOPIC_ICON, borderRadius: TOPIC_ICON / 2, alignItems: 'center', justifyContent: 'center' },
  topicMore: { backgroundColor: '#3A3A3A' },
  topicCount: { fontSize: fontSizes.caption, fontFamily: fonts.semibold },

  stackRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingHorizontal: spacing.lg, paddingTop: 16, paddingBottom: 14 },
  stack: { zIndex: 1 }, // a card on its way out passes over the buttons
  stackCard: { position: 'absolute', left: 0, top: 0 },
  card: { borderRadius: 18, overflow: 'hidden' },
  round: { width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.08)' },

  ask: { paddingHorizontal: spacing.lg },
  askText: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.regular, marginBottom: 14 },
  topics: { width: 'auto', alignSelf: 'stretch', marginHorizontal: CATEGORY_GRID_SIDE - spacing.lg },
  askButton: { flexDirection: 'row', marginTop: 20 },
  askRows: { alignSelf: 'center', borderWidth: 0 },

  done: { alignItems: 'center', paddingHorizontal: 32, paddingBottom: 6 },
  mascot: { width: 140, height: 140 },
  doneTitle: { fontSize: fontSizes.title3, fontFamily: fonts.semibold, textAlign: 'center', marginTop: 10 },
  doneText: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.regular, textAlign: 'center', marginTop: 4 },
});
