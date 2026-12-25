import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Keyboard, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Text, TextInput } from '../../components/ui/AppText';
import { Image } from '../../components/ui/AppImage';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import TopGlow from '../../components/ui/TopGlow';
import { useBottomBarHeight, useTabScrollToTop } from '../../components/ui/TabBarInset';
import { ORANGE_GRADIENT, WIA_IMAGES, WiaPill, useCardsText, useRenewalDay } from '../../components/ui/WiaUi';
import WiaMessage, { WiaPending } from '../../components/lists/WiaMessages';
import { WiaConsentSheet, WiaDeckSheet, WiaUpgradeSheet } from '../../components/modals/WiaSheets';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { ICONS, TAB_ICONS } from '../../theme/icons';
import { SCREEN_TITLE_HEIGHT, spacing } from '../../theme/layout';
import { fontSizes, fonts, lineHeights, textStyles } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { queryClient } from '../../lib/queryClient';
import { getWiaExamples, hasWiaConsent, saveWiaConsent, useWiaStatus } from '../../services/WiaService';
import {
  clearWiaChat, prepareNextChapter, retryWia, sendToWia, showWiaExample, stopWia, useWiaChat,
} from '../../services/WiaChat';

const MAX_MESSAGE = 500; // the server cuts there too
const WAVE_MS = 4600; // the waving clip, played once
const IDEA_CARDS = 10; // cards the suggestion for the user's own deck asks for
const HERO_HEIGHT = 172;
const HERO_MIN_HEIGHT = 104; // small phones and long texts: the promo stays in view
const HERO_TOP = 12;

// Wia waves only the first time the page is seen after the app starts.
let hasWaved = false;

const FOLLOW_MS = 600;
const IS_IOS = Platform.OS === 'ios';

/** How far the keyboard reaches into `rootRef`'s view (0 when closed). */
function useKeyboardOverlap(rootRef) {
  const [overlap, setOverlap] = useState(0);
  useEffect(() => {
    const update = (e) => {
      const keyboardTop = e.endCoordinates.screenY;
      rootRef.current?.measureInWindow((x, y, width, height) => {
        // iOS: the page moves together with the keyboard
        if (IS_IOS) Keyboard.scheduleLayoutAnimation(e);
        setOverlap(Math.max(0, y + height - keyboardTop));
      });
    };
    const hide = (e) => {
      if (IS_IOS) Keyboard.scheduleLayoutAnimation(e);
      setOverlap(0);
    };
    const subs = [
      Keyboard.addListener(IS_IOS ? 'keyboardWillShow' : 'keyboardDidShow', update),
      Keyboard.addListener(IS_IOS ? 'keyboardWillHide' : 'keyboardDidHide', hide),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, [rootRef]);
  return overlap;
}

// The user's deck changed last, from the Library list if it was loaded.
const latestOwnDeck = (userId) => {
  const [, data] = queryClient.getQueriesData({ queryKey: ['myDecks', userId] }).find(([, value]) => value) || [];
  const first = data?.pages?.[0] ?? data;
  const decks = Array.isArray(first) ? first : first?.decks;
  return decks?.find((deck) => deck?.name && !deck.is_shared) || null;
};

function WiaHero({ height }) {
  const [waving, setWaving] = useState(false);
  useFocusEffect(useCallback(() => {
    if (hasWaved) return undefined;
    hasWaved = true;
    setWaving(true);
    const timer = setTimeout(() => setWaving(false), WAVE_MS);
    return () => { clearTimeout(timer); setWaving(false); };
  }, []));
  // The still picture is the clip's last frame and stays underneath, so
  // nothing blinks when the clip is taken away.
  return (
    <View style={[styles.heroImage, { height }]}>
      <Image source={WIA_IMAGES.still} style={[StyleSheet.absoluteFill, waving && styles.hidden]} contentFit="contain" />
      {waving ? <Image source={WIA_IMAGES.wave} style={StyleSheet.absoluteFill} contentFit="contain" /> : null}
    </View>
  );
}

function Suggestion({ icon, text, onPress }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      onPress={() => { triggerHaptic('selection'); onPress(); }}
      activeOpacity={0.7}
      accessibilityRole="button"
      style={[styles.suggestion, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}
    >
      <PhosphorIcon icon={icon} size={20} color={colors.buttonColor} />
      <Text style={[styles.suggestionText, { color: colors.text }]} numberOfLines={2}>{text}</Text>
    </TouchableOpacity>
  );
}

function Banner({ title, sub, button, icon, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.9} accessibilityRole="button" style={styles.bannerShape}>
      <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.banner}>
        <View style={styles.bannerText}>
          <Text style={styles.bannerTitle} numberOfLines={2}>{title}</Text>
          <Text style={styles.bannerSub} numberOfLines={2}>{sub}</Text>
        </View>
        <WiaPill onOrange icon={icon} text={button} onPress={onPress} style={styles.bannerButton} />
      </LinearGradient>
    </TouchableOpacity>
  );
}

/** The page before a chat starts: greeting, three things to tap, promo. */
function Welcome({ status, userId, height, onSend, onUpgrade }) {
  const [textsHeight, setTextsHeight] = useState(0);
  const heroHeight = height && textsHeight
    ? Math.max(HERO_MIN_HEIGHT, Math.min(HERO_HEIGHT, height - textsHeight - HERO_TOP - spacing.lg))
    : HERO_HEIGHT;
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const cardsText = useCardsText();
  const { is_plus: isPlus, cards_left: left, free_cards: freeCards, weekly_cards: weeklyCards } = status;
  const renewalDay = useRenewalDay(status.renews_at);
  const { data: examples = [] } = useQuery({
    queryKey: ['wiaExamples', i18n.language],
    queryFn: () => getWiaExamples(i18n.language).catch(() => []),
  });

  let title;
  let sub;
  if (left > 0) {
    if (isPlus) { title = t('wia.plusHello'); sub = t('wia.plusLeft', { cards: cardsText(left) }); }
    else if (left >= freeCards) { title = t('wia.hello'); sub = t('wia.helloSub', { cards: cardsText(freeCards) }); }
    else { title = t('wia.again'); sub = t('wia.freeLeft', { cards: cardsText(left) }); }
  } else if (isPlus) {
    title = t('wia.weekOut');
    sub = t('wia.weekOutSub', { day: renewalDay, cards: cardsText(weeklyCards) });
  } else {
    title = t('wia.freeOut');
    sub = t('wia.freeOutSub');
  }

  let suggestions;
  if (left > 0) {
    const ownDeck = latestOwnDeck(userId);
    const ideas = [
      ...examples.map((example) => ({
        icon: example.icon ? { name: example.icon, weight: 'bold' } : ICONS.wia,
        text: example.title,
        onPress: () => showWiaExample(example),
      })),
      ...[['wia.ideaLanguage', 'translate'], ['wia.ideaHistory', 'bank'], ['wia.ideaScience', 'atom']].map(([key, name]) => ({
        icon: { name, weight: 'bold' },
        text: t(key, { cards: cardsText(IDEA_CARDS) }),
        onPress: () => onSend(t(key, { cards: cardsText(IDEA_CARDS) })),
      })),
    ].slice(0, ownDeck ? 2 : 3);
    const own = ownDeck ? t('wia.ideaOwnDeck', { deck: ownDeck.name, cards: cardsText(Math.min(IDEA_CARDS, left)) }) : null;
    suggestions = own ? [{ icon: ICONS.add, text: own, onPress: () => onSend(own) }, ...ideas] : ideas;
  } else {
    suggestions = [
      {
        icon: { name: TAB_ICONS.Library, weight: 'bold' },
        text: t('wia.doReady'),
        onPress: () => navigation.navigate('CategoryDeckList', {
          category: 'defaultDecks', title: t('home.defaultDecks', 'Hazır Desteler'), decks: [], favoriteDecks: [],
        }),
      },
      { icon: ICONS.edit, text: t('wia.doManual'), onPress: () => navigation.navigate('CreateDeck') },
      { icon: { name: 'cards', weight: 'bold' }, text: t('wia.doStudy'), onPress: () => navigation.navigate('Library') },
    ];
  }

  return (
    <View>
      <WiaHero height={heroHeight} />
      <View onLayout={(e) => setTextsHeight(Math.ceil(e.nativeEvent.layout.height))}>
        <Text style={[styles.heroTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.heroSub, { color: colors.muted }]}>{sub}</Text>
        <View style={styles.suggestions}>
          {suggestions.map((suggestion) => <Suggestion key={suggestion.text} {...suggestion} />)}
        </View>
        {!isPlus ? (
          <Banner title={t('wia.bannerTitle')} sub={t('wia.bannerSub')} button={t('wia.subscribe')} icon={ICONS.plus} onPress={onUpgrade} />
        ) : left <= 0 ? (
          <Banner title={t('wia.waitTitle')} sub={t('wia.waitSub')} button={t('wia.buyCards')} icon={ICONS.deck} onPress={onUpgrade} />
        ) : null}
      </View>
    </View>
  );
}

function Header({ status, showNew, onNew, onUpgrade }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const { is_plus: isPlus, cards_left: left } = status;
  const canUpgrade = !isPlus || left <= 0;
  return (
    <View style={styles.header}>
      <Text style={[textStyles.screenTitle, { color: colors.text }]}>{t('wia.title')}</Text>
      <View style={styles.headerRight}>
        <TouchableOpacity
          onPress={() => { triggerHaptic('light'); onUpgrade(); }}
          disabled={!canUpgrade}
          activeOpacity={0.8}
          accessibilityRole={canUpgrade ? 'button' : 'text'}
          style={[styles.pill, styles.countPill, { backgroundColor: colors.iconBackground }]}
        >
          <View style={styles.count}>
            <PhosphorIcon icon={ICONS.deck} size={16} color={colors.buttonColor} />
            <Text style={[styles.pillText, { color: colors.text }]}>{cardsText(left)}</Text>
          </View>
          {!isPlus ? (
            <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.plusPart}>
              <Text style={styles.plusText}>{t('wia.plus')}</Text>
            </LinearGradient>
          ) : null}
        </TouchableOpacity>
        {showNew ? (
          <TouchableOpacity
            onPress={onNew}
            activeOpacity={0.7}
            accessibilityRole="button"
            style={[styles.pill, styles.newPill, { backgroundColor: colors.iconBackground }]}
          >
            <PhosphorIcon icon={ICONS.add} size={14} color={colors.text} />
            <Text style={[styles.pillText, { color: colors.text }]}>{t('wia.new')}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

/** Wia tab: ask for cards in your own words, look at them, add them to a deck. */
export default function WiaScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const barHeight = useBottomBarHeight();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const status = useWiaStatus();
  const { items, pending } = useWiaChat(userId);
  const [text, setText] = useState('');
  const [viewHeight, setViewHeight] = useState(0); // without the keyboard
  const rootRef = useRef(null);
  const scrollRef = useRef(null);
  const consentRef = useRef(null);
  const upgradeRef = useRef(null);
  const deckRef = useRef(null);
  const [deckItemId, setDeckItemId] = useState(null); // the message whose deck is being chosen
  const consentedRef = useRef(false);
  const afterConsentRef = useRef(null);
  const overlap = useKeyboardOverlap(rootRef);
  const chatting = items.length > 0 || Boolean(pending);
  const busy = Boolean(pending);

  useTabScrollToTop(scrollRef);

  // The allowance can change elsewhere (Monday, another device).
  const { refresh } = status;
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  // Keep the newest message in view.
  const lastId = items[items.length - 1]?.id;
  // The chat can grow more than once for one message (a button that comes back
  // above it), so every size change right after it counts.
  const followUntilRef = useRef(0);
  useLayoutEffect(() => { followUntilRef.current = chatting ? Date.now() + FOLLOW_MS : 0; }, [chatting, lastId, busy, pending?.writing]);
  const handleContentSize = useCallback(() => {
    if (Date.now() < followUntilRef.current) scrollRef.current?.scrollToEnd({ animated: true });
  }, []);
  useEffect(() => {
    if (overlap > 0) requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, [overlap]);

  const openUpgrade = useCallback(() => {
    Keyboard.dismiss();
    upgradeRef.current?.present();
  }, []);

  const pickDeck = useCallback((itemId) => {
    triggerHaptic('selection');
    Keyboard.dismiss();
    setDeckItemId(itemId);
    deckRef.current?.present();
  }, []);

  // Runs an action that sends something, after the one-time consent and only
  // while there are cards left.
  const withConsent = useCallback(async (action) => {
    if (busy) return;
    if (status.cards_left <= 0) { openUpgrade(); return; }
    if (!consentedRef.current && !(await hasWiaConsent(userId))) {
      afterConsentRef.current = action;
      Keyboard.dismiss();
      consentRef.current?.present();
      return;
    }
    consentedRef.current = true;
    if (await action() === 'no_cards') openUpgrade();
  }, [busy, openUpgrade, status.cards_left, userId]);
  const acceptConsent = useCallback(async () => {
    consentedRef.current = true;
    await saveWiaConsent(userId);
    const action = afterConsentRef.current;
    afterConsentRef.current = null;
    if (action && await action() === 'no_cards') openUpgrade();
  }, [openUpgrade, userId]);

  const send = useCallback((message) => withConsent(() => sendToWia(message)), [withConsent]);
  const retry = useCallback((itemId) => withConsent(() => retryWia(itemId)), [withConsent]);
  const nextChapter = useCallback((itemId, cardsLeft) => withConsent(() => prepareNextChapter(itemId, cardsLeft)), [withConsent]);

  const canSend = Boolean(text.trim()) && !busy;
  const sendTyped = () => {
    if (!canSend) return;
    const message = text.trim();
    triggerHaptic('light');
    withConsent(async () => {
      setText('');
      const code = await sendToWia(message);
      if (code === 'no_cards') setText(message); // nothing typed gets lost
      return code;
    });
  };

  const startNew = () => {
    triggerHaptic('selection');
    const notAdded = items.some((item) => item.kind === 'cards' && !item.proposal.added);
    if (!notAdded) { clearWiaChat(); return; }
    Alert.alert(t('wia.newTitle'), t('wia.newMessage'), [
      { text: t('common.cancel', 'İptal'), style: 'cancel' },
      { text: t('wia.new'), style: 'destructive', onPress: clearWiaChat },
    ]);
  };

  const placeholder = busy ? t('wia.busyPlaceholder') : t(chatting ? 'wia.placeholderChat' : 'wia.placeholder');
  const bottom = useMemo(() => (overlap > 0 ? overlap + spacing.sm : barHeight + spacing.sm), [barHeight, overlap]);

  return (
    <View ref={rootRef} collapsable={false} style={[styles.root, { backgroundColor: colors.background }]}>
      {!chatting ? <TopGlow id="wiaGlow" color={colors.buttonColor} strength={0.2} height={insets.top + 370} /> : null}
      <View style={{ paddingTop: insets.top }}>
        <Header status={status} showNew={items.length > 0 && !busy} onNew={startNew} onUpgrade={openUpgrade} />
      </View>
      <ScrollView
        ref={scrollRef}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={IS_IOS ? 'interactive' : 'on-drag'}
        showsVerticalScrollIndicator={false}
        onLayout={(e) => { if (!overlap) setViewHeight(Math.floor(e.nativeEvent.layout.height)); }}
        onContentSizeChange={handleContentSize}
      >
        {chatting ? (
          <View style={styles.messages}>
            {items.map((item, index) => (
              <View key={item.id}>
                <WiaMessage
                  item={item}
                  isLast={index === items.length - 1}
                  busy={busy}
                  isPlus={status.is_plus}
                  onSend={send}
                  onRetry={retry}
                  onNextChapter={nextChapter}
                  onPickDeck={pickDeck}
                  onUpgrade={openUpgrade}
                />
              </View>
            ))}
            {pending
              ? <WiaPending pending={pending} />
              : <Text style={[styles.note, { color: colors.muted }]}>{t('wia.aiNote')}</Text>}
          </View>
        ) : (
          <Welcome status={status} userId={userId} height={viewHeight} onSend={send} onUpgrade={openUpgrade} />
        )}
      </ScrollView>

      <View style={[styles.composerArea, { paddingBottom: bottom }]}>
        <View style={[styles.composer, { backgroundColor: colors.cardBackground, borderColor: colors.progressBar }]}>
          <TextInput
            style={[styles.input, { color: colors.text }]}
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            maxLength={MAX_MESSAGE}
            multiline
            editable={!busy}
            accessibilityLabel={placeholder}
          />
          <TouchableOpacity
            onPress={busy ? () => { triggerHaptic('light'); stopWia(); } : sendTyped}
            disabled={!busy && !canSend}
            activeOpacity={0.8}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t(busy ? 'wia.stop' : 'wia.send')}
            style={[styles.send, { backgroundColor: busy || canSend ? colors.buttonColor : colors.progressBar }]}
          >
            <PhosphorIcon icon={busy ? ICONS.stop : ICONS.send} size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <WiaConsentSheet sheetRef={consentRef} onAccept={acceptConsent} />
      <WiaUpgradeSheet sheetRef={upgradeRef} />
      <WiaDeckSheet sheetRef={deckRef} itemId={deckItemId} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  hidden: { opacity: 0 },
  header: {
    height: SCREEN_TITLE_HEIGHT,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pill: { height: 36, borderRadius: 18, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  countPill: {},
  count: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 13, paddingRight: 11 },
  pillText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold },
  plusPart: { height: 36, justifyContent: 'center', paddingLeft: 11, paddingRight: 13 },
  plusText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, color: '#FFFFFF' },
  newPill: { gap: 6, paddingHorizontal: 13 },

  content: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  messages: { gap: 16, paddingTop: 14 },

  heroImage: { aspectRatio: 355 / 440, alignSelf: 'center', marginTop: HERO_TOP },
  heroTitle: { fontSize: fontSizes.title2, lineHeight: lineHeights.title2, fontFamily: fonts.semibold, textAlign: 'center', marginTop: 12 },
  heroSub: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.regular, textAlign: 'center', marginTop: 4 },
  suggestions: { gap: 8, marginTop: 22 },
  suggestion: {
    minHeight: 50,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  suggestionText: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.regular },
  bannerShape: { marginTop: 14, borderRadius: 24, overflow: 'hidden' },
  banner: { minHeight: 78, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 20, paddingRight: 14, paddingVertical: 12 },
  bannerText: { flex: 1 },
  bannerTitle: { fontSize: fontSizes.bodyLarge, lineHeight: 22, fontFamily: fonts.semibold, color: '#FFFFFF' },
  bannerSub: { fontSize: fontSizes.footnote, lineHeight: 17, fontFamily: fonts.regular, color: '#FFFFFF', marginTop: 2 },
  bannerButton: { alignSelf: 'center' },

  composerArea: { paddingHorizontal: 12, paddingTop: spacing.sm },
  composer: { minHeight: 52, borderRadius: 26, borderWidth: 1, flexDirection: 'row', alignItems: 'flex-end', paddingLeft: 18, paddingRight: 6 },
  input: { flex: 1, maxHeight: 132, fontSize: fontSizes.body, fontFamily: fonts.regular, paddingTop: 15, paddingBottom: 15, paddingRight: 10, textAlignVertical: 'center' },
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  note: { fontSize: fontSizes.caption, fontFamily: fonts.regular, marginHorizontal: 2 },
});
