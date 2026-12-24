import { memo, useEffect, useRef } from 'react';
import { Animated, Linking, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import { Image } from '../ui/AppImage';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ORANGE_GRADIENT, WIA_IMAGES, WiaButton, WiaDeckHeader, WiaPill, useCardsText, wiaNoticeKey } from '../ui/WiaUi';
import { useSnackbarHelpers } from '../ui/Snackbar';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, lineHeights, lineHeightFor } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { addWiaCards, copyWiaOfficial } from '../../services/WiaChat';

// The messages of the Wia chat (services/WiaChat.js has the item kinds).
// Actions the screen owns come in as props:
//   onSend(text), onRetry(itemId), onNextChapter(itemId), onUpgrade()

const HELPLINE_URL = 'https://findahelpline.com';
const PREVIEW_ROWS = 3;

const RETRYABLE = new Set(['busy', 'too_fast', 'paused']);

function WiaText({ children }) {
  const { colors } = useTheme();
  if (!children) return null;
  return (
    <Text style={[styles.wiaText, { color: colors.text, lineHeight: lineHeightFor(children, 22) }]} selectable>
      {children}
    </Text>
  );
}

function Choices({ choices, onSend }) {
  const { colors } = useTheme();
  if (!choices?.length) return null;
  return (
    <View style={styles.choices}>
      {choices.map((choice) => (
        <TouchableOpacity
          key={choice}
          onPress={() => { triggerHaptic('selection'); onSend(choice); }}
          activeOpacity={0.7}
          accessibilityRole="button"
          style={[styles.choice, { borderColor: colors.progressBar }]}
        >
          <Text style={[styles.choiceText, { color: colors.text }]}>{choice}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function PersonMessage({ item, onRetry }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const offline = item.problem === 'offline';
  return (
    <View style={styles.person}>
      <View style={[styles.bubble, item.problem && styles.unsent]}>
        <Text style={[styles.bubbleText, { color: colors.text, lineHeight: lineHeightFor(item.text, lineHeights.body) }]} selectable>
          {item.text}
        </Text>
      </View>
      {item.problem ? (
        <View style={styles.problem}>
          <PhosphorIcon icon={offline ? ICONS.offline : ICONS.stop} size={offline ? 16 : 13} color={colors.muted} />
          <Text style={[styles.problemText, { color: colors.muted }]}>{t(offline ? 'wia.notSent' : 'wia.stopped')}</Text>
          <TouchableOpacity onPress={() => onRetry(item.id)} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.problemRetry, { color: colors.buttonColor }]}>{t('quiz.tryAgain', 'Tekrar dene')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

function Proposal({ item, onNextChapter, busy }) {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { showError } = useSnackbarHelpers();
  const cardsText = useCardsText();
  const { deck, cards, plan, chapterIndex, added, continued } = item.proposal;
  const chapters = plan.chapters || [];
  const hasChapters = chapters.length > 1;
  const chapterNumber = chapterIndex + 1;
  const lastChapter = chapterNumber >= chapters.length;

  const openPreview = () => {
    triggerHaptic('selection');
    navigation.navigate('WiaPreview', { itemId: item.id });
  };
  const add = async () => {
    try {
      await addWiaCards(item.id);
      triggerHaptic('success');
    } catch (e) {
      console.error('Wia cards save error:', e?.message || e);
      showError(t('wia.saveError'));
    }
  };

  const counts = [
    { icon: added ? ICONS.check : ICONS.stack, text: added ? t('wia.added', { cards: cardsText(cards.length) }) : cardsText(cards.length) },
    ...(hasChapters ? [{ icon: ICONS.chapter, text: `${chapterNumber} / ${chapters.length}` }] : []),
  ];

  return (
    <View style={[styles.proposal, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
      <TouchableOpacity onPress={added ? undefined : openPreview} disabled={added} activeOpacity={0.9}>
        <WiaDeckHeader name={deck.name} toName={deck.to_name} sortOrder={deck.category} counts={counts} />
        {hasChapters ? chapters.map((name, index) => {
          const ready = index <= chapterIndex;
          return (
            <View key={`${index}-${name}`} style={[styles.chapterRow, { borderBottomColor: colors.cardBorder }]}>
              <View style={[styles.chapterMark, { backgroundColor: ready ? colors.buttonColor : colors.progressBar }]}>
                {ready
                  ? <PhosphorIcon icon={ICONS.check} size={15} color="#FFFFFF" />
                  : <Text style={styles.chapterNumber}>{index + 1}</Text>}
              </View>
              <Text style={[styles.chapterName, { color: colors.text }]} numberOfLines={1}>{name}</Text>
            </View>
          );
        }) : null}
        {!hasChapters && !added ? cards.slice(0, PREVIEW_ROWS).map((card) => (
          <View key={card.id} style={[styles.row, { borderBottomColor: colors.cardBorder }]}>
            <Text style={[styles.rowQuestion, { color: colors.text }]} numberOfLines={1}>{card.question}</Text>
            <Text style={[styles.rowAnswer, { color: colors.muted }]} numberOfLines={1}>{card.answer}</Text>
          </View>
        )) : null}
        {!hasChapters && !added && cards.length > PREVIEW_ROWS ? (
          <View style={styles.more}>
            <Text style={[styles.moreText, { color: colors.muted }]}>{t('wia.moreCards', { cards: cardsText(cards.length - PREVIEW_ROWS) })}</Text>
            <PhosphorIcon icon={ICONS.chevronRight} size={13} color={colors.muted} />
          </View>
        ) : null}
      </TouchableOpacity>
      <View style={styles.buttons}>
        {added ? (
          <>
            <WiaButton
              outline
              style={styles.button}
              text={t('wia.openDeck')}
              onPress={() => navigation.navigate('DeckDetail', { id: item.proposal.deckId })}
            />
            {hasChapters && !lastChapter && !continued ? (
              <WiaButton
                style={styles.button}
                disabled={busy}
                text={t('wia.prepareChapter', { n: chapterNumber + 1 })}
                onPress={() => onNextChapter(item.id)}
              />
            ) : null}
          </>
        ) : (
          <>
            <WiaButton outline style={styles.button} text={t('wia.seeCards')} onPress={openPreview} />
            <WiaButton
              style={styles.button}
              loading={item.saving}
              disabled={!cards.length}
              text={hasChapters ? t('wia.addChapter', { n: chapterNumber }) : t('wia.add')}
              onPress={add}
            />
          </>
        )}
      </View>
    </View>
  );
}

function OfficialDeck({ item }) {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { showError } = useSnackbarHelpers();
  const cardsText = useCardsText();
  const { official, copiedDeckId } = item;

  const copy = async () => {
    try {
      await copyWiaOfficial(item.id);
      triggerHaptic('success');
    } catch (e) {
      console.error('Ready deck copy error:', e?.message || e);
      showError(t('wia.saveError'));
    }
  };

  const counts = copiedDeckId
    ? [{ icon: ICONS.check, text: t('wia.copied') }]
    : [
      { icon: ICONS.stack, text: cardsText(official.card_count) },
      ...(official.chapter_count ? [{ icon: ICONS.chapter, text: String(official.chapter_count) }] : []),
    ];
  return (
    <View style={[styles.proposal, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
      <WiaDeckHeader
        name={official.name}
        toName={official.to_name}
        sortOrder={official.category}
        counts={counts}
        badge={copiedDeckId ? null : t('common.official', 'Resmi')}
      />
      {!copiedDeckId && official.copy_chapters < official.chapter_count ? (
        <Text style={[styles.copyNote, { color: colors.muted }]}>{t('wia.copyPart', { n: official.copy_chapters })}</Text>
      ) : null}
      <View style={styles.buttons}>
        {copiedDeckId ? (
          <WiaButton
            outline
            style={styles.button}
            text={t('wia.openDeck')}
            onPress={() => navigation.navigate('DeckDetail', { id: copiedDeckId })}
          />
        ) : (
          <>
            <WiaButton outline style={styles.button} loading={item.saving} text={t('wia.copyReady')} onPress={copy} />
            <WiaButton style={styles.button} text={t('wia.openReady')} onPress={() => navigation.navigate('DeckDetail', { id: official.id })} />
          </>
        )}
      </View>
    </View>
  );
}

function Limit({ item, isLast, onSend, onNextChapter, onUpgrade, isPlus }) {
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const wanted = cardsText(item.wanted);
  const left = cardsText(item.left);
  const prepareText = t('wia.limitPrepare', { cards: left });
  const prepare = () => (item.chapterOf ? onNextChapter(item.chapterOf, item.left) : onSend(prepareText));
  return (
    <>
      <WiaText>{t('wia.limitText', { wanted, left })}</WiaText>
      {isLast ? (
        <View style={styles.limitButtons}>
          {item.left > 0 ? <WiaButton height={50} text={prepareText} onPress={prepare} /> : null}
          <WiaButton
            height={50}
            outline={item.left > 0}
            text={isPlus ? t('wia.buyCards') : t('wia.limitPlus', { cards: wanted })}
            onPress={onUpgrade}
          />
        </View>
      ) : null}
    </>
  );
}

function Failed({ item, isLast, onRetry }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const retry = () => onRetry(item.id);
  if (item.writing) {
    return (
      <View style={styles.center}>
        <Image source={WIA_IMAGES.still} style={styles.centerImage} contentFit="contain" />
        <Text style={[styles.centerTitle, { color: colors.text }]}>{t('wia.failedTitle')}</Text>
        <Text style={[styles.centerSub, { color: colors.muted }]}>{t('wia.failedSub')}</Text>
        {isLast ? <WiaPill icon={ICONS.retry} text={t('quiz.tryAgain', 'Tekrar dene')} onPress={retry} style={styles.centerButton} /> : null}
      </View>
    );
  }
  const notice = wiaNoticeKey(item.code);
  return (
    <>
      <WiaText>{t(notice || 'wia.answerFailed')}</WiaText>
      {isLast && (!notice || RETRYABLE.has(item.code)) ? (
        <Choices choices={[t('quiz.tryAgain', 'Tekrar dene')]} onSend={retry} />
      ) : null}
    </>
  );
}

const WiaMessage = memo(function WiaMessage({ item, isLast, busy, isPlus, onSend, onRetry, onNextChapter, onUpgrade }) {
  const { t } = useTranslation();
  if (item.from === 'person') return <PersonMessage item={item} onRetry={onRetry} />;
  const choices = isLast && !busy ? <Choices choices={item.choices} onSend={onSend} /> : null;
  switch (item.kind) {
    case 'cards':
      return (
        <>
          <WiaText>{item.text}</WiaText>
          <Proposal item={item} busy={busy} onNextChapter={onNextChapter} />
          {choices}
        </>
      );
    case 'official':
      return (
        <>
          <WiaText>{item.text}</WiaText>
          <OfficialDeck item={item} />
          {isLast && !busy && !item.copiedDeckId ? <Choices choices={[t('wia.anyway')]} onSend={onSend} /> : null}
        </>
      );
    case 'limit':
      return <Limit item={item} isLast={isLast && !busy} isPlus={isPlus} onSend={onSend} onNextChapter={onNextChapter} onUpgrade={onUpgrade} />;
    case 'crisis':
      return (
        <>
          <WiaText>{t('wia.crisis')}</WiaText>
          <Choices choices={[t('wia.crisisLink')]} onSend={() => Linking.openURL(HELPLINE_URL).catch(() => {})} />
        </>
      );
    case 'failed':
      return <Failed item={item} isLast={isLast && !busy} onRetry={onRetry} />;
    default:
      return (
        <>
          <WiaText>{item.text}</WiaText>
          {choices}
        </>
      );
  }
});
export default WiaMessage;

/** While Wia works: three dots until it is clear what to do, then the mascot and a bar. */
export function WiaPending({ pending }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  if (!pending.writing) return <TypingDots label={t('wia.busyPlaceholder')} color={colors.muted} />;
  const { done, total } = pending;
  return (
    <View style={styles.center} accessibilityLiveRegion="polite">
      <Image source={WIA_IMAGES.preparing} style={styles.centerImage} contentFit="contain" />
      <Text style={[styles.centerTitle, { color: colors.text }]}>{t('wia.preparing')}</Text>
      <View style={[styles.bar, { backgroundColor: colors.progressBar }]}>
        <LinearGradient
          colors={ORANGE_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.barFill, { width: `${Math.max(4, Math.min(100, total ? (done / total) * 100 : 0))}%` }]}
        />
      </View>
      <Text style={[styles.barText, { color: colors.muted }]}>{`${Math.min(done, total)} / ${cardsText(total)}`}</Text>
    </View>
  );
}

const DOTS = [0, 1, 2];
function TypingDots({ label, color }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(progress, { toValue: 1, duration: 1200, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [progress]);
  return (
    <View style={styles.dots} accessible accessibilityLabel={label}>
      {DOTS.map((dot) => (
        <Animated.View
          key={dot}
          style={[styles.dot, {
            backgroundColor: color,
            opacity: progress.interpolate({
              inputRange: [0, 0.15 + dot * 0.15, 0.35 + dot * 0.15, 1],
              outputRange: [0.35, 1, 0.35, 0.35],
            }),
          }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  person: { alignItems: 'flex-end' },
  bubble: {
    maxWidth: '82%',
    backgroundColor: 'rgba(249, 138, 33, 0.22)',
    borderRadius: 20,
    borderBottomRightRadius: 6,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  unsent: { opacity: 0.55 },
  bubbleText: { fontSize: fontSizes.body, fontFamily: fonts.regular },
  problem: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 9 },
  problemText: { fontSize: fontSizes.footnote, fontFamily: fonts.regular },
  problemRetry: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, marginLeft: 4 },

  wiaText: { fontSize: fontSizes.body, fontFamily: fonts.regular, marginHorizontal: 2, marginRight: 24 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  choice: { minHeight: 36, maxWidth: '100%', borderRadius: 18, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 7, justifyContent: 'center' },
  choiceText: { fontSize: fontSizes.footnote, fontFamily: fonts.medium },

  proposal: { marginTop: 14, borderRadius: 28, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: 1 },
  rowQuestion: { flexShrink: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },
  rowAnswer: { flexShrink: 1, fontSize: fontSizes.subhead, fontFamily: fonts.regular, textAlign: 'right' },
  more: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 18, paddingTop: 11 },
  moreText: { fontSize: fontSizes.footnote, fontFamily: fonts.regular },
  chapterRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 11, borderBottomWidth: 1 },
  chapterMark: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  chapterNumber: { fontSize: fontSizes.footnote, fontFamily: fonts.semibold, color: '#FFFFFF' },
  chapterName: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },
  buttons: { flexDirection: 'row', gap: 10, padding: 14 },
  button: { flex: 1 },
  copyNote: { fontSize: fontSizes.footnote, fontFamily: fonts.regular, lineHeight: lineHeights.footnote, paddingHorizontal: 18, paddingTop: 12 },
  limitButtons: { gap: 10, marginTop: 14 },

  center: { alignItems: 'center', paddingTop: 24 },
  centerImage: { width: 190, height: 190 },
  centerTitle: { fontSize: fontSizes.bodyLarge, fontFamily: fonts.semibold, marginTop: 18, textAlign: 'center' },
  centerSub: { fontSize: fontSizes.subhead, fontFamily: fonts.regular, marginTop: 6, textAlign: 'center' },
  centerButton: { alignSelf: 'center', marginTop: 18 },
  bar: { width: 200, height: 6, borderRadius: 3, marginTop: 14, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  barText: { fontSize: fontSizes.footnote, fontFamily: fonts.regular, marginTop: 10 },
  dots: { flexDirection: 'row', gap: 6, paddingHorizontal: 4, paddingVertical: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
