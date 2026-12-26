import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import FormScrollView from '../../components/layout/FormScrollView';
import {
  useForm, useUnsavedChangesGuard, confirmDiscard, FORM_SIDE_PADDING,
  FormActions, FormMessage, FormRow, FormRows,
} from '../../components/layout/FormField';
import { getCategories } from '../../services/CategoryService';
import { updateDeck } from '../../services/DeckService';
import { getLanguages, languageNativeName } from '../../services/LanguageService';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { useTheme } from '../../theme/theme';
import { useTranslation } from 'react-i18next';
import CategoryGrid from '../../components/ui/CategoryGrid';
import { TextInput } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import DeckLanguageModal from '../../components/modals/DeckLanguageModal';
import { triggerHaptic } from '../../lib/hapticManager';
import { DECK_LIMITS } from '../../lib/limits';
import { getCategoryDecorIcon, ICONS } from '../../theme/icons';
import { CARD_CORNER_LIGHT, CATEGORY_DECOR_COLOR, getCategoryColors } from '../../theme/colors';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';

export const EMPTY_DECK_VALUES = { name: '', toName: '', description: '', category: null, languages: [] };

const CARD_WIDTH = 196;
const CARD_HEIGHT = 260; // the ratio of the deck cards in the lists
const DECOR_SIZE = 150;
const NO_CATEGORY_COLORS = ['#4B4B4B', '#363636'];
const LONG_NAME = 24; // from here on a name is written smaller

/** One of the two names on the deck card; tapping anywhere on its half writes. */
function CardName({ inputRef, value, onChangeText, maxLength, placeholder, label, style, ...inputProps }) {
  const { colors } = useTheme();
  return (
    <Pressable style={[styles.cardHalf, style]} onPress={() => inputRef.current?.focus()} accessible={false}>
      <TextInput
        ref={inputRef}
        value={value}
        // one name = one paragraph, also when it is pasted
        onChangeText={(v) => onChangeText(v.replace(/\s*\n\s*/g, ' '))}
        maxLength={maxLength}
        multiline
        scrollEnabled={false}
        placeholder={placeholder}
        placeholderTextColor="rgba(255, 255, 255, 0.75)"
        selectionColor="#fff"
        cursorColor="#fff"
        accessibilityLabel={label}
        style={[styles.cardInput, { color: colors.headText }, value.length > LONG_NAME && styles.cardInputLong]}
        {...inputProps}
      />
    </Pressable>
  );
}

/**
 * Deck form, shared by "Deste Oluştur" and "Desteyi Düzenle": the names are
 * written on the deck card itself, which takes the colour of the category
 * picked under it; then the content languages and the description.
 *
 * mode: 'create' | 'edit'
 * initialValues: { name, toName, description, category, languages }
 * knownCategory: the deck's category row (shown before the list loads)
 * onSubmit(values, { leave }): saves; throws on failure. leave(fn) navigates
 *   away without the unsaved-changes question.
 */
export function DeckForm({ mode, initialValues, knownCategory = null, onSubmit }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight(); // the list starts under the see-through header
  const { showError } = useSnackbarHelpers();
  const form = useForm(initialValues);
  const { values, setValue, errors, setErrors, reset, isDirty } = form;
  const leave = useUnsavedChangesGuard(isDirty);
  const scrollRef = useRef(null);
  const nameRef = useRef(null);
  const toNameRef = useRef(null);

  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState([]);
  const [languages, setLanguages] = useState([]);
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);

  useEffect(() => {
    getLanguages().then(setLanguages).catch((e) => console.error('Error loading languages:', e));
    getCategories().then(setCategories).catch((e) => console.error('Error loading categories:', e));
  }, []);

  const category = values.category
    ? (knownCategory && knownCategory.id === values.category ? knownCategory : categories.find((c) => c.id === values.category))
    : null;
  const sortOrder = category?.sort_order;
  const gradient = sortOrder ? getCategoryColors(colors, sortOrder) : NO_CATEGORY_COLORS;
  const languageNames = values.languages
    .map((id) => languageNativeName(languages.find((l) => l.id === id), t))
    .filter(Boolean)
    .join(' → ');

  const pickCategory = async (order) => {
    // the list is cached; asked for again only when it could not be loaded
    const list = categories.length ? categories : await getCategories().catch(() => []);
    if (list !== categories) setCategories(list);
    const picked = list.find((c) => c.sort_order === order);
    if (picked) setValue('category', picked.id);
  };

  const handleUndo = () => {
    Keyboard.dismiss();
    confirmDiscard(t, isDirty, () => {
      reset();
      setDescriptionOpen(false);
    });
  };

  const handleSubmit = async () => {
    Keyboard.dismiss();
    const next = {};
    if (!values.name.trim()) next.name = t('create.requiredName', 'Deste adı zorunludur.');
    if (!values.category) next.category = t('create.requiredCategory', 'Bir kategori seç.');
    if (!values.languages?.length) next.languages = t('create.requiredLanguage', 'Lütfen kartın ön yüzündeki dili seç.');
    if (Object.keys(next).length) {
      setErrors(next);
      triggerHaptic('error');
      if (next.name || next.category) scrollRef.current?.scrollTo({ y: -headerHeight, animated: true });
      if (next.name) nameRef.current?.focus();
      return;
    }
    setLoading(true);
    try {
      await onSubmit({
        name: values.name.trim(),
        to_name: values.toName.trim() || null,
        description: values.description.trim() || null,
        category_id: values.category,
        languageIds: values.languages,
      }, { leave });
    } catch (e) {
      console.error('Deck save error:', e?.message || e);
      showError((mode === 'edit'
        ? t('common.errorDeckMessage', 'Deste güncellenemedi.')
        : t('create.error', 'Deste oluşturulamadı.')));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      <FormScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: gradient[1] }, errors.name && { borderColor: colors.error }]}>
          <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
          {sortOrder ? (
            <View style={styles.cardDecor} pointerEvents="none">
              <PhosphorIcon icon={getCategoryDecorIcon(sortOrder)} size={DECOR_SIZE} color={CATEGORY_DECOR_COLOR} />
            </View>
          ) : null}
          <CardName
            inputRef={nameRef}
            label={t('create.name', 'Deste Adı')}
            placeholder={t('create.name', 'Deste Adı')}
            value={values.name}
            onChangeText={(v) => setValue('name', v)}
            maxLength={DECK_LIMITS.name}
            style={styles.cardHalfTop}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => toNameRef.current?.focus()}
          />
          <View style={[styles.cardDivider, { backgroundColor: colors.divider }]} pointerEvents="none" />
          <CardName
            inputRef={toNameRef}
            label={t('create.toName', 'Karşılığı')}
            placeholder={t('create.toNameOptional', 'Karşılığı (istersen)')}
            value={values.toName}
            onChangeText={(v) => setValue('toName', v)}
            maxLength={DECK_LIMITS.toName}
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
          />
        </View>
        <FormMessage error={errors.name} />

        <CategoryGrid selected={sortOrder ? [sortOrder] : []} onPress={pickCategory} style={styles.categories} />
        <FormMessage error={errors.category} />

        <FormRows style={styles.rows}>
          <FormRow
            icon={ICONS.language}
            label={t('create.language', 'Deste dili')}
            value={languageNames || t('create.languagePick', 'Dil seç')}
            error={Boolean(errors.languages)}
            onPress={() => {
              Keyboard.dismiss();
              requestAnimationFrame(() => setLanguageModalVisible(true));
            }}
          />
          <FormRow
            icon={ICONS.description}
            label={t('create.description', 'Açıklama')}
            value={descriptionOpen
              ? `${values.description.length}/${DECK_LIMITS.description}`
              : values.description.trim().replace(/\s+/g, ' ') || t('create.addValue', 'Ekle')}
            expanded={descriptionOpen}
            onPress={() => setDescriptionOpen((v) => !v)}
          >
            <TextInput
              value={values.description}
              onChangeText={(v) => setValue('description', v)}
              maxLength={DECK_LIMITS.description}
              multiline
              scrollEnabled={false}
              autoFocus
              placeholder={t('create.descriptionExam', 'Deste hakkında açıklama...')}
              placeholderTextColor={colors.muted}
              accessibilityLabel={t('create.description', 'Açıklama')}
              style={[styles.description, { color: colors.text }]}
            />
          </FormRow>
        </FormRows>
        <FormMessage error={errors.languages} />

        <FormActions
          primaryText={mode === 'edit' ? t('create.save', 'Kaydet') : t('create.create', 'Oluştur')}
          loadingText={mode === 'edit' ? t('create.saving', 'Kaydediliyor...') : undefined}
          onPrimary={handleSubmit}
          loading={loading}
          secondaryText={mode === 'edit' ? t('form.undoChanges', 'Değişiklikleri geri al') : t('form.clearForm', 'Formu temizle')}
          onSecondary={handleUndo}
          showSecondary={isDirty}
        />
      </FormScrollView>

      <DeckLanguageModal
        isVisible={languageModalVisible}
        onClose={() => setLanguageModalVisible(false)}
        languages={languages}
        selectedLanguage={values.languages}
        onChange={(next) => setValue('languages', next)}
      />
    </SafeAreaView>
  );
}

/** "Desteyi Düzenle" page. params: { deck, selectedLanguageIds } */
export default function DeckEditScreen() {
  const route = useRoute();
  const navigation = useNavigation();
  const { t } = useTranslation();
  const { showSuccess } = useSnackbarHelpers();
  const { deck, selectedLanguageIds } = route.params;

  return (
    <DeckForm
      mode="edit"
      knownCategory={deck.categories || null}
      initialValues={{
        name: deck.name || '',
        toName: deck.to_name || '',
        description: deck.description || '',
        category: deck.category_id || null,
        languages: selectedLanguageIds || [],
      }}
      onSubmit={async (payload, { leave }) => {
        await updateDeck(deck.id, deck.user_id, payload);
        showSuccess(t('common.successDeckMessage', 'Deste güncellendi.'));
        leave(() => navigation.goBack());
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: FORM_SIDE_PADDING,
    paddingTop: 12,
  },
  card: {
    width: CARD_WIDTH,
    minHeight: CARD_HEIGHT,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  cardDecor: { position: 'absolute', right: -DECOR_SIZE * 0.34, top: CARD_HEIGHT * 0.27, transform: [{ rotate: '-10deg' }] },
  cardHalf: { flexGrow: 1, flexBasis: CARD_HEIGHT / 2 - 2, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 14 },
  cardHalfTop: { justifyContent: 'flex-end', paddingTop: 14, paddingBottom: 6 },
  cardDivider: { width: 64, height: 2, borderRadius: 1, alignSelf: 'center' },
  cardInput: {
    textAlign: 'center',
    paddingVertical: 4,
    paddingHorizontal: 4,
    fontSize: fontSizes.title3,
    fontFamily: fonts.semibold,
  },
  cardInputLong: { fontSize: fontSizes.body },
  categories: { marginTop: 22 },
  rows: { marginTop: 22, marginBottom: 8 },
  description: {
    fontSize: fontSizes.body,
    lineHeight: lineHeights.body,
    fontFamily: fonts.regular,
    minHeight: 84,
    paddingTop: 0,
    paddingBottom: 16,
    paddingLeft: 32,
    paddingRight: 0,
    textAlignVertical: 'top',
  },
});
