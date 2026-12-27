import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import { useTheme } from '../../theme/theme';
import PhosphorIcon from '../ui/PhosphorIcon';
import CategoryGrid, { CATEGORY_GRID_SIDE } from '../ui/CategoryGrid';
import SegmentedControl from '../ui/SegmentedControl';
import CreateButton from '../tools/CreateButton';
import { FormRow, FormRows } from '../layout/FormField';
import { ICONS } from '../../theme/icons';
import { fitFontSize, fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { languageNativeName } from '../../services/LanguageService';
import LanguagePage, { SheetHeader } from './LanguagePage';

const DEFAULT_SORT = 'default';
const SIDE = 20;

/** How many filters are on (each category and language counts; the sort doesn't). */
export const filterCount = (categories = [], languages = []) => categories.length + languages.length;

/** Round button that opens the filter sheet; `count` filters that are on show as a badge. */
export const FilterModalButton = ({ onPress, variant, count = 0 }) => {
  const { t } = useTranslation();
  const { colors, isDarkMode } = useTheme();
  const isLight = variant === 'light'; // on a coloured band

  // Same surface as the search bar next to it.
  const borderColor = isLight ? 'rgba(255, 255, 255, 0.3)' : (isDarkMode ? '#4A4A4A' : 'rgba(0, 0, 0, 0.08)');
  const iconColor = isLight || isDarkMode ? '#ffffff' : colors.subtext;
  const backgroundColor = isLight
    ? 'rgba(255, 255, 255, 0.15)'
    : (isDarkMode ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.03)');

  return (
    <TouchableOpacity
      style={[styles.filterIconButton, { borderColor, backgroundColor }]}
      onPress={() => {
        triggerHaptic('light');
        requestAnimationFrame(() => {
          onPress();
        });
      }}
      hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={count ? `${t('common.filters', 'Filtreler')}, ${count}` : t('common.filters', 'Filtreler')}
    >
      <PhosphorIcon icon={ICONS.filterSheet} size={24} color={iconColor} />
      {count ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
};

/**
 * Filter sheet of the deck lists: sort, categories, deck languages (on a page
 * of their own inside the same sheet).
 *
 * languages: the languages offered; ownLanguageIds: listed first, under
 * "Senin dillerin". hideSorts: sort keys the list doesn't have.
 * defaultSortLabel: name of the list's own order ("En yeni").
 * onApply(sort, categorySortOrders, languageIds)
 */
export default function FilterModal({
  visible,
  onClose,
  currentSort,
  currentCategories,
  currentLanguages,
  languages = [],
  ownLanguageIds,
  onApply,
  hideSorts,
  defaultSortLabel,
}) {
  const { width: SCREEN_WIDTH } = useWindowDimensions();
  const { colors } = useTheme();
  const { t } = useTranslation();

  const [sort, setSort] = useState(currentSort || DEFAULT_SORT);
  const [categories, setCategories] = useState(currentCategories || []);
  const [languageIds, setLanguageIds] = useState(currentLanguages || []);
  const [languagePage, setLanguagePage] = useState(false);

  const sortOptions = useMemo(() => [
    { key: DEFAULT_SORT, label: defaultSortLabel || t('common.newest', 'En yeni') },
    { key: 'az', label: 'A-Z' },
    { key: 'favorites', label: t('common.favorites', 'Favoriler') },
    { key: 'popularity', label: t('discover.tabs.popular', 'Popüler') },
  ].filter((o) => !hideSorts?.includes(o.key)), [defaultSortLabel, hideSorts, t]);
  const sortIndex = (key) => Math.max(0, sortOptions.findIndex((o) => o.key === key));
  // one label size for all, by the longest of them
  const segmentWidth = (SCREEN_WIDTH - 2 * SIDE - 8) / sortOptions.length - 8;
  const sortLabelSize = Math.min(...sortOptions.map((o) => fitFontSize(o.label, segmentWidth, fontSizes.subhead)));

  const sortProgress = useRef(new Animated.Value(sortIndex(sort))).current;
  const pickSort = (key) => {
    setSort(key);
    Animated.timing(sortProgress, { toValue: sortIndex(key), duration: 180, useNativeDriver: true }).start();
  };

  // Native sheet: SwiftUI sheet on iOS, Material ModalBottomSheet on Android.
  const sheetRef = useRef(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    if (visible) {
      setSort(currentSort || DEFAULT_SORT);
      sortProgress.setValue(sortIndex(currentSort || DEFAULT_SORT));
      setCategories(currentCategories || []);
      setLanguageIds(currentLanguages || []);
      setLanguagePage(false);
      sheetRef.current?.present();
    } else {
      sheetRef.current?.dismiss();
    }
  }, [visible]);
  // Swipe/backdrop dismiss tells the parent; skipped when the parent closed it.
  const handleSheetDismiss = () => {
    if (visibleRef.current) onClose();
  };

  const toggleCategory = useCallback((sortOrder) => setCategories((prev) => (
    prev.includes(sortOrder) ? prev.filter((c) => c !== sortOrder) : [...prev, sortOrder]
  )), []);
  const toggleLanguage = (id) => {
    triggerHaptic('selection');
    setLanguageIds((prev) => (prev.includes(id) ? prev.filter((l) => l !== id) : [...prev, id]));
  };

  const languageNames = languageIds
    .map((id) => languageNativeName(languages.find((l) => l.id === id), t))
    .filter(Boolean)
    .join(', ');

  const canReset = languagePage
    ? languageIds.length > 0
    : sort !== DEFAULT_SORT || filterCount(categories, languageIds) > 0;
  const reset = () => {
    triggerHaptic('light');
    setLanguageIds([]);
    if (languagePage) return;
    pickSort(DEFAULT_SORT);
    setCategories([]);
  };

  const resetButton = (
    <Pressable
      onPress={reset}
      disabled={!canReset}
      hitSlop={14}
      accessibilityRole="button"
      style={({ pressed }) => ({ opacity: canReset ? (pressed ? 0.6 : 1) : 0.35 })}
    >
      <Text style={[styles.reset, { color: colors.text }]}>{t('common.reset', 'Sıfırla')}</Text>
    </Pressable>
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      onDismiss={handleSheetDismiss}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView>
        {languagePage ? (
          <LanguagePage
            title={t('create.language', 'Deste dili')}
            languages={languages}
            ownLanguageIds={ownLanguageIds}
            selectedIds={languageIds}
            onToggle={toggleLanguage}
            onBack={() => setLanguagePage(false)}
            backLabel={t('common.filters', 'Filtreler')}
            right={resetButton}
          />
        ) : (
          <View style={styles.content}>
            <SheetHeader title={t('common.filters', 'Filtreler')} right={resetButton} />
            <Text style={[styles.section, { color: colors.text }]}>{t('common.sortBy', 'Sırala')}</Text>
            <SegmentedControl
              segments={sortOptions}
              progress={sortProgress}
              onChange={(index) => pickSort(sortOptions[index].key)}
              trackColor="rgba(150, 150, 150, 0.18)"
              thumbColor={colors.text}
              inactiveTextColor={colors.text}
              activeTextColor={colors.background}
              labelSize={sortLabelSize}
            />
            <Text style={[styles.section, { color: colors.text }]}>{t('createDeck.categoryLabel', 'Kategori')}</Text>
            <CategoryGrid selected={categories} onPress={toggleCategory} multiple style={styles.categories} />
            <FormRows style={styles.rows}>
              <FormRow
                icon={ICONS.language}
                label={t('create.language', 'Deste dili')}
                value={languageNames || t('library.all', 'Tümü')}
                onPress={() => setLanguagePage(true)}
              />
            </FormRows>
            <View style={styles.footer}>
              <CreateButton
                onPress={() => {
                  triggerHaptic('medium');
                  onApply(sort, categories, languageIds);
                }}
                text={t('common.apply', 'Uygula')}
              />
            </View>
          </View>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  filterIconButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    borderWidth: 1,
    height: 48,
    width: 48,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  badgeText: { fontSize: fontSizes.caption, fontFamily: fonts.bold, color: '#1C1C1C' },

  content: { paddingHorizontal: SIDE, paddingBottom: 16 },
  reset: { fontSize: fontSizes.body, fontFamily: fonts.semibold },
  section: { fontSize: fontSizes.body, fontFamily: fonts.semibold, marginTop: 18, marginBottom: 10 },
  categories: { width: 'auto', alignSelf: 'stretch', marginHorizontal: CATEGORY_GRID_SIDE - SIDE },
  rows: { marginTop: 22, alignSelf: 'center', borderWidth: 0, backgroundColor: 'rgba(150, 150, 150, 0.18)' },
  footer: { flexDirection: 'row', paddingTop: 20 },
});
