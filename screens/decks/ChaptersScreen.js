import { useEffect, useState, useLayoutEffect, useCallback, useRef } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity, Alert, Pressable, RefreshControl, ActivityIndicator } from 'react-native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import { fontSizes, fonts } from '../../theme/typography';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { chapterTitle, listChapters, renameChapter, getNextOrdinal, createChapter, getDeckChaptersProgressRpc, deleteChapter, reorderChapterOrdinals } from '../../services/ChapterService';
import { useAuth } from '../../contexts/AuthContext';
import { DelayedSpinner, ListEmptyState } from '../../components/skeleton/DeckSkeleton';
import { useSnackbarHelpers } from '../../components/ui/Snackbar';
import { triggerHaptic } from '../../lib/hapticManager';
import Reanimated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useListBottomInset } from '../../components/ui/TabBarInset';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { ChapterNameSheet, ChapterRow } from '../../components/modals/ChapterSelector';

const AnimatedPressable = Reanimated.createAnimatedComponent(Pressable);
const MAX_CHAPTERS = 40;
const DELETE_RED = '#EB5757';
// The "Bölüm ekle" pill (~52 tall) sits at the bottom; the list leaves room for it.
const FAB_SPACE = 52 + 16;

export default function ChaptersScreen({ route, navigation }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { deck } = route.params || {};
  const { showSuccess, showError } = useSnackbarHelpers();
  const [chapters, setChapters] = useState([]);
  const chaptersRef = useRef(chapters);
  chaptersRef.current = chapters;
  const [loading, setLoading] = useState(true);
  const [progressMap, setProgressMap] = useState(new Map());
  const [editMode, setEditMode] = useState(false);
  const [renaming, setRenaming] = useState(null); // the chapter whose name is being changed
  // Owner of a deck that isn't shared (a shared deck's chapters can't change).
  // Known on the first render (session + deck params).
  const isOwner = Boolean(userId) && userId === deck?.user_id && !deck?.is_shared;
  const [refreshing, setRefreshing] = useState(false);
  // One chapter at a time: quick taps would read the same next ordinal and
  // create duplicates.
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);

  const isPressed = useSharedValue(0);
  const insets = useSafeAreaInsets();
  const listBottomInset = useListBottomInset(0, { automaticInsets: true });

  const addChapterAnimatedStyle = useAnimatedStyle(() => {
    const springConfig = { mass: 0.5, damping: 30, stiffness: 400 };
    return {
      transform: [{ scale: withSpring(isPressed.value ? 0.92 : 1, springConfig) }],
      opacity: withSpring(isPressed.value ? 0.85 : 1, springConfig),
    };
  });

  const loadedRef = useRef(false);
  useEffect(() => {
    let mounted = true;
    async function load() {
      if (!deck?.id) { setLoading(false); return; }
      try {
        // Chapters and their counts (+ unassigned) at the same time.
        const [data, progress] = await Promise.all([
          listChapters(deck.id),
          userId ? getDeckChaptersProgressRpc(deck.id, userId) : null,
        ]);
        if (!mounted) return;
        setChapters(data);
        if (progress) setProgressMap(progress);
      } catch {
        // noop
      } finally {
        loadedRef.current = true;
        if (mounted) setLoading(false);
      }
    }
    load();
    return () => { mounted = false; };
  }, [deck?.id, userId]);

  // Back on the screen: the counts again (cached; a request only after a
  // change, e.g. cards moved, added, deleted or studied). The unassigned row
  // counts too, so also for a deck without chapters.
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', async () => {
      if (!deck?.id || !userId || !loadedRef.current) return;
      try {
        const progress = await getDeckChaptersProgressRpc(deck.id, userId);
        setProgressMap(progress);
      } catch {
        // noop
      }
    });
    return unsubscribe;
  }, [navigation, deck?.id, userId]);

  const onRefresh = useCallback(async () => {
    if (!deck?.id) return;
    setRefreshing(true);
    try {
      const [data, progress] = await Promise.all([
        listChapters(deck.id, true),
        userId ? getDeckChaptersProgressRpc(deck.id, userId, true) : null,
      ]);
      setChapters(data);
      if (progress) setProgressMap(progress);
    } catch {
      // the list keeps what it had
    } finally {
      setRefreshing(false);
    }
  }, [deck?.id, userId]);

  // Edit (delete chapters) toggle in the header. Ownership is known on the
  // first render (session + deck params), so the icon doesn't wait for data.
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => {
        if (!userId || !deck?.user_id || userId !== deck.user_id || deck.is_shared) {
          return null;
        }
        return (
          <TouchableOpacity
            onPress={() => {
              triggerHaptic('light');
              requestAnimationFrame(() => {
                setEditMode(!editMode);
              });
            }}
            activeOpacity={0.7}
            hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
          >
            <PhosphorIcon
              icon={editMode ? ICONS.close : ICONS.edit}
              size={22}
              color={colors.text}
            />
          </TouchableOpacity>
        );
      },
    });
  }, [navigation, userId, deck?.user_id, deck?.is_shared, editMode, colors.text]);

  const handleAddChapter = async () => {
    if (!deck?.id || addingRef.current) return;
    if (!isOwner) {
      showError(t('chapters.onlyOwner', 'Sadece deste sahibi bölüm ekleyebilir.'));
      return;
    }
    if (chapters.length >= MAX_CHAPTERS) {
      showError(t('chapters.limitReached', { count: MAX_CHAPTERS, defaultValue: 'En fazla {{count}} bölüm oluşturabilirsin.' }));
      return;
    }
    addingRef.current = true;
    setAdding(true);
    try {
      const next = await getNextOrdinal(deck.id);
      const inserted = await createChapter(deck.id, next, userId);
      // Ordinal'e göre sırala, aynı ordinal'de yeni eklenenler altta (created_at ascending)
      const updatedChapters = [...chapters, inserted].sort((a, b) => {
        if (a.ordinal !== b.ordinal) return a.ordinal - b.ordinal;
        return new Date(a.created_at) - new Date(b.created_at);
      });
      setChapters(updatedChapters);
      if (userId) {
        const progress = await getDeckChaptersProgressRpc(deck.id, userId);
        setProgressMap(progress);
      }
    } catch (e) {
      console.error('Chapter create error:', e?.message || e);
      showError(t('chapters.createError', 'Bölüm eklenemedi.'));
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };

  const handleDeleteChapter = useCallback(async (chapterId) => {
    Alert.alert(
      t('chapters.deleteTitle', 'Bölümü Sil'),
      t('chapters.deleteMessage', 'Bu bölümü silmek istediğinize emin misiniz? Bölümdeki kartlar atanmamış kartlara taşınacak.'),
      [
        {
          text: t('common.cancel', 'İptal'),
          style: 'cancel',
        },
        {
          text: t('common.delete', 'Sil'),
          style: 'destructive',
          onPress: async () => {
            // Optimistic: the chapter leaves the list at once (the rest renumbered
            // 1, 2, 3…); if the delete fails it comes back.
            const before = chaptersRef.current;
            setChapters(before.filter((c) => c.id !== chapterId).map((c, i) => ({ ...c, ordinal: i + 1 })));
            try {
              await deleteChapter(chapterId, deck.id, userId);
            } catch {
              setChapters(before);
              showError(t('chapters.deleteError', 'Bölüm silinemedi.'));
              return;
            }
            showSuccess(t('chapters.deleted', 'Bölüm silindi.'));
            // In the background: ordinals on the server, then the real list and counts.
            try {
              await reorderChapterOrdinals(deck.id);
              setChapters(await listChapters(deck.id, true));
              if (userId) {
                setProgressMap(await getDeckChaptersProgressRpc(deck.id, userId, true));
              }
            } catch {
              // the optimistic list stays; a refresh fixes the numbers
            }
          },
        },
      ]
    );
  }, [deck?.id, userId, t, showSuccess, showError]);

  // Shown at once; the old name comes back if it couldn't be saved.
  const handleRename = async (chapter, name) => {
    const setName = (value) => setChapters((prev) => prev.map((c) => (c.id === chapter.id ? { ...c, name: value } : c)));
    setName(name);
    try {
      await renameChapter(chapter.id, name, deck.id);
    } catch (e) {
      console.error('Chapter rename error:', e?.message || e);
      setName(chapter.name);
      showError(t('chapters.nameError', 'Bölüm adı kaydedilemedi.'));
    }
  };

  const handleChapterPress = useCallback((item) => {
    navigation.navigate('ChapterCards', { chapter: { id: item.id, name: chapterTitle(item, t) }, deck });
  }, [navigation, deck, t]);

  const renderChapterItem = useCallback(({ item, index }) => (
    <ChapterRow
      title={chapterTitle(item, t)}
      badge={item.ordinal}
      stats={progressMap.get(item.id) || null}
      chevron={!editMode}
      onPress={editMode ? undefined : () => handleChapterPress(item)}
      right={editMode ? (
        <View style={styles.editButtons}>
          {'name' in item ? (
            <TouchableOpacity
              onPress={() => { triggerHaptic('light'); setRenaming(item); }}
              style={[styles.editButton, { backgroundColor: colors.iconBackground }]}
              activeOpacity={0.7}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 4 }}
              accessibilityRole="button"
              accessibilityLabel={t('chapters.name', 'Bölüm Adı')}
            >
              <PhosphorIcon icon={ICONS.edit} size={18} color={colors.text} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => {
              triggerHaptic('heavy');
              requestAnimationFrame(() => handleDeleteChapter(item.id));
            }}
            style={styles.deleteButton}
            activeOpacity={0.7}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={t('chapters.deleteTitle', 'Bölümü Sil')}
          >
            <PhosphorIcon icon={ICONS.delete} size={18} color={DELETE_RED} />
          </TouchableOpacity>
        </View>
      ) : undefined}
      first={index === 0}
      last={index === chapters.length - 1}
      colors={colors}
      t={t}
    />
  ), [progressMap, editMode, colors, handleChapterPress, handleDeleteChapter, t, chapters.length]);

  // Cards without a chapter: their own card above the chapters.
  const listHeader = useCallback(() => (
    <View style={styles.unassignedWrap}>
      <ChapterRow
        title={t('chapterCards.noChapter', 'Atanmamış Kartlar')}
        icon={ICONS.unassigned}
        stats={progressMap.get('unassigned') || null}
        showPercent={false}
        chevron
        onPress={() => navigation.navigate('ChapterCards', { chapter: { id: null, name: t('chapterCards.noChapter', 'Atanmamış Kartlar') }, deck })}
        first
        last
        colors={colors}
        t={t}
      />
      {chapters.length > 0 ? (
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>
          {chapters.length} {t('deckDetail.chaptersCount', 'bölüm')}
        </Text>
      ) : null}
    </View>
  ), [progressMap, navigation, deck, colors, t, chapters.length]);

  const listEmpty = useCallback(() => (
    <View style={styles.emptyStateContainer}>
      <ListEmptyState icon={ICONS.chapter} text={t('chapters.noChaptersDesc', 'Bu destede henüz bölüm oluşturulmamış.')} />
    </View>
  ), [colors, t]);

  const showAddButton = isOwner;

  return (
    <View style={[styles.bgGradient, { backgroundColor: colors.background }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.container}>
        {loading ? (
          <DelayedSpinner style={styles.loadingContainer} />
        ) : (
          <FlatList
            data={chapters}
            keyExtractor={(item) => item.id}
            // iOS: starts below the see-through header (SCROLL_EDGE_HEADER).
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={[
              styles.listContent,
              chapters.length === 0 ? { flexGrow: 1 } : { paddingBottom: listBottomInset + (showAddButton ? FAB_SPACE : 0) },
            ]}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={true}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={7}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            }
            ListHeaderComponent={listHeader}
            ListEmptyComponent={listEmpty}
            renderItem={renderChapterItem}
          />
        )}
        {showAddButton && (
          <AnimatedPressable
            style={[styles.fab, addChapterAnimatedStyle, { bottom: insets.bottom + 24 }]}
            disabled={adding}
            accessibilityRole="button"
            accessibilityLabel={t('chapters.addChapter', 'Bölüm ekle')}
            onPressIn={() => {
              isPressed.value = 1;
            }}
            onPressOut={() => {
              isPressed.value = 0;
            }}
            onPress={() => {
              triggerHaptic('light');
              requestAnimationFrame(() => {
                handleAddChapter();
              });
            }}
          >
            <LinearGradient
              colors={['#F98A21', '#FF6B35']}
              locations={[0, 0.99]}
              style={styles.fabGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
            >
              {adding ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <PhosphorIcon icon={ICONS.add} size={22} color="#FFFFFF" />
              )}
              <Text style={styles.fabLabel} numberOfLines={1}>{t('chapters.addChapter', 'Bölüm ekle')}</Text>
            </LinearGradient>
          </AnimatedPressable>
        )}
        <ChapterNameSheet chapter={renaming} onClose={() => setRenaming(null)} onSave={handleRename} />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  bgGradient: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  unassignedWrap: {
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
    marginTop: 20,
    marginBottom: 8,
    marginLeft: 4,
  },
  emptyStateContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 25,
    minHeight: 300,
  },
  editButtons: { flexDirection: 'row', gap: 8 },
  editButton: { width: 36, height: 36, borderRadius: 10, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  deleteButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderCurve: 'continuous',
    backgroundColor: 'rgba(235,87,87,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Same pill as DeckDetail's "Kart Ekle".
  fab: {
    position: 'absolute',
    right: 20,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#F98A21', // solid base under the gradient: cheap iOS shadow
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  fabGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  fabLabel: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    color: '#FFFFFF',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 200,
    flexDirection: 'column',
    marginTop: -120,
  },
});
