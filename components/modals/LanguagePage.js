import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import SearchBar from '../tools/SearchBar';
import CreateButton from '../tools/CreateButton';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, textStyles } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { filterLanguages, languageEnglishName, languageNativeName, sortLanguagesForPicker } from '../../services/LanguageService';

const SIDE = 20;
const SEARCH_FROM = 8; // a search box from this many languages on

/** Title row of a sheet; `onBack` puts a back arrow before the title. */
export function SheetHeader({ title, onBack, backLabel, right }) {
  const { colors } = useTheme();
  return (
    <View style={styles.header}>
      {onBack ? (
        <Pressable onPress={onBack} hitSlop={14} accessibilityRole="button" accessibilityLabel={backLabel}>
          <PhosphorIcon icon={ICONS.chevronLeft} size={22} color={colors.text} />
        </Pressable>
      ) : null}
      <Text style={[textStyles.title2, styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      {right}
    </View>
  );
}

const CheckBox = ({ on, color }) => (
  <View style={[styles.checkBox, { borderColor: on ? color : 'rgba(150, 150, 150, 0.7)', backgroundColor: on ? color : 'transparent' }]}>
    {on ? <PhosphorIcon icon={ICONS.check} size={14} color="#fff" /> : null}
  </View>
);

/**
 * Pick several languages: a page inside a bottom sheet (deck list filters,
 * Sana Özel settings). ownLanguageIds are listed first, under "Senin dillerin".
 * onDone: the main button; goes back when left out.
 */
export default function LanguagePage({
  title, languages = [], ownLanguageIds, selectedIds, onToggle, onBack, backLabel, right, onDone = onBack, doneDisabled = false,
}) {
  const { height } = useWindowDimensions();
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const accent = colors.buttonColor || '#F98A21';
  const [query, setQuery] = useState('');

  // Own languages first, each part under its title; no parts while searching
  // or when all of them are one kind.
  const rows = useMemo(() => {
    const found = filterLanguages(sortLanguagesForPicker(languages, i18n.language), query, t);
    const own = found.filter((l) => ownLanguageIds?.includes(l.id));
    const rest = found.filter((l) => !ownLanguageIds?.includes(l.id));
    if (query.trim() || !own.length || !rest.length) return found;
    return [
      { id: 'own', title: t('common.yourLanguages', 'Senin dillerin') }, ...own,
      { id: 'all', title: t('common.allLanguages', 'Tüm diller') }, ...rest,
    ];
  }, [languages, ownLanguageIds, query, i18n.language, t]);

  const renderLanguage = ({ item }) => {
    if (item.title) return <Text style={[styles.groupTitle, { color: colors.muted }]}>{item.title}</Text>;
    const on = selectedIds.includes(item.id);
    return (
      <Pressable
        onPress={() => onToggle(item.id)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{languageNativeName(item, t)}</Text>
        <Text style={[styles.english, { color: colors.muted }]} numberOfLines={1}>{languageEnglishName(item)}</Text>
        <CheckBox on={on} color={accent} />
      </Pressable>
    );
  };

  return (
    <View style={[styles.content, { height: Math.round(height * 0.75) }]}>
      <SheetHeader title={title} onBack={onBack} backLabel={backLabel} right={right} />
      {languages.length >= SEARCH_FROM ? (
        <SearchBar value={query} onChangeText={setQuery} placeholder={t('create.languageSearch', 'Dil ara')} style={styles.search} />
      ) : null}
      <BottomSheetFlatList
        data={rows}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderLanguage}
        extraData={selectedIds}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.list}
      />
      <View style={[styles.footer, doneDisabled && styles.disabled]}>
        <CreateButton onPress={() => { triggerHaptic('light'); onDone(); }} disabled={doneDisabled} text={t('common.done', 'Tamam')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SIDE, paddingBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 18, paddingBottom: 4 },
  title: { flex: 1 },
  search: { flex: 0, marginTop: 14 },
  list: { flex: 1, marginTop: 8 },
  groupTitle: { fontSize: fontSizes.subhead, fontFamily: fonts.medium, marginTop: 16, marginBottom: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 50,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(150, 150, 150, 0.3)',
  },
  pressed: { opacity: 0.6 },
  name: { fontSize: fontSizes.body, fontFamily: fonts.semibold, flexShrink: 1 },
  english: { flex: 1, fontSize: fontSizes.subhead, fontFamily: fonts.regular },
  checkBox: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  footer: { flexDirection: 'row', paddingTop: 20 },
  disabled: { opacity: 0.4 },
});
