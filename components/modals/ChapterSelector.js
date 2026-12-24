import { useRef, useEffect, useCallback, useState, memo } from 'react';
import { View, TouchableOpacity, Pressable, StyleSheet, useWindowDimensions, Platform } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BottomSheetModal, BottomSheetFlatList, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { Text } from '../ui/AppText';
import { useTheme } from '../../theme/theme';
import { STATUS_GRADIENTS } from '../../theme/colors';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { useTranslation } from 'react-i18next';
import { triggerHaptic } from '../../lib/hapticManager';
import PhosphorIcon from '../ui/PhosphorIcon';
import CreateButton from '../tools/CreateButton';
import { FormField } from '../layout/FormField';
import { CHAPTER_NAME_LIMIT } from '../../lib/limits';
import { ICONS } from '../../theme/icons';
import { chapterTitle } from '../../services/ChapterService';

const ORANGE = ['#F98A21', '#FF6B35'];
const ROW_RADIUS = 26;
// Square + gap: the divider starts where the text starts.
const ROW_TEXT_INSET = 16 + 36 + 12;

/**
 * One chapter (or "Tüm kartlar" / unassigned) as a row of a grouped card:
 * a square with the chapter number (or an icon), the name, a small
 * learned / learning / new bar with the card count, the learned % on the
 * right. Rows of one list touch; `first` / `last` round the group's corners.
 * Used by the study chapter sheet (DeckDetail), the Chapters page and the
 * move-cards sheet below.
 *
 *  - badge: chapter number (text) or icon (an ICONS entry); accent = orange square
 *  - stats: { total, learned, learning, new } or null while loading
 *  - selected: orange tint + check; disabled: dimmed, with `note` on the right
 *  - right: replaces the right side (e.g. a delete button)
 *  - showPercent: false hides the learned % (the Chapters page's unassigned row)
 */
export const ChapterRow = memo(function ChapterRow({
  title, badge, icon, accent = false, stats, selected = false, disabled = false, note,
  onPress, right, chevron = false, first = false, last = false, showPercent = true, colors, t,
}) {
  const total = stats?.total || 0;
  const pct = total > 0 ? Math.round((stats.learned / total) * 100) : 0;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: selected ? 'rgba(249,138,33,0.16)' : colors.cardBackground },
        first && styles.rowFirst,
        last && styles.rowLast,
        pressed && { backgroundColor: 'rgba(150,150,150,0.18)' },
      ]}
    >
      {!first ? <View pointerEvents="none" style={[styles.rowDivider, { backgroundColor: colors.border }]} /> : null}
      <View style={[styles.rowContent, disabled && { opacity: 0.45 }]}>
        {accent ? (
          <LinearGradient colors={ORANGE} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.square}>
            {icon ? <PhosphorIcon icon={icon} size={18} color="#fff" /> : <Text style={styles.squareTextLight}>{badge}</Text>}
          </LinearGradient>
        ) : (
          <View style={[styles.square, { backgroundColor: 'rgba(150,150,150,0.16)' }]}>
            {icon ? <PhosphorIcon icon={icon} size={18} color={colors.text} /> : <Text style={[styles.squareText, { color: colors.text }]}>{badge}</Text>}
          </View>
        )}

        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
          <View style={styles.rowMeta}>
            <View style={[styles.miniTrack, { backgroundColor: colors.progressBar }]}>
              {total > 0
                ? ['learned', 'learning', 'new'].filter((k) => stats[k] > 0).map((k) => (
                  <LinearGradient key={k} colors={STATUS_GRADIENTS[k]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.miniSegment, { flex: stats[k] }]} />
                ))
                : null}
            </View>
            <Text style={[styles.rowCount, { color: colors.muted }]} numberOfLines={1}>
              {stats ? `${total} ${t('chapters.cardsShort', 'kart')}` : '–'}
            </Text>
          </View>
        </View>
      </View>

      {right ?? (
        <View style={styles.rowRight}>
          {disabled && note ? (
            <Text style={[styles.rowNote, { color: colors.muted }]} numberOfLines={2}>{note}</Text>
          ) : (
            <Text style={[styles.rowPct, { color: colors.muted }]}>
              {showPercent && stats && total > 0 ? t('deckDetail.percent', { pct, defaultValue: '%{{pct}}' }) : ''}
            </Text>
          )}
          {selected ? <PhosphorIcon icon={ICONS.check} size={16} color={ORANGE[0]} /> : null}
          {chevron && !selected ? <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} /> : null}
        </View>
      )}
    </Pressable>
  );
});

/** Sheet header like the app's other sheets: title (+ subtitle) and a round close button. */
export function ChapterSheetHeader({ title, subtitle, onClose, colors, t }) {
  return (
    <View style={styles.sheetHeader}>
      <View style={styles.sheetTitleWrap}>
        <Text style={[styles.sheetTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={[styles.sheetSubtitle, { color: colors.muted }]} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      <TouchableOpacity
        onPress={onClose}
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        accessibilityRole="button"
        accessibilityLabel={t('cardDetail.close', 'Kapat')}
        style={[styles.sheetClose, { backgroundColor: colors.cardBackground }]}
      >
        <PhosphorIcon icon={ICONS.close} size={20} color={colors.text} />
      </TouchableOpacity>
    </View>
  );
}

// Android: full height, so the keyboard never covers the field. iOS lifts the
// sheet above the keyboard by itself.
const NAME_SNAP_POINTS = Platform.OS === 'android' ? ['100%'] : undefined;

/** Name of one chapter (Chapters page, edit mode); open while `chapter` is set. */
export function ChapterNameSheet({ chapter, onClose, onSave }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const sheetRef = useRef(null);
  const [name, setName] = useState('');

  useEffect(() => {
    if (!chapter) { sheetRef.current?.dismiss(); return; }
    setName(chapter.name || '');
    sheetRef.current?.present();
  }, [chapter]);

  const save = () => {
    const next = name.trim();
    if (next !== (chapter.name || '')) onSave(chapter, next);
    onClose();
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={NAME_SNAP_POINTS}
      onChange={(index) => { if (index === -1) onClose(); }}
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
      enablePanDownToClose
    >
      <BottomSheetView>
        <ChapterSheetHeader title={t('chapters.name', 'Bölüm Adı')} onClose={onClose} colors={colors} t={t} />
        <View style={styles.nameForm}>
          <FormField
            value={name}
            onChangeText={setName}
            maxLength={CHAPTER_NAME_LIMIT}
            placeholder={chapter ? chapterTitle({ ordinal: chapter.ordinal }, t) : ''}
            returnKeyType="done"
            onSubmitEditing={save}
          />
          <CreateButton style={styles.nameSave} text={t('create.save', 'Kaydet')} onPress={save} />
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

/**
 * Move-cards sheet (Bölüm Kartları, edit mode): the deck's chapters, plus
 * "Atanmamışa taşı" when the cards are in a chapter. The chapter the cards
 * are already in shows dimmed ("Bu bölüm").
 * onSelectChapter(chapterId | null): null = unassigned.
 */
export default function ChapterSelector({
  isVisible,
  onClose,
  chapters = [],
  currentChapterId = null, // where the cards are now (null = unassigned)
  onSelectChapter,
  progressMap = null,
}) {
  const { height: SCREEN_HEIGHT } = useWindowDimensions();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const sheetRef = useRef(null);

  useEffect(() => {
    if (isVisible) sheetRef.current?.present();
    else sheetRef.current?.dismiss();
  }, [isVisible]);

  const handleSelect = useCallback((chapterId) => {
    if (chapterId === currentChapterId) return;
    triggerHaptic('selection');
    // Lets the sheet start closing before the list re-renders.
    setTimeout(() => onSelectChapter?.(chapterId), 50);
  }, [currentChapterId, onSelectChapter]);

  const rows = [
    ...(currentChapterId ? [{ id: null, unassigned: true }] : []),
    ...chapters,
  ];

  const renderItem = useCallback(({ item, index }) => {
    const isHere = item.id === currentChapterId;
    return (
      <ChapterRow
        title={item.unassigned ? t('chapterCards.moveToUnassigned', 'Atanmamışa taşı') : chapterTitle({ ...item, ordinal: item.ordinal ?? index + 1 }, t)}
        badge={item.unassigned ? null : item.ordinal ?? index + 1}
        icon={item.unassigned ? ICONS.unassigned : null}
        stats={progressMap?.get(item.unassigned ? 'unassigned' : item.id) || null}
        disabled={isHere}
        note={isHere ? t('chapterCards.thisChapter', 'Bu bölüm') : null}
        onPress={() => handleSelect(item.id)}
        first={index === 0}
        last={index === rows.length - 1}
        colors={colors}
        t={t}
      />
    );
  }, [currentChapterId, progressMap, colors, t, handleSelect, rows.length]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      index={0}
      onChange={(index) => index === -1 && onClose()}
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
      enablePanDownToClose
    >
      <View style={{ maxHeight: Math.round(SCREEN_HEIGHT * 0.75) }}>
        <ChapterSheetHeader
          title={t('chapterCards.moveTitle', 'Kartları taşı')}
          subtitle={t('chapterCards.selectChapter', 'Bölüm seç')}
          onClose={() => sheetRef.current?.dismiss()}
          colors={colors}
          t={t}
        />
        <BottomSheetFlatList
          data={rows}
          keyExtractor={(item) => String(item.id ?? 'unassigned')}
          renderItem={renderItem}
          ListEmptyComponent={(
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.muted }]}>{t('chapterCards.noChapters', 'Henüz bölüm yok')}</Text>
            </View>
          )}
          contentContainerStyle={styles.sheetList}
          showsVerticalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 1 }}
        />
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  nameForm: { paddingHorizontal: 16, paddingBottom: 24, gap: 18 },
  nameSave: { flex: 0, alignSelf: 'stretch' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  rowFirst: {
    borderTopLeftRadius: ROW_RADIUS,
    borderTopRightRadius: ROW_RADIUS,
    borderCurve: 'continuous',
  },
  rowLast: {
    borderBottomLeftRadius: ROW_RADIUS,
    borderBottomRightRadius: ROW_RADIUS,
    borderCurve: 'continuous',
  },
  rowDivider: {
    position: 'absolute',
    top: 0,
    left: ROW_TEXT_INSET,
    right: 0,
    height: StyleSheet.hairlineWidth,
  },
  rowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  square: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  squareText: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
  },
  squareTextLight: {
    color: '#fff',
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
  },
  rowText: {
    flex: 1,
    gap: 6,
  },
  rowTitle: {
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
  },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniTrack: {
    flexDirection: 'row',
    width: 96,
    height: 6,
    borderRadius: 3,
    gap: 2,
    overflow: 'hidden',
  },
  miniSegment: {
    borderRadius: 3,
  },
  rowCount: {
    flexShrink: 1,
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowPct: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
  },
  rowNote: {
    maxWidth: 96,
    textAlign: 'right',
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sheetTitleWrap: {
    flex: 1,
  },
  sheetTitle: {
    ...typography.styles.title3,
  },
  sheetSubtitle: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
    marginTop: 1,
  },
  sheetClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetList: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
  },
  empty: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: fontSizes.body,
    fontFamily: fonts.medium,
  },
});
