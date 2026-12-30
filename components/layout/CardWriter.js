import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PixelRatio, Platform, Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import Reanimated, {
  Easing, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Image } from '../ui/AppImage';
import { MAX_FONT_SIZE_MULTIPLIER, Text, TextInput } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { STUDY_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { useTheme } from '../../theme/theme';
import { CARD_LIMITS } from '../../lib/limits';

/*
 * Writing cards on the card itself ("Kart Ekle"):
 *   WriterCard   one card in the deck's category colour: open (being written)
 *                or small (written, one line each for question and answer)
 *   NextCardTab  the edge of the next card, under the open one
 * RoundButton, AddChip and SELECTION are shared with "Kartı Düzenle"
 * (EditCardForm).
 */

// Starts slowly: the frames in which the new card is still being built go unseen.
export const TRANSITION = { duration: 300, easing: Easing.inOut(Easing.cubic) };
const UNMOUNT_DELAY = 200; // the closed card's fields stay until the cursor is on the next card
const NO_LIMIT = 100000;
const GAP = 8;
const TAB_INSET = 14;
const TAB_OVERLAP = 26;
const LONG_TEXT = 60; // from here on the question / answer uses the smaller size

// Small cards all have the same height, whatever is written on them.
const SMALL_PADDING = 12;
const SMALL_HEIGHT = 2 * SMALL_PADDING
  + Math.ceil((lineHeights.body + lineHeights.subhead + 2) * Math.min(PixelRatio.getFontScale(), MAX_FONT_SIZE_MULTIPLIER));

// Android paints the selection in exactly this colour, behind white text.
export const SELECTION = Platform.OS === 'ios' ? '#fff' : 'rgba(255, 255, 255, 0.35)';

/** Nothing written on the card yet. */
export const isEmptyDraft = (d) => !d.question.trim() && !d.answer.trim() && !d.example.trim() && !d.note.trim() && !d.image;

// Height of an open card with nothing on it (the page always starts with one):
// a new card grows to it in step with the shrinking one, without waiting to be
// measured, so nothing under the cards moves back and forth.
let blankHeight = 0;

/** Where the card added under this one will be, once this one is small. */
export const nextCardBox = (top) => ({ top: top + SMALL_HEIGHT + GAP, height: blankHeight });

export const RoundButton = ({ icon, size = 12, onPress, label, style }) => (
  <Pressable
    onPress={onPress}
    hitSlop={11}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [styles.round, style, pressed && styles.pressed]}
  >
    <PhosphorIcon icon={icon} size={size} color="#fff" />
  </Pressable>
);

/** One part of the open card: label row, then the text in the middle. Tapping anywhere writes. */
function Part({ inputRef, label, value, onChangeText, maxLength, placeholder, main = false, autoFocus = false, onRemove, removeLabel, children }) {
  const localRef = useRef(null);
  const ref = inputRef || localRef;
  const nearLimit = value.length >= maxLength * 0.8;
  return (
    <Pressable onPress={() => ref.current?.focus()} accessible={false} style={[styles.part, main && styles.partMain]}>
      <View style={styles.partHead}>
        <Text style={styles.partLabel}>{label}</Text>
        <View style={styles.partSide}>
          {nearLimit ? <Text style={styles.counter}>{`${value.length}/${maxLength}`}</Text> : null}
          {onRemove ? <RoundButton icon={ICONS.close} onPress={onRemove} label={removeLabel} /> : null}
        </View>
      </View>
      {children}
      <View style={styles.partBody}>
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
          style={[styles.input, main ? styles.inputMain : styles.inputSide, main && !value && styles.inputEmpty, main && value.length > LONG_TEXT && styles.inputLong]}
        />
      </View>
    </Pressable>
  );
}

/**
 * The card's colour. It must not be laid out anew while the card changes size:
 * iOS paints a gradient again, pixel by pixel, for every new size, too slow for
 * each frame. Stretching (transform) costs nothing.
 */
const CardColor = memo(function CardColor({ gradient }) {
  return (
    <>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <LinearGradient colors={STUDY_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 0.8 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
    </>
  );
});

const Divider = () => <View style={styles.divider} />;

export const AddChip = ({ label, onPress }) => (
  <Pressable
    onPress={onPress}
    hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
    accessibilityRole="button"
    style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
  >
    <PhosphorIcon icon={ICONS.add} size={13} color="#fff" />
    <Text style={styles.chipText}>{label}</Text>
  </Pressable>
);

/**
 * draft: { key, question, answer, example, note, image, hasExample, hasNote }
 * open: being written; otherwise the small card
 * isNew: added with "Kart ekle": grows out of the tab
 * removable: shows the ✕ (more than one card on the page)
 * onChange(key, patch), onOpen(key), onRemove(key) after the card has closed
 * (an empty card closes for good), confirmRemove(draft, go), onPickImage(key),
 * onOpened(view) once fully open
 * registry: ref to a Map, key → { focus('question' | 'answer'), view }
 */
export const WriterCard = memo(function WriterCard({
  registry, draft, sortOrder, open, isFirst, isNew, removable,
  onChange, onOpen, onRemove, confirmRemove, onPickImage, onOpened,
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { key, question, answer, example, note, image, hasExample, hasNote } = draft;
  const gradient = getCategoryColors(colors, sortOrder);

  const viewRef = useRef(null);
  const questionRef = useRef(null);
  const answerRef = useRef(null);
  // the part added last with a chip takes the cursor
  const [justAdded, setJustAdded] = useState(null);

  // The open content stays mounted until the card has shrunk, so the text
  // fades out in place and the keyboard moves on to the next card.
  const [mounted, setMounted] = useState(open);
  const [shrunk, setShrunk] = useState(false);
  const showOpen = open || mounted;
  const openHeight = useRef(0);
  const growing = useRef(isNew); // waiting for the open content's height
  const limit = useSharedValue(isNew ? 0 : open ? NO_LIMIT : SMALL_HEIGHT);
  const openness = useSharedValue(open && !isNew ? 1 : 0);
  const gapAt = useSharedValue(SMALL_HEIGHT); // the height from which on the gap above is complete

  useEffect(() => {
    const cards = registry.current;
    cards.set(key, {
      focus: (field) => (field === 'answer' ? answerRef : questionRef).current?.focus(),
      view: () => viewRef.current,
    });
    return () => { cards.delete(key); };
  }, [key, registry]);

  const handleOpened = useCallback(() => onOpened?.(viewRef.current), [onOpened]);

  const grow = useCallback((height) => {
    growing.current = false;
    if (isNew && !openHeight.current) gapAt.value = height; // the gap of a new card grows evenly with it
    openness.value = withTiming(1, TRANSITION);
    limit.value = withTiming(height, TRANSITION, (finished) => {
      'worklet';
      gapAt.value = SMALL_HEIGHT;
      if (!finished) return;
      limit.value = NO_LIMIT; // from now on it follows the text
      runOnJS(handleOpened)();
    });
  }, [gapAt, handleOpened, isNew, limit, openness]);

  const empty = isEmptyDraft(draft);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current === open) {
      if (growing.current && blankHeight) grow(blankHeight); // just added
      return;
    }
    wasOpen.current = open;
    if (open) {
      setMounted(true);
      if (openHeight.current) grow(openHeight.current); // as tall as it was before
      else growing.current = true;
      return;
    }
    growing.current = false;
    setJustAdded(null);
    limit.value = Math.min(limit.value, openHeight.current || SMALL_HEIGHT);
    openness.value = withTiming(0, TRANSITION);
    limit.value = withTiming(empty ? 0 : SMALL_HEIGHT, TRANSITION, (finished) => {
      'worklet';
      if (!finished) return;
      if (empty) runOnJS(onRemove)(key);
      else runOnJS(setShrunk)(true);
    });
  }, [open, empty, key, grow, onRemove, limit, openness]);

  // Small for good: its fields go away a moment later (not if it was reopened).
  useEffect(() => {
    if (!shrunk) return undefined;
    const timer = setTimeout(() => {
      setShrunk(false);
      if (!wasOpen.current) setMounted(false);
    }, UNMOUNT_DELAY);
    return () => clearTimeout(timer);
  }, [shrunk]);

  const handleOpenLayout = (e) => {
    openHeight.current = e.nativeEvent.layout.height;
    if (empty && !hasExample && !hasNote) blankHeight = openHeight.current;
    if (growing.current) grow(openHeight.current);
  };

  const remove = () => confirmRemove(draft, () => {
    limit.value = Math.min(limit.value, showOpen ? openHeight.current : SMALL_HEIGHT);
    limit.value = withTiming(0, TRANSITION, (finished) => {
      'worklet';
      if (finished) runOnJS(onRemove)(key);
    });
  });

  const cardStyle = useAnimatedStyle(() => ({
    maxHeight: limit.value,
    marginTop: isFirst ? 0 : interpolate(limit.value, [0, gapAt.value], [0, GAP], 'clamp'),
    borderRadius: interpolate(openness.value, [0, 1], [18, 26]),
  }));
  // the small card's colour, stretched over the whole card while it changes size
  const smallColorStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: limit.value === NO_LIMIT ? 1 : limit.value / SMALL_HEIGHT }],
  }));
  const openStyle = useAnimatedStyle(() => ({ opacity: openness.value }));
  const smallStyle = useAnimatedStyle(() => ({ opacity: 1 - openness.value }));

  const addPart = (part) => {
    setJustAdded(part);
    onChange(key, { [part === 'example' ? 'hasExample' : 'hasNote']: true });
  };
  const removeLabel = t('common.delete', 'Sil');

  return (
    <Reanimated.View ref={viewRef} style={[styles.card, { backgroundColor: gradient[1] }, !showOpen && styles.cardSmall, cardStyle]}>
      <Reanimated.View style={[styles.smallColor, smallColorStyle]} pointerEvents="none"><CardColor gradient={gradient} /></Reanimated.View>

      {showOpen ? (
        <Reanimated.View style={openStyle} onLayout={handleOpenLayout} pointerEvents={open ? 'auto' : 'none'}>
          <CardColor gradient={gradient} />
          <Part
            inputRef={questionRef}
            label={t('addCard.question', 'Soru')}
            value={question}
            onChangeText={(v) => onChange(key, { question: v })}
            maxLength={CARD_LIMITS.question}
            placeholder={t('addCard.questionPlaceholder', 'Kartın sorusu')}
            main
            onRemove={removable ? remove : null}
            removeLabel={removeLabel}
          >
            {image ? (
              <View style={styles.imageBox}>
                <Image source={{ uri: image }} style={styles.image} contentFit="contain" />
                <View style={styles.imageButtons}>
                  <RoundButton icon={ICONS.edit} size={15} style={styles.imageButton} onPress={() => onPickImage(key)} label={t('addCard.changeImage', 'Değiştir')} />
                  <RoundButton icon={ICONS.close} size={15} style={styles.imageButton} onPress={() => onChange(key, { image: '' })} label={t('addCard.removeImage', 'Fotoğraf Kaldır')} />
                </View>
              </View>
            ) : null}
          </Part>
          <Divider />
          <Part
            inputRef={answerRef}
            label={t('addCard.answer', 'Cevap')}
            value={answer}
            onChangeText={(v) => onChange(key, { answer: v })}
            maxLength={CARD_LIMITS.answer}
            placeholder={t('addCard.answerPlaceholder', 'Kartın cevabı')}
            main
          />
          {hasExample ? (
            <>
              <Divider />
              <Part
                label={t('addCard.example', 'Örnek')}
                value={example}
                onChangeText={(v) => onChange(key, { example: v })}
                maxLength={CARD_LIMITS.example}
                placeholder={t('addCard.examplePlaceholder', 'Örnek cümle (opsiyonel)')}
                autoFocus={justAdded === 'example'}
                onRemove={() => onChange(key, { example: '', hasExample: false })}
                removeLabel={removeLabel}
              />
            </>
          ) : null}
          {hasNote ? (
            <>
              <Divider />
              <Part
                label={t('addCard.note', 'Not')}
                value={note}
                onChangeText={(v) => onChange(key, { note: v })}
                maxLength={CARD_LIMITS.note}
                placeholder={t('addCard.notePlaceholder', 'Not (opsiyonel)')}
                autoFocus={justAdded === 'note'}
                onRemove={() => onChange(key, { note: '', hasNote: false })}
                removeLabel={removeLabel}
              />
            </>
          ) : null}
          {!hasExample || !hasNote || !image ? (
            <View style={styles.chips}>
              {!hasExample ? <AddChip label={t('addCard.example', 'Örnek')} onPress={() => addPart('example')} /> : null}
              {!hasNote ? <AddChip label={t('addCard.note', 'Not')} onPress={() => addPart('note')} /> : null}
              {!image ? <AddChip label={t('addCard.imageShort', 'Görsel')} onPress={() => onPickImage(key)} /> : null}
            </View>
          ) : null}
        </Reanimated.View>
      ) : null}

      {!open && !empty ? (
        <Reanimated.View style={[styles.small, smallStyle]}>
          <Pressable
            onPress={() => onOpen(key)}
            accessibilityRole="button"
            accessibilityLabel={`${question}, ${answer}`}
            accessibilityHint={t('cardDetail.edit', 'Kartı Düzenle')}
            style={styles.smallTexts}
          >
            <Text style={styles.smallQuestion} numberOfLines={1}>{question.trim().replace(/\s+/g, ' ') || t('addCard.questionPlaceholder', 'Kartın sorusu')}</Text>
            <Text style={styles.smallAnswer} numberOfLines={1}>{answer.trim().replace(/\s+/g, ' ') || t('addCard.answerPlaceholder', 'Kartın cevabı')}</Text>
          </Pressable>
          <RoundButton icon={ICONS.close} onPress={remove} label={removeLabel} />
        </Reanimated.View>
      ) : null}
    </Reanimated.View>
  );
});

/** The next card's edge showing under the open card; tapping it adds a card. */
export function NextCardTab({ sortOrder, onPress }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.tab, { backgroundColor: getCategoryColors(colors, sortOrder)[1] }, pressed && styles.pressed]}
    >
      <View style={[StyleSheet.absoluteFill, styles.tabShade, { backgroundColor: colors.background }]} pointerEvents="none" />
      <PhosphorIcon icon={ICONS.add} size={15} color="#fff" />
      <Text style={styles.tabText}>{t('addCard.addAnother', 'Kart ekle')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  cardSmall: { height: SMALL_HEIGHT },
  pressed: { opacity: 0.6 },

  part: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 18 },
  partMain: { minHeight: 136 },
  partHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
  partLabel: { fontSize: fontSizes.footnote, fontFamily: fonts.medium, color: 'rgba(255, 255, 255, 0.92)' },
  partSide: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  partBody: { flexGrow: 1, justifyContent: 'center', paddingTop: 4 },
  counter: { fontSize: fontSizes.caption, fontFamily: fonts.medium, color: 'rgba(255, 255, 255, 0.92)' },
  input: { color: '#fff', textAlign: 'center', textAlignVertical: 'center', paddingVertical: 4, paddingHorizontal: 6 },
  inputMain: { fontSize: fontSizes.title2, fontFamily: fonts.semibold },
  inputEmpty: { fontFamily: fonts.medium },
  inputLong: { fontSize: fontSizes.bodyLarge },
  inputSide: { fontSize: fontSizes.body, fontFamily: fonts.regular },
  divider: { height: 1, marginHorizontal: 18, backgroundColor: 'rgba(255, 255, 255, 0.24)' },

  round: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.16)' },
  imageBox: { marginTop: 8, marginBottom: 6 },
  image: { width: '100%', height: 150, borderRadius: 14 },
  imageButtons: { position: 'absolute', top: 8, right: 0, flexDirection: 'row', gap: 12 },
  imageButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0, 0, 0, 0.5)' },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 18, paddingBottom: 18 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingLeft: 10, paddingRight: 12, borderRadius: 16, backgroundColor: 'rgba(255, 255, 255, 0.14)' },
  chipText: { fontSize: fontSizes.subhead, fontFamily: fonts.medium, color: '#fff' },

  smallColor: { position: 'absolute', top: 0, left: 0, right: 0, height: SMALL_HEIGHT, transformOrigin: 'top' },
  small: { position: 'absolute', top: 0, left: 0, right: 0, height: SMALL_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingRight: 16 },
  smallTexts: { flex: 1, height: '100%', justifyContent: 'center', gap: 2, paddingLeft: 18, paddingRight: 12 },
  smallQuestion: { fontSize: fontSizes.body, fontFamily: fonts.semibold, color: '#fff' },
  smallAnswer: { fontSize: fontSizes.subhead, fontFamily: fonts.regular, color: 'rgba(255, 255, 255, 0.88)' },

  tab: {
    zIndex: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: -TAB_OVERLAP,
    marginHorizontal: TAB_INSET,
    paddingTop: TAB_OVERLAP + 14,
    paddingBottom: 14,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    overflow: 'hidden',
  },
  tabShade: { opacity: 0.35 },
  tabText: { fontSize: fontSizes.body, fontFamily: fonts.semibold, color: '#fff' },
});
