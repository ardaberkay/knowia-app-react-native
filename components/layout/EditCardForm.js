import { useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommonActions } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Image } from '../ui/AppImage';
import { Text, TextInput } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { useStableHeaderHeight } from '../ui/TabBarInset';
import { useSnackbarHelpers } from '../ui/Snackbar';
import FormScrollView from './FormScrollView';
import { FORM_SIDE_PADDING, FormActions, useForm, useUnsavedChangesGuard } from './FormField';
import { AddChip, RoundButton, SELECTION } from './CardWriter';
import { updateCard } from '../../services/CardService';
import { uploadCardImage, removeUnusedCardImages, pickResizedImage, readFileBuffer } from '../../services/StorageService';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { STUDY_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { CARD_LIMITS } from '../../lib/limits';
import { ICONS } from '../../theme/icons';

const isLocalFile = (uri) => Boolean(uri) && !/^https?:\/\//i.test(uri);

const FACE_GAP = 10;
const FACE_SIDE = 40; // room on both sides: the other face's edge shows there
const FACE_MAX_WIDTH = 440;
const TOP_PADDING = 8;
const BOTTOM_PADDING = 12;
const LONG_TEXT = 60; // from here on the question / answer uses the smaller size

/** One side of the card, as tall as the page allows (taller when its text needs it). */
function Face({ gradient, width, children, chips }) {
  return (
    <View style={[styles.face, { width, backgroundColor: gradient[1] }]}>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <LinearGradient colors={STUDY_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 0.8 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={styles.faceBody}>{children}</View>
      {chips ? <View style={styles.chips}>{chips}</View> : null}
    </View>
  );
}

/** Text written on the card, with its name above it (the question has none). */
function CardText({ inputRef, label, pill = false, onRemove, removeLabel, value, onChangeText, maxLength, placeholder, main = false, italic = false, autoFocus = false }) {
  const localRef = useRef(null);
  const ref = inputRef || localRef;
  return (
    <Pressable onPress={() => ref.current?.focus()} accessible={false} style={styles.section}>
      {pill ? (
        <Pressable
          onPress={onRemove}
          disabled={!onRemove}
          hitSlop={10}
          accessibilityRole={onRemove ? 'button' : 'text'}
          accessibilityLabel={onRemove ? `${removeLabel}: ${label}` : label}
          style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
        >
          <Text style={styles.pillText}>{label}</Text>
          {onRemove ? <PhosphorIcon icon={ICONS.close} size={11} color="rgba(255, 255, 255, 0.8)" /> : null}
        </Pressable>
      ) : null}
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        maxLength={maxLength}
        multiline
        scrollEnabled={false}
        autoFocus={autoFocus}
        placeholder={placeholder}
        placeholderTextColor="rgba(255, 255, 255, 0.75)"
        selectionColor={SELECTION}
        cursorColor="#fff"
        accessibilityLabel={label}
        style={[
          styles.input,
          main ? styles.inputMain : styles.inputSide,
          main && !value && styles.inputEmpty,
          main && value.length > LONG_TEXT && styles.inputLong,
          italic && styles.inputItalic,
        ]}
      />
      {value.length >= maxLength * 0.8 ? <Text style={styles.counter}>{`${value.length}/${maxLength}`}</Text> : null}
    </Pressable>
  );
}

const Divider = () => <View style={styles.divider} />;

/**
 * "Kartı Düzenle": the two sides of the card next to each other, written on as
 * they look while studying; swiping sideways goes from one to the other.
 * (New cards are written on the "Kart Ekle" page, CreateCardScreen.)
 *
 * card: the card being edited
 * onSaved(card): after a save, with the guard off (the page then closes)
 */
function CardForm({ card, deck, onSaved }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const measuredHeader = useStableHeaderHeight();
  const headerHeight = Platform.OS === 'ios' ? measuredHeader : 0; // Android: opaque, above the page
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { showError } = useSnackbarHelpers();

  const { values, setValue, isDirty } = useForm({
    question: card.question || '', answer: card.answer || '', example: card.example || '', note: card.note || '', image: card.image || '',
  });
  const leave = useUnsavedChangesGuard(isDirty);
  const [shown, setShown] = useState({ example: Boolean(card.example), note: Boolean(card.note) });
  const [justAdded, setJustAdded] = useState(null); // the part added last takes the cursor
  const [loading, setLoading] = useState(false);
  const [face, setFace] = useState(0);
  const [imageRatio, setImageRatio] = useState(1.4); // the picture's own shape, so its ✕ sits on it
  const [pageSize, setPageSize] = useState({ width: window.width, height: window.height });
  const pagerRef = useRef(null);
  const questionRef = useRef(null);
  const answerRef = useRef(null);

  const gradient = getCategoryColors(colors, deck?.categories?.sort_order);
  const faceWidth = Math.min(pageSize.width - 2 * FACE_SIDE, FACE_MAX_WIDTH);
  const faceStep = faceWidth + FACE_GAP;
  // The cards fill the page down to the button; longer texts make it scroll.
  const contentHeight = pageSize.height - headerHeight - insets.bottom;

  const showFace = (index) => pagerRef.current?.scrollTo({ x: index * faceStep, animated: true });

  const addPart = (part) => {
    setJustAdded(part);
    setShown((now) => ({ ...now, [part]: true }));
  };
  const removePart = (part) => {
    setValue(part, '');
    setShown((now) => ({ ...now, [part]: false }));
  };

  const handleImageLoad = ({ source }) => {
    if (source?.width && source?.height) setImageRatio(source.width / source.height);
  };

  const handlePickImage = async () => {
    try {
      const uri = await pickResizedImage();
      if (uri) setValue('image', uri);
    } catch {
      showError(t('common.imageNotSelected', 'Fotoğraf seçilemedi.'));
    }
  };

  const handleSubmit = async () => {
    Keyboard.dismiss();
    const missing = !values.question.trim() ? 0 : !values.answer.trim() ? 1 : null;
    if (missing !== null) {
      triggerHaptic('error');
      showError(missing === 0
        ? t('addCard.questionRequired', 'Soru zorunludur.')
        : t('addCard.answerRequired', 'Cevap zorunludur.'));
      showFace(missing);
      // once that side is in view, otherwise the focus itself moves the cards
      setTimeout(() => (missing === 0 ? questionRef : answerRef).current?.focus(), face === missing ? 0 : 350);
      return;
    }

    setLoading(true);
    let uploadedUrl = null;
    try {
      // a newly picked photo is a local file: upload it; '' = removed
      let imageUrl = values.image || null;
      if (isLocalFile(values.image)) {
        uploadedUrl = await uploadCardImage(deck.id, userId, await readFileBuffer(values.image));
        imageUrl = uploadedUrl;
      }
      const payload = {
        question: values.question.trim(),
        answer: values.answer.trim(),
        example: values.example.trim() || null,
        note: values.note.trim() || null,
        image: imageUrl,
      };
      const updated = await updateCard(card.id, payload);
      leave(() => onSaved(updated));
    } catch (e) {
      // not saved: the newly uploaded photo must not stay in storage
      if (uploadedUrl) removeUnusedCardImages([uploadedUrl]);
      console.error('Card save error:', e?.message || e);
      showError(t('common.cardNotSaved', 'Kart güncellenemedi.'));
    } finally {
      setLoading(false);
    }
  };

  const removeLabel = t('common.delete', 'Sil');
  const exampleLabel = t('addCard.example', 'Örnek');
  const noteLabel = t('addCard.note', 'Not');

  return (
    <SafeAreaView
      edges={['left', 'right']}
      style={{ flex: 1, backgroundColor: colors.background }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setPageSize((now) => (now.width === width && now.height === height ? now : { width, height }));
      }}
    >
      <FormScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { minHeight: contentHeight }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
        <ScrollView
          ref={pagerRef}
          horizontal
          style={styles.pager}
          contentContainerStyle={{ paddingHorizontal: (pageSize.width - faceWidth) / 2, gap: FACE_GAP }}
          snapToInterval={faceStep}
          decelerationRate="fast"
          disableIntervalMomentum
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={32}
          onScroll={(e) => setFace(e.nativeEvent.contentOffset.x > faceStep / 2 ? 1 : 0)}
          pointerEvents={loading ? 'none' : 'auto'}
        >
          <Face
            gradient={gradient}
            width={faceWidth}
            chips={values.image ? null : <AddChip label={t('addCard.imageShort', 'Görsel')} onPress={handlePickImage} />}
          >
            {values.image ? (
              <View style={styles.imageBox}>
                <Pressable onPress={handlePickImage} accessibilityRole="button" accessibilityLabel={t('addCard.changeImage', 'Değiştir')}>
                  <Image source={{ uri: values.image }} style={[styles.image, { aspectRatio: imageRatio }]} contentFit="contain" onLoad={handleImageLoad} />
                </Pressable>
                <RoundButton icon={ICONS.close} size={15} style={styles.imageClear} onPress={() => setValue('image', '')} label={t('addCard.removeImage', 'Fotoğraf Kaldır')} />
              </View>
            ) : null}
            <CardText
              inputRef={questionRef}
              label={t('addCard.question', 'Soru')}
              value={values.question}
              onChangeText={(v) => setValue('question', v)}
              maxLength={CARD_LIMITS.question}
              placeholder={t('addCard.questionPlaceholder', 'Kartın sorusu')}
              main
            />
          </Face>

          <Face
            gradient={gradient}
            width={faceWidth}
            chips={shown.example && shown.note ? null : (
              <>
                {!shown.example ? <AddChip label={exampleLabel} onPress={() => addPart('example')} /> : null}
                {!shown.note ? <AddChip label={noteLabel} onPress={() => addPart('note')} /> : null}
              </>
            )}
          >
            <CardText
              inputRef={answerRef}
              label={t('addCard.answer', 'Cevap')}
              pill
              value={values.answer}
              onChangeText={(v) => setValue('answer', v)}
              maxLength={CARD_LIMITS.answer}
              placeholder={t('addCard.answerPlaceholder', 'Kartın cevabı')}
              main
            />
            {shown.example ? (
              <>
                <Divider />
                <CardText
                  label={exampleLabel}
                  pill
                  onRemove={() => removePart('example')}
                  removeLabel={removeLabel}
                  value={values.example}
                  onChangeText={(v) => setValue('example', v)}
                  maxLength={CARD_LIMITS.example}
                  placeholder={t('addCard.examplePlaceholder', 'Örnek cümle')}
                  autoFocus={justAdded === 'example'}
                />
              </>
            ) : null}
            {shown.note ? (
              <>
                <Divider />
                <CardText
                  label={noteLabel}
                  pill
                  onRemove={() => removePart('note')}
                  removeLabel={removeLabel}
                  value={values.note}
                  onChangeText={(v) => setValue('note', v)}
                  maxLength={CARD_LIMITS.note}
                  placeholder={t('addCard.notePlaceholder', 'Not (opsiyonel)')}
                  autoFocus={justAdded === 'note'}
                  italic
                />
              </>
            ) : null}
          </Face>
        </ScrollView>

        <View style={styles.dots}>
          {[t('addCard.question', 'Soru'), t('addCard.answer', 'Cevap')].map((label, index) => (
            <Pressable
              key={label}
              onPress={() => showFace(index)}
              hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: face === index }}
              style={[styles.dot, { backgroundColor: colors.text }, face === index ? styles.dotActive : styles.dotIdle]}
            />
          ))}
        </View>

        <View style={styles.actions}>
          <FormActions primaryText={t('cardDetail.save', 'Kaydet')} onPrimary={handleSubmit} loading={loading} />
        </View>
      </FormScrollView>
    </SafeAreaView>
  );
}

/**
 * "Kartı Düzenle" page (route EditCard), opened from the card detail sheet.
 * params: { card, deck, returnKey } — returnKey is the cards screen's route
 * key; the saved card is handed back to it as its `editedCard` param, then
 * the page closes.
 */
export function EditCardScreen({ route, navigation }) {
  const { card, deck, returnKey } = route.params || {};
  const handleSaved = (updatedCard) => {
    if (returnKey) {
      navigation.dispatch({ ...CommonActions.setParams({ editedCard: updatedCard }), source: returnKey });
    }
    navigation.goBack();
  };
  return <CardForm card={card} deck={deck} onSaved={handleSaved} />;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingTop: TOP_PADDING, paddingBottom: BOTTOM_PADDING },
  pressed: { opacity: 0.6 },

  pager: { flexGrow: 1, flexShrink: 0 },
  face: { minHeight: 300, borderRadius: 30, overflow: 'hidden' },
  faceBody: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 24 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingHorizontal: 18, paddingBottom: 20 },

  section: { alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 28, paddingHorizontal: 13, borderRadius: 14, backgroundColor: 'rgba(255, 255, 255, 0.15)', marginBottom: 6 },
  pillText: { fontSize: fontSizes.footnote, fontFamily: fonts.semibold, color: '#fff' },
  input: { alignSelf: 'stretch', color: '#fff', textAlign: 'center', textAlignVertical: 'center', paddingVertical: 4, paddingHorizontal: 0 },
  inputMain: { fontSize: fontSizes.title1, fontFamily: fonts.semibold },
  inputEmpty: { fontSize: fontSizes.title2, fontFamily: fonts.medium },
  inputLong: { fontSize: fontSizes.title3 },
  inputSide: { fontSize: fontSizes.bodyLarge, fontFamily: fonts.medium },
  inputItalic: { fontStyle: 'italic' },
  counter: { marginTop: 4, fontSize: fontSizes.caption, lineHeight: lineHeights.caption, fontFamily: fonts.medium, color: 'rgba(255, 255, 255, 0.92)' },
  divider: { alignSelf: 'center', width: '60%', height: 1, marginVertical: 20, backgroundColor: 'rgba(255, 255, 255, 0.24)' },

  imageBox: { alignSelf: 'center', maxWidth: '100%', marginBottom: 18 },
  image: { height: 186, maxWidth: '100%', borderRadius: 20 },
  imageClear: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0, 0, 0, 0.5)' },

  dots: { flexDirection: 'row', justifyContent: 'center', gap: 7, marginTop: 14 },
  dot: { height: 7, borderRadius: 4 },
  dotActive: { width: 18 },
  dotIdle: { width: 7, opacity: 0.3 },
  actions: { alignItems: 'center', marginTop: 4, paddingHorizontal: FORM_SIDE_PADDING },
});
