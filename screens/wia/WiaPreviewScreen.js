import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { useCardsText } from '../../components/ui/WiaUi';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import CreateButton from '../../components/tools/CreateButton';
import CardDetailSheet from '../../components/layout/CardDetailView';
import ReportModal from '../../components/modals/ReportModal';
import { WiaDeckSheet } from '../../components/modals/WiaSheets';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { getCategoryColors, STUDY_CORNER_LIGHT } from '../../theme/colors';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, lineHeights, lineHeightFor } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { isSpeechAvailable, useSpeakText } from '../../lib/speech';
import { reportWiaCard, wiaDeckChoices } from '../../services/WiaService';
import { addWiaCards, removeWiaCard, restoreWiaCard, useWiaItem } from '../../services/WiaChat';

const SIDE = 36; // the neighbouring cards look in from the sides
const GAP = 12;
const MAX_CARD_HEIGHT = 456;
const FADE_HEIGHT = 116;
const UNDO_MS = 5000;
const ROW_HEIGHT = 142; // in the list
// Around the text of a card: the speaker is in the top corner.
const CARD_TOP = 56;
const CARD_BOTTOM = 24;

const keyOf = (card) => card.id;

/** Reads the card's question aloud; tapping again stops. showStop: with a stop sign meanwhile, as in the card lists. */
function SpeakButton({ card, speaking, showStop = false, onSpeak, size, color, style }) {
  const { t } = useTranslation();
  if (!isSpeechAvailable) return null;
  return (
    <TouchableOpacity
      onPress={() => { triggerHaptic('light'); onSpeak(card); }}
      activeOpacity={0.7}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={speaking ? t('cardDetail.stopReading', 'Okumayı durdur') : t('cardDetail.readQuestion', 'Soruyu sesli oku')}
      style={style}
    >
      <PhosphorIcon icon={speaking && showStop ? ICONS.stopSpeak : ICONS.speak} size={size} color={color} />
    </TouchableOpacity>
  );
}

/** One card, both sides at once, on its category colour. */
const BigCard = memo(function BigCard({ card, width, height, gradient, onOpen, moreText, speaking, onSpeak }) {
  const [textHeight, setTextHeight] = useState(0);
  const { question, answer, example, note } = card;
  const overflows = textHeight > height - CARD_TOP - CARD_BOTTOM;
  // in the middle of the card, unless the text would reach the speaker there
  const centered = textHeight <= height - CARD_TOP * 2;
  return (
    <Pressable
      onPress={() => { triggerHaptic('selection'); onOpen(card); }}
      accessibilityRole="button"
      accessibilityLabel={[question, answer].join(', ')}
      style={[styles.card, { width, height, backgroundColor: gradient[1] }]}
    >
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={STUDY_CORNER_LIGHT} start={{ x: 0, y: 0 }} end={{ x: 0.5, y: 0.5 }} style={StyleSheet.absoluteFill} />
      <View style={[styles.cardClip, { height }, centered ? styles.cardCentered : styles.cardFromTop]}>
        <View style={styles.cardContent} onLayout={(e) => setTextHeight(e.nativeEvent.layout.height)}>
          <Text style={[styles.question, { lineHeight: lineHeightFor(question, lineHeights.title2) }]}>{question}</Text>
          <View style={styles.cardDivider} />
          <Text style={[styles.answer, { lineHeight: lineHeightFor(answer, 25) }]}>{answer}</Text>
          {example || note ? (
            <View style={styles.extra}>
              {example ? <Text style={[styles.example, { lineHeight: lineHeightFor(example, 21) }]}>{example}</Text> : null}
              {note ? <Text style={[styles.example, styles.noteText, { lineHeight: lineHeightFor(note, 21) }]}>{note}</Text> : null}
            </View>
          ) : null}
        </View>
      </View>
      <SpeakButton card={card} speaking={speaking} onSpeak={onSpeak} size={25} color="#FFF7ED" style={styles.cardSpeak} />
      {overflows ? (
        <LinearGradient colors={[`${gradient[1]}00`, gradient[1]]} locations={[0, 0.62]} style={styles.fade} pointerEvents="none">
          <View style={styles.moreButton}>
            <Text style={styles.moreText}>{moreText}</Text>
          </View>
        </LinearGradient>
      ) : null}
    </Pressable>
  );
});

// Every row has the same height: a card without example and note gives their
// room to its question and answer.
const Row = memo(function Row({ card, colors, onOpen, onRemove, removeLabel, speaking, onSpeak }) {
  const { question, answer, example, note } = card;
  const extra = example || note;
  return (
    <Pressable
      onPress={() => { triggerHaptic('selection'); onOpen(card); }}
      accessibilityRole="button"
      style={[styles.row, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}
    >
      <Text style={[styles.rowText, styles.rowQuestion, { color: colors.cardQuestionText }]} numberOfLines={extra ? 1 : 2}>{question}</Text>
      <View style={[styles.rowDivider, { backgroundColor: colors.muted + '40' }]} />
      <Text style={[styles.rowText, styles.rowAnswer, { color: colors.cardQuestionText }]} numberOfLines={extra ? 1 : 2}>{answer}</Text>
      {extra ? (
        <View style={styles.rowExtra}>
          {example ? <Text style={[styles.rowExample, { color: colors.cardAnswerText }]} numberOfLines={note ? 1 : 2}>{example}</Text> : null}
          {note ? <Text style={[styles.rowExample, { color: colors.muted }]} numberOfLines={example ? 1 : 2}>{note}</Text> : null}
        </View>
      ) : null}
      <TouchableOpacity
        onPress={() => onRemove(card)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        style={[styles.rowButton, { backgroundColor: colors.iconBackground }]}
      >
        <PhosphorIcon icon={ICONS.delete} size={18} color={colors.muted} />
      </TouchableOpacity>
      <SpeakButton
        card={card}
        speaking={speaking}
        showStop
        onSpeak={onSpeak}
        size={18}
        color={colors.muted}
        style={[styles.rowButton, styles.rowSpeak, { backgroundColor: colors.iconBackground }]}
      />
    </Pressable>
  );
});

function ViewToggle({ list, onChange }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.toggle, { backgroundColor: colors.cardBackground }]}>
      {[[false, ICONS.cardView, 'wia.viewCards'], [true, ICONS.listView, 'wia.viewList']].map(([value, icon, label]) => {
        const on = list === value;
        return (
          <TouchableOpacity
            key={label}
            onPress={() => { triggerHaptic('selection'); onChange(value); }}
            accessibilityRole="button"
            accessibilityLabel={t(label)}
            accessibilityState={{ selected: on }}
            style={[styles.toggleItem, on && { backgroundColor: colors.progressBar }]}
          >
            <PhosphorIcon name={icon.name} weight={on ? 'fill' : 'bold'} size={19} color={on ? '#FFFFFF' : colors.muted} />
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/**
 * Cards Wia prepared, before they are in a deck (route WiaPreview, params
 * { itemId }): look through them, edit or remove some, then add the rest.
 */
export default function WiaPreviewScreen({ route, navigation }) {
  const { itemId } = route.params;
  const item = useWiaItem(itemId);
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const cardsText = useCardsText();
  const { showSuccess, showError } = useSnackbarHelpers();
  const { session } = useAuth();
  const userId = session?.user?.id;

  const [list, setList] = useState(false);
  const [index, setIndex] = useState(item?.proposal?.newFrom || 0); // cards that joined later come first
  const [areaHeight, setAreaHeight] = useState(0);
  const [removed, setRemoved] = useState(null); // { card, index }: can be put back
  const [detailCard, setDetailCard] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [reportCard, setReportCard] = useState(null);
  const undoTimer = useRef(null);
  useEffect(() => () => clearTimeout(undoTimer.current), []);
  const deckSheetRef = useRef(null);

  const proposal = item?.proposal;
  const speechLangs = { front: proposal?.plan.front_lang, back: proposal?.plan.back_lang };
  const { speakingKey, speak, stop: stopSpeaking } = useSpeakText(null, speechLangs);
  const readQuestion = useCallback((card) => speak(card.id, card.question, 'front'), [speak]);
  // reading ends with the card
  useEffect(() => stopSpeaking, [index, list, stopSpeaking]);

  const canEditDeck = Boolean(proposal?.isNew && !proposal.added);
  const plannedDeck = proposal?.deck;
  const editDeck = useCallback(async () => {
    triggerHaptic('light');
    const { category, languageIds } = await wiaDeckChoices(plannedDeck).catch(() => ({ category: null, languageIds: [] }));
    navigation.navigate('DeckEdit', {
      deck: { ...plannedDeck, category_id: category?.id, categories: category },
      selectedLanguageIds: languageIds,
      wiaItemId: itemId,
    });
  }, [itemId, navigation, plannedDeck]);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: canEditDeck ? () => (
        <TouchableOpacity
          onPress={editDeck}
          activeOpacity={0.7}
          hitSlop={15}
          accessibilityRole="button"
          accessibilityLabel={t('tabs.deckEdit', 'Desteyi Düzenle')}
        >
          <PhosphorIcon icon={ICONS.edit} size={22} color={colors.text} />
        </TouchableOpacity>
      ) : undefined,
    });
  }, [canEditDeck, colors.text, editDeck, navigation, t]);

  // the chat was emptied meanwhile
  useEffect(() => { if (!proposal) navigation.goBack(); }, [navigation, proposal]);

  const openDetail = useCallback((card) => { stopSpeaking(); setDetailCard(card); setDetailOpen(true); }, [stopSpeaking]);
  const cardsRef = useRef([]);
  cardsRef.current = proposal?.cards || [];
  const remove = useCallback((card) => {
    const at = cardsRef.current.findIndex((c) => c.id === card.id);
    if (at < 0) return;
    triggerHaptic('medium');
    removeWiaCard(itemId, card.id);
    setRemoved({ card, index: at });
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setRemoved(null), UNDO_MS);
  }, [itemId]);

  if (!proposal) return null;
  const { deck, cards } = proposal;
  const gradient = getCategoryColors(colors, deck.category);
  const detailDeck = { name: deck.name, to_name: deck.to_name, categories: { sort_order: deck.category } };
  const current = cards[Math.min(index, cards.length - 1)];

  const undo = () => {
    clearTimeout(undoTimer.current);
    restoreWiaCard(itemId, removed.card, removed.index);
    setRemoved(null);
  };
  const edit = (card) => navigation.navigate('EditCard', { card, deck: detailDeck, wiaItemId: itemId });
  const add = async () => {
    try {
      await addWiaCards(itemId);
      showSuccess(t('wia.added', { cards: cardsText(cards.length) }));
      navigation.goBack();
    } catch (e) {
      console.error('Wia cards save error:', e?.message || e);
      showError(t('wia.saveError'));
    }
  };
  const report = async (code) => {
    try {
      await reportWiaCard(userId, reportCard?.requestId || proposal.requestId, code, reportCard?.question);
      showSuccess(t('moderation.reportReceived', 'Şikayetiniz alındı'));
    } catch (e) {
      console.error('Report error:', e?.message || e);
      showError(t('common.error', 'Bir hata oluştu'));
    }
  };

  const cardWidth = Math.min(screenWidth - SIDE * 2, 420);
  const sideSpace = (screenWidth - cardWidth) / 2;
  const cardHeight = Math.min(MAX_CARD_HEIGHT, areaHeight);
  const step = cardWidth + GAP;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={styles.top}>
        <View style={styles.fill}>
          <Text style={[styles.deckName, { color: colors.text }]} numberOfLines={2}>{deck.name}</Text>
          <View style={styles.deckLine}>
            {deck.to_name ? <Text style={[styles.deckTo, { color: colors.muted }]} numberOfLines={2}>{deck.to_name}</Text> : null}
            {proposal.chapterIndex === 0 ? (
              <TouchableOpacity
                onPress={() => { triggerHaptic('selection'); deckSheetRef.current?.present(); }}
                disabled={item.saving}
                activeOpacity={0.7}
                hitSlop={8}
                accessibilityRole="button"
                style={[styles.deckPick, { backgroundColor: colors.iconBackground }]}
              >
                <Text style={[styles.deckPickText, { color: colors.text }]} numberOfLines={1}>
                  {t(proposal.isNew ? 'wia.newDeck' : 'wia.ownDeck')}
                </Text>
                <PhosphorIcon icon={ICONS.dropdown} size={11} color={colors.muted} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
        <ViewToggle list={list} onChange={setList} />
      </View>

      {!cards.length ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: colors.muted }]}>{t('wia.allRemoved')}</Text>
        </View>
      ) : list ? (
        <FlatList
          data={cards}
          keyExtractor={keyOf}
          style={styles.fill}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          renderItem={({ item: card }) => (
            <Row
              card={card}
              colors={colors}
              onOpen={openDetail}
              onRemove={remove}
              removeLabel={t('wia.remove')}
              speaking={speakingKey === card.id}
              onSpeak={readQuestion}
            />
          )}
        />
      ) : (
        <View style={styles.fill}>
          <View style={styles.cardArea} onLayout={(e) => setAreaHeight(e.nativeEvent.layout.height)}>
            {areaHeight > 0 ? (
              <FlatList
                horizontal
                data={cards}
                keyExtractor={keyOf}
                style={{ height: cardHeight, flexGrow: 0 }}
                contentContainerStyle={{ paddingHorizontal: sideSpace, gap: GAP }}
                showsHorizontalScrollIndicator={false}
                snapToInterval={step}
                decelerationRate="fast"
                disableIntervalMomentum
                initialScrollIndex={Math.min(index, cards.length - 1)}
                // offset: the scroll position that has the card in the middle
                getItemLayout={(_, i) => ({ length: cardWidth, offset: step * i, index: i })}
                initialNumToRender={3}
                windowSize={5}
                scrollEventThrottle={32}
                onScroll={(e) => {
                  const next = Math.max(0, Math.min(cards.length - 1, Math.round(e.nativeEvent.contentOffset.x / step)));
                  if (next !== index) setIndex(next);
                }}
                renderItem={({ item: card }) => (
                  <BigCard
                    card={card}
                    width={cardWidth}
                    height={cardHeight}
                    gradient={gradient}
                    onOpen={openDetail}
                    moreText={t('swipeDeck.showMore', 'Devamını gör')}
                    speaking={speakingKey === card.id}
                    onSpeak={readQuestion}
                  />
                )}
              />
            ) : null}
          </View>
          <View style={[styles.actions, { paddingHorizontal: sideSpace }]}>
            <Text style={[styles.position, { color: colors.muted }]}>{`${Math.min(index + 1, cards.length)} / ${cards.length}`}</Text>
            {[
              { key: 'edit', icon: ICONS.edit, text: t('cardDetail.edit', 'Düzenle'), onPress: () => edit(current) },
              { key: 'remove', icon: ICONS.delete, text: t('wia.remove'), onPress: () => remove(current) },
            ].map((action) => (
              <TouchableOpacity
                key={action.key}
                onPress={action.onPress}
                activeOpacity={0.7}
                accessibilityRole="button"
                style={[styles.action, { backgroundColor: colors.cardBackground, borderColor: colors.progressBar }]}
              >
                <PhosphorIcon icon={action.icon} size={17} color={colors.text} />
                <Text style={[styles.actionText, { color: colors.text }]} numberOfLines={1}>{action.text}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]}>
        {removed ? (
          <View style={[styles.undo, { backgroundColor: colors.progressBar }]}>
            <Text style={[styles.undoText, { color: colors.text }]} numberOfLines={1}>{t('wia.removed')}</Text>
            <TouchableOpacity onPress={undo} hitSlop={12} accessibilityRole="button">
              <Text style={[styles.undoButton, { color: colors.buttonColor }]}>{t('form.discard', 'Geri Al')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <CreateButton
          style={[styles.wide, !cards.length && styles.disabled]}
          disabled={!cards.length || item.saving}
          text={item.saving ? t('create.saving', 'Kaydediliyor...') : t('wia.addCards', { cards: cardsText(cards.length) })}
          onPress={add}
        />
      </View>

      <CardDetailSheet
        card={detailCard}
        deck={detailDeck}
        visible={detailOpen}
        onDismiss={() => setDetailOpen(false)}
        onEdit={edit}
        onReport={proposal.requestId ? setReportCard : undefined}
        showLearningStatus={false}
        speechLangs={speechLangs}
        enableShare={false}
      />
      <ReportModal visible={Boolean(reportCard)} onClose={() => setReportCard(null)} reportType="card" onSubmit={report} />
      <WiaDeckSheet sheetRef={deckSheetRef} itemId={itemId} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  wide: { flex: 0, alignSelf: 'stretch' },
  disabled: { opacity: 0.5 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 14 },
  deckName: { fontSize: fontSizes.title3, lineHeight: lineHeights.title3, fontFamily: fonts.semibold },
  deckLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 6, marginTop: 5 },
  deckTo: { flexShrink: 1, fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  deckPick: { height: 26, borderRadius: 13, paddingLeft: 11, paddingRight: 9, flexDirection: 'row', alignItems: 'center', gap: 6 },
  deckPickText: { fontSize: fontSizes.footnote, fontFamily: fonts.medium },
  toggle: { flexDirection: 'row', borderRadius: 20, padding: 3 },
  toggleItem: { width: 40, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  cardArea: { flex: 1, maxHeight: MAX_CARD_HEIGHT },
  card: { borderRadius: 28, overflow: 'hidden' },
  cardClip: { overflow: 'hidden' },
  cardCentered: { justifyContent: 'center' },
  cardFromTop: { paddingTop: CARD_TOP },
  cardContent: { paddingHorizontal: 24, alignItems: 'center' },
  // same place and size as on the study card
  cardSpeak: { position: 'absolute', top: 12, left: 12, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  question: { fontSize: fontSizes.title2, fontFamily: fonts.semibold, color: '#FFFFFF', textAlign: 'center' },
  cardDivider: { width: 44, height: 3, borderRadius: 2, backgroundColor: 'rgba(255, 255, 255, 0.45)', marginVertical: 16 },
  answer: { fontSize: fontSizes.title3, fontFamily: fonts.semibold, color: '#FFFFFF', textAlign: 'center' },
  extra: { marginTop: 22, gap: 4 },
  example: { fontSize: fontSizes.body, fontFamily: fonts.regular, color: '#FFFFFF', textAlign: 'center' },
  noteText: { color: 'rgba(255, 255, 255, 0.72)' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE_HEIGHT, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 18 },
  moreButton: { height: 36, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.3)', backgroundColor: 'rgba(255, 255, 255, 0.2)', paddingHorizontal: 16, justifyContent: 'center' },
  moreText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, color: '#FFFFFF' },

  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, marginBottom: 12 },
  position: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },
  action: { height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 },
  actionText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, flexShrink: 1 },

  list: { paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  row: { height: ROW_HEIGHT, justifyContent: 'center', borderRadius: 28, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 18, overflow: 'hidden' },
  rowText: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.semibold },
  rowQuestion: { paddingRight: 40 },
  rowAnswer: { paddingRight: 40 },
  rowDivider: { height: 1.5, borderRadius: 1, marginTop: 11, marginBottom: 9, marginRight: 42 },
  rowExtra: { marginTop: 7, gap: 1 },
  rowExample: { fontSize: fontSizes.footnote, lineHeight: lineHeights.footnote, fontFamily: fonts.regular },
  rowButton: { position: 'absolute', top: 8, right: 10, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  rowSpeak: { top: 50 },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  emptyText: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.regular, textAlign: 'center' },
  bottom: { paddingHorizontal: 12, paddingTop: 8, gap: 10 },
  undo: { height: 44, borderRadius: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  undoText: { fontSize: fontSizes.subhead, fontFamily: fonts.regular, flexShrink: 1 },
  undoButton: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold },
});
