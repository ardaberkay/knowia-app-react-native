import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, Platform, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scrollTo, useAnimatedReaction, useAnimatedRef, useSharedValue, withTiming } from 'react-native-reanimated';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import HowToCreateCardModal from '../../components/modals/HowToCreateCardModal';
import CsvUploadModal from '../../components/modals/CsvUploadModal';
import FormScrollView from '../../components/layout/FormScrollView';
import { FORM_SIDE_PADDING, FormActions, FormPage, confirmDiscard, useUnsavedChangesGuard } from '../../components/layout/FormField';
import { NextCardTab, TRANSITION, WriterCard, isEmptyDraft, nextCardBox } from '../../components/layout/CardWriter';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { useStableHeaderHeight } from '../../components/ui/TabBarInset';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import { createCards } from '../../services/CardService';
import { pickResizedImage, readFileBuffer, removeUnusedCardImages, uploadCardImage } from '../../services/StorageService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';

let nextKey = 0;
const newDraft = (isNew = false) => ({
  key: `draft-${nextKey++}`, isNew, question: '', answer: '', example: '', note: '', image: '', hasExample: false, hasNote: false,
});
/** The field still to be written, or null when the card is ready. */
const missingField = (d) => (!d.question.trim() ? 'question' : !d.answer.trim() ? 'answer' : null);

/** Deck name (up to two lines) over the "how to" link; the link and the height never move. */
function AddCardHeader({ deckName, onHowTo }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={[styles.deckName, { color: colors.text }]} numberOfLines={2}>{deckName}</Text>
        <Pressable
          onPress={() => {
            triggerHaptic('selection');
            requestAnimationFrame(onHowTo);
          }}
          hitSlop={10}
          accessibilityRole="button"
          style={({ pressed }) => [styles.howTo, pressed && styles.pressed]}
        >
          <Text style={[styles.howToText, { color: colors.muted }]}>{t('form.howToTitle', 'Nasıl oluşturulur?')}</Text>
          <PhosphorIcon icon={ICONS.chevronRight} size={13} color={colors.muted} />
        </Pressable>
      </View>
      <Image source={require('../../assets/images/create_card_hedgehog.webp')} style={styles.headerImage} resizeMode="contain" fadeDuration={0} />
    </View>
  );
}

/**
 * "Kart Ekle" page (route AddCard): cards are written on the card itself.
 * "Kart ekle" shrinks the written card and opens an empty one; the main
 * button saves them all at once.
 */
export default function AddCardScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { deck } = route.params;
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const measuredHeader = useStableHeaderHeight();
  const headerHeight = Platform.OS === 'ios' ? measuredHeader : 0; // Android: opaque, above the page
  const { session } = useAuth();
  const { showSuccess, showError, showInfo } = useSnackbarHelpers();
  const [csvModalVisible, setCsvModalVisible] = useState(false);
  const [howToVisible, setHowToVisible] = useState(false);

  const [{ drafts, openKey }, setPage] = useState(() => {
    const first = newDraft();
    return { drafts: [first], openKey: first.key };
  });
  const [saving, setSaving] = useState(false);
  const isDirty = drafts.some((d) => !isEmptyDraft(d));
  useUnsavedChangesGuard(isDirty);

  const cards = useRef(new Map()); // card key → { focus(field), view() }
  const pendingFocus = useRef(null);
  const scrollRef = useAnimatedRef();
  const columnRef = useRef(null);
  const scrollY = useRef(0);
  const nextScroll = useRef(null); // where the page goes when the added card starts to grow
  const animatedScroll = useSharedValue(0);
  const sortOrder = deck?.categories?.sort_order;

  useEffect(() => {
    if (route.params?.openCsvModal) {
      setCsvModalVisible(true);
      navigation.setParams({ openCsvModal: false });
    }
  }, [route.params?.openCsvModal]);

  const handleChange = useCallback((key, patch) => {
    setPage((page) => ({ ...page, drafts: page.drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)) }));
  }, []);

  // Opens a card; the one open until now shrinks, or goes away if it is empty.
  const openCard = useCallback((key) => {
    setPage((page) => (page.openKey === key ? page : { ...page, openKey: key }));
  }, []);

  const handleRemove = useCallback((key) => {
    setPage((page) => {
      const left = page.drafts.filter((d) => d.key !== key);
      const rest = left.length ? left : [newDraft()];
      return { drafts: rest, openKey: page.openKey === key ? rest[rest.length - 1].key : page.openKey };
    });
  }, []);

  const confirmRemove = useCallback((draft, go) => {
    if (isEmptyDraft(draft)) { go(); return; }
    Alert.alert(t('cardDetail.deleteConfirmation', 'Kart Silinsin mi?'), undefined, [
      { text: t('common.cancel', 'İptal'), style: 'cancel' },
      { text: t('common.delete', 'Sil'), style: 'destructive', onPress: go },
    ]);
  }, [t]);

  const handlePickImage = useCallback(async (key) => {
    try {
      const uri = await pickResizedImage();
      if (uri) handleChange(key, { image: uri });
    } catch {
      showError(t('common.imageNotSelected', 'Fotoğraf seçilemedi.'));
    }
  }, [handleChange, showError, t]);

  // Scrolls until the whole card and the "Kart ekle" tab under it are above the
  // keyboard; a card too tall for that keeps its top in view, and the field
  // being written always stays visible. top: within the column. go(y): how it scrolls.
  const reveal = useCallback((top, height, { keyboardTop = Keyboard.metrics()?.screenY, go } = {}) => {
    const visibleTop = Platform.OS === 'ios' ? 0 : insets.top + 56; // where the list starts on the screen
    const covered = Platform.OS === 'ios' ? headerHeight : 0; // of the list, by the see-through header
    const visible = (keyboardTop ?? windowHeight - insets.bottom) - visibleTop;
    const cardTop = covered + TOP_PADDING + top;
    const scroll = (writingBottom = 0) => {
      const target = Math.max(
        Math.min(cardTop + height + TAB_ROOM - visible, cardTop - covered - 12),
        writingBottom ? covered + TOP_PADDING + writingBottom + 24 - visible : 0,
      );
      if (target <= scrollY.current + 2) return;
      if (go) go(target);
      else scrollRef.current?.scrollTo({ y: target, animated: true });
    };
    const input = TextInput.State.currentlyFocusedInput?.();
    if (input?.measureLayout && columnRef.current) {
      input.measureLayout(columnRef.current, (x, y, w, h) => scroll(y + h), () => scroll());
    } else {
      scroll();
    }
  }, [headerHeight, insets.bottom, insets.top, scrollRef, windowHeight]);

  const measureCard = useCallback((view, use) => {
    if (view?.measureLayout && columnRef.current) view.measureLayout(columnRef.current, (x, y, w, h) => use(y, h), () => {});
  }, []);

  // Once a card has fully opened: the cursor goes to it, all of it comes into view.
  const handleOpened = useCallback((view) => {
    if (pendingFocus.current) {
      cards.current.get(pendingFocus.current.key)?.focus(pendingFocus.current.field);
      pendingFocus.current = null;
    }
    measureCard(view, (y, h) => reveal(y, h));
  }, [measureCard, reveal]);

  // The page scrolls along with the cards changing places, frame by frame: the
  // system's own scrolling starts earlier and runs at another pace, which made
  // the cards under the thumb jump up and come back.
  useLayoutEffect(() => {
    if (nextScroll.current === null) return;
    animatedScroll.value = scrollY.current;
    animatedScroll.value = withTiming(nextScroll.current, TRANSITION);
    nextScroll.current = null;
  }, [animatedScroll, openKey]);
  useAnimatedReaction(() => animatedScroll.value, (y, previous) => {
    if (previous !== null && y !== previous) scrollTo(scrollRef, 0, y, false);
  });

  // The keyboard opens on a card: with it, the rest of that card comes into view.
  useEffect(() => {
    const sub = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      measureCard(cards.current.get(openKey)?.view(), (y, h) => reveal(y, h, { keyboardTop: e.endCoordinates.screenY }));
    });
    return () => sub.remove();
  }, [measureCard, openKey, reveal]);

  /** Puts the cursor on the card's missing field, opening the card first if needed. */
  const goToMissing = (draft, field) => {
    if (draft.key === openKey) {
      cards.current.get(draft.key)?.focus(field);
      return;
    }
    pendingFocus.current = { key: draft.key, field };
    openCard(draft.key);
  };

  const handleAddAnother = () => {
    const unfinished = drafts.find((d) => d.key === openKey && missingField(d)) || drafts.find(missingField);
    if (unfinished) {
      showInfo(t('addCard.fillFirst', 'Önce bu kartı doldur.'));
      goToMissing(unfinished, missingField(unfinished));
      return;
    }
    triggerHaptic('selection');
    const draft = newDraft(true);
    pendingFocus.current = { key: draft.key, field: 'question' };
    measureCard(cards.current.get(openKey)?.view(), (y) => {
      const next = nextCardBox(y);
      reveal(next.top, next.height, { go: (target) => { nextScroll.current = target; } });
    });
    setPage((page) => ({ drafts: [...page.drafts, draft], openKey: draft.key }));
  };

  const startOver = () => {
    const first = newDraft();
    setPage({ drafts: [first], openKey: first.key });
  };

  const handleClear = () => {
    Keyboard.dismiss();
    confirmDiscard(t, isDirty, startOver);
  };

  const handleSubmit = async () => {
    // an empty card left at the end is not an error, unless it is the only one
    const written = drafts.filter((d) => !isEmptyDraft(d));
    const toSave = written.length ? written : drafts;
    const unfinished = toSave.find(missingField);
    if (unfinished) {
      const field = missingField(unfinished);
      showError(field === 'question'
        ? t('addCard.questionRequired', 'Soru zorunludur.')
        : t('addCard.answerRequired', 'Cevap zorunludur.'));
      goToMissing(unfinished, field);
      return;
    }

    Keyboard.dismiss();
    setSaving(true);
    const uploaded = [];
    try {
      const rows = [];
      for (const d of toSave) {
        let image = null;
        if (d.image) {
          image = await uploadCardImage(deck.id, session?.user?.id, await readFileBuffer(d.image));
          uploaded.push(image);
        }
        rows.push({
          question: d.question.trim(),
          answer: d.answer.trim(),
          example: d.example.trim() || null,
          note: d.note.trim() || null,
          image,
        });
      }
      await createCards(deck.id, rows);
      showSuccess(rows.length > 1
        ? t('common.addCardsSuccess', 'Kartlar eklendi!')
        : t('common.addCardSuccess', 'Kart eklendi!'));
      startOver();
    } catch (e) {
      // nothing was saved: the cards stay on the page, their uploaded photos don't stay in storage
      if (uploaded.length) removeUnusedCardImages(uploaded);
      console.error('Card save error:', e?.message || e);
      showError(toSave.length > 1
        ? t('common.addCardsError', 'Kartlar eklenemedi.')
        : t('common.addCardError', 'Kart eklenemedi.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <CsvUploadModal
        isVisible={csvModalVisible}
        onClose={() => setCsvModalVisible(false)}
        onImported={() => {
          // let the sheet slide away, then back to the deck (or open it)
          setTimeout(() => navigation.popTo('DeckDetail', { deck }, { merge: true }), 300);
        }}
        deck={deck}
      />
      <FormPage isDirty={isDirty}>
        <FormScrollView
          ref={scrollRef}
          underHeader
          onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y; }}
          style={styles.page}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View ref={columnRef} style={styles.column} pointerEvents={saving ? 'none' : 'auto'}>
            <AddCardHeader deckName={deck?.name} onHowTo={() => setHowToVisible(true)} />
            <View style={styles.cards}>
              {drafts.map((draft, index) => (
                <WriterCard
                  key={draft.key}
                  registry={cards}
                  draft={draft}
                  sortOrder={sortOrder}
                  open={draft.key === openKey}
                  isFirst={index === 0}
                  isNew={draft.isNew}
                  removable={drafts.length > 1}
                  onChange={handleChange}
                  onOpen={openCard}
                  onRemove={handleRemove}
                  confirmRemove={confirmRemove}
                  onPickImage={handlePickImage}
                  onOpened={handleOpened}
                />
              ))}
            </View>
            <NextCardTab sortOrder={sortOrder} onPress={handleAddAnother} />
          </View>
          <FormActions
            primaryText={t('create.create', 'Oluştur')}
            onPrimary={handleSubmit}
            loading={saving}
            secondaryText={t('form.clearForm', 'Formu temizle')}
            onSecondary={handleClear}
            showSecondary={isDirty}
          />
        </FormScrollView>
      </FormPage>
      <HowToCreateCardModal isVisible={howToVisible} onClose={() => setHowToVisible(false)} />
    </>
  );
}

const TOP_PADDING = 8;
const TAB_ROOM = 58; // the "Kart ekle" tab under the open card, and a gap
const HEADER_HEIGHT = 130;
const IMAGE_SIZE = 140;

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: FORM_SIDE_PADDING, paddingTop: TOP_PADDING },
  column: { width: '100%', maxWidth: 440 },
  pressed: { opacity: 0.6 },

  // the hedgehog sits on the first card's edge
  header: { height: HEADER_HEIGHT, zIndex: 2, flexDirection: 'row', paddingHorizontal: 6 },
  headerText: { flex: 1, justifyContent: 'flex-end', paddingRight: 8, paddingBottom: 26 },
  headerImage: { width: IMAGE_SIZE, height: IMAGE_SIZE, marginTop: HEADER_HEIGHT - IMAGE_SIZE + 14 },
  deckName: { fontSize: fontSizes.title3, lineHeight: lineHeights.title3, fontFamily: fonts.semibold },
  howTo: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8, alignSelf: 'flex-start' },
  howToText: { fontSize: fontSizes.subhead, fontFamily: fonts.medium },

  cards: { zIndex: 1 },
});
