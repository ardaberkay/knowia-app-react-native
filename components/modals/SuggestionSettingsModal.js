import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import CategoryGrid, { CATEGORY_GRID_SIDE } from '../ui/CategoryGrid';
import CreateButton from '../tools/CreateButton';
import { FormRow, FormRows } from '../layout/FormField';
import LanguagePage, { SheetHeader } from './LanguagePage';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { getLanguages, languageNativeName } from '../../services/LanguageService';

const SIDE = 20;
const base = (code) => String(code || '').toLowerCase().split('-')[0];
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** "Türkçe, English" for these language ids. */
export const useLanguageNames = (ids) => {
  const { t } = useTranslation();
  const [languages, setLanguages] = useState([]);
  useEffect(() => { getLanguages().then(setLanguages).catch(() => {}); }, []);
  const names = (ids || [])
    .map((id) => languageNativeName(languages.find((l) => l.id === id), t))
    .filter(Boolean)
    .join(', ');
  return { languages, names };
};

/**
 * Settings of "Sana Özel": topics, and the languages of the suggested decks on
 * a page of their own. onlyLanguages: opens on that page and saves from there.
 * onSave({ topics, languageIds }): null = not changed.
 */
export default function SuggestionSettingsModal({ visible, onlyLanguages = false, onClose, topics, languageIds, languageOptions, onSave }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const [pickedTopics, setPickedTopics] = useState(topics || []);
  const [pickedLanguages, setPickedLanguages] = useState(languageIds || []);
  const [languagePage, setLanguagePage] = useState(false);
  const { languages, names } = useLanguageNames(pickedLanguages);

  // Native sheet: SwiftUI sheet on iOS, Material ModalBottomSheet on Android.
  const sheetRef = useRef(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    if (visible) {
      setPickedTopics(topics || []);
      setPickedLanguages(languageIds || []);
      setLanguagePage(onlyLanguages);
      sheetRef.current?.present();
    } else {
      sheetRef.current?.dismiss();
    }
  }, [visible]);

  // The app's language and English, whether they have decks or not.
  const own = useMemo(() => languages
    .filter((l) => [base(i18n.language), 'en'].includes(base(l.language_code)))
    .map((l) => l.id), [languages, i18n.language]);
  const offered = useMemo(() => {
    const ids = new Set([...own, ...(languageOptions || []), ...(languageIds || [])]);
    return languages.filter((l) => ids.has(l.id));
  }, [languages, own, languageOptions, languageIds]);

  const toggleTopic = useCallback((sortOrder) => setPickedTopics((prev) => (
    prev.includes(sortOrder) ? prev.filter((c) => c !== sortOrder) : [...prev, sortOrder]
  )), []);
  const toggleLanguage = (id) => {
    triggerHaptic('selection');
    setPickedLanguages((prev) => (prev.includes(id) ? prev.filter((l) => l !== id) : [...prev, id]));
  };

  const save = () => {
    onSave({
      topics: same(pickedTopics, topics || []) ? null : pickedTopics,
      languageIds: same(pickedLanguages, languageIds || []) ? null : pickedLanguages,
    });
  };

  const noLanguage = pickedLanguages.length === 0;
  return (
    <BottomSheetModal
      ref={sheetRef}
      onDismiss={() => { if (visibleRef.current) onClose(); }}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView>
        {languagePage ? (
          <LanguagePage
            title={t('discover.languages', 'Öneri dilleri')}
            languages={offered}
            ownLanguageIds={own}
            selectedIds={pickedLanguages}
            onToggle={toggleLanguage}
            onBack={onlyLanguages ? undefined : () => setLanguagePage(false)}
            backLabel={t('discover.forYou', 'Sana Özel')}
            onDone={onlyLanguages ? save : () => setLanguagePage(false)}
            doneDisabled={noLanguage}
          />
        ) : (
          <View style={styles.content}>
            <SheetHeader
              title={t('discover.forYou', 'Sana Özel')}
              right={(
                <Pressable
                  onPress={onClose}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('cardDetail.close', 'Kapat')}
                  style={({ pressed }) => [styles.close, pressed && styles.pressed]}
                >
                  <PhosphorIcon icon={ICONS.close} size={18} color={colors.text} />
                </Pressable>
              )}
            />
            <Text style={[styles.section, { color: colors.text }]}>{t('discover.topics', 'Konular')}</Text>
            <CategoryGrid selected={pickedTopics} onPress={toggleTopic} multiple style={styles.topics} />
            <FormRows style={styles.rows}>
              <FormRow
                icon={ICONS.language}
                label={t('discover.languages', 'Öneri dilleri')}
                value={names}
                error={noLanguage}
                onPress={() => setLanguagePage(true)}
              />
            </FormRows>
            <View style={[styles.footer, noLanguage && styles.disabled]}>
              <CreateButton onPress={() => { triggerHaptic('medium'); save(); }} disabled={noLanguage} text={t('common.save', 'Kaydet')} />
            </View>
          </View>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SIDE, paddingBottom: 16 },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(150, 150, 150, 0.2)' },
  pressed: { opacity: 0.6 },
  section: { fontSize: fontSizes.body, fontFamily: fonts.semibold, marginTop: 14, marginBottom: 10 },
  topics: { width: 'auto', alignSelf: 'stretch', marginHorizontal: CATEGORY_GRID_SIDE - SIDE },
  rows: { marginTop: 22, alignSelf: 'center', borderWidth: 0, backgroundColor: 'rgba(150, 150, 150, 0.18)' },
  footer: { flexDirection: 'row', paddingTop: 20 },
  disabled: { opacity: 0.4 },
});
