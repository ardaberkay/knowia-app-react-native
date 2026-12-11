import { useEffect, useState, useCallback, useRef, useLayoutEffect } from 'react';
import { View, StyleSheet, ScrollView, Switch, Platform, Animated, TouchableOpacity } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { ProfileMenuCard } from './ProfileScreen';
import { typography } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import CommunityDeckCard from '../../components/ui/CommunityDeckCard';
import CommunityDeckSkeleton from '../../components/skeleton/CommunityDeckSkeleton';
import { WidgetShowcase } from '../../components/ui/WidgetPreview';
import SegmentedControl from '../../components/ui/SegmentedControl';
import { getDecksByIds, withKnowiaAuthor } from '../../services/DeckService';
import {
  getWidgetDecks,
  getWidgetSettings,
  getWidgetPreviewCard,
  getWidgetPackState,
  peekWidgetPackState,
  peekWidgetDecks,
  peekWidgetSettings,
  peekWidgetPreviewCard,
  sampleWidgetCard,
  setDeckInWidget,
  setWidgetSettings,
  subscribeWidgetChanges,
} from '../../services/WidgetService';

// Deck rows of the last visit, so coming back draws the cards at once.
const rowsCache = {};

/**
 * Profile › Settings › Widget (also from the widget section on Profile): the
 * card style, picked with tabs over a picture of the widget; the decks the widget shows;
 * "continue with learned cards". On iOS one widget can still pick its own
 * style (long press › Edit Widget). The widget's "all learned" state opens
 * this screen (knowia://widget-settings).
 */
export default function WidgetSettingsScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const navigation = useNavigation();

  // Start from what is already known, so nothing pops in after a moment.
  const [decks, setDecks] = useState(() => peekWidgetDecks(userId));
  const [deckRows, setDeckRows] = useState(() => rowsCache[userId] ?? null);
  const [settings, setSettings] = useState(() => peekWidgetSettings(userId) || { mode: 'open', useLearned: false });
  const [card, setCard] = useState(() => peekWidgetPreviewCard());
  const [packState, setPackState] = useState(() => peekWidgetPackState());

  // Header (i): how to put the widget on the home / lock screen.
  const howToRef = useRef(null);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('selection');
            howToRef.current?.present();
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={t('widget.howToTitle', 'Widget nasıl eklenir?')}
        >
          <PhosphorIcon icon={ICONS.info} size={22} color={colors.text} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, colors.text, t]);

  const load = useCallback(async () => {
    if (!userId) return;
    const [d, s, c, st] = await Promise.all([
      getWidgetDecks(userId),
      getWidgetSettings(userId),
      getWidgetPreviewCard(userId),
      getWidgetPackState(userId),
    ]);
    setDecks(d);
    setSettings(s);
    setCard(c);
    setPackState(st);
    try {
      const rows = await getDecksByIds(d.map((x) => x.id));
      rowsCache[userId] = rows;
      setDeckRows(rows);
    } catch (e) {
      if (__DEV__) console.warn('Widget decks could not be loaded:', e?.message || e);
    }
  }, [userId]);

  useEffect(() => {
    load();
    return subscribeWidgetChanges(load);
  }, [load]);

  const removeDeck = (deck) => {
    triggerHaptic('light');
    setDecks((list) => (list || []).filter((d) => d.id !== deck.id));
    setDeckRows((rows) => {
      const next = rows ? rows.filter((d) => d.id !== deck.id) : rows;
      if (next) rowsCache[userId] = next;
      return next;
    });
    setDeckInWidget(userId, deck, false);
  };

  const update = (patch) => {
    setSettings((s) => ({ ...s, ...patch }));
    setWidgetSettings(userId, patch);
  };

  const switchProps = (value) => ({
    trackColor: { false: '#ccc', true: '#5AA3F0' },
    thumbColor: value ? colors.secondary : '#f4f3f4',
    ios_backgroundColor: '#ccc',
  });

  const previewCard = card || sampleWidgetCard();
  const MODES = ['open', 'flip'];
  const segments = [
    { key: 'open', label: t('widget.modeOpenShort', 'Açık kart') },
    { key: 'flip', label: t('widget.modeFlipShort', 'Çevirmeli') },
  ];
  const modeIndex = Math.max(0, MODES.indexOf(settings.mode));
  const modeProgress = useRef(new Animated.Value(modeIndex)).current;
  useEffect(() => {
    Animated.spring(modeProgress, { toValue: modeIndex, useNativeDriver: true, speed: 20, bounciness: 0 }).start();
  }, [modeIndex, modeProgress]);

  const sectionTitle = (text) => (
    <Text style={[typography.styles.footnote, styles.sectionTitle, { color: colors.muted }]}>{text}</Text>
  );

  // Decks: cards once their rows are here, skeletons of the same size until then.
  let deckSection;
  if (decks === null) {
    deckSection = (
      <View style={styles.deckCards}>
        <CommunityDeckSkeleton />
      </View>
    );
  } else if (decks.length === 0) {
    // Same size as a deck card, so the page doesn't change shape once one is added.
    deckSection = (
      <View style={[styles.empty, { borderColor: '#4A4A4A' }]}>
        <PhosphorIcon icon={ICONS.widgetAdd} size={28} color={colors.muted} />
        <Text style={[typography.styles.subhead, styles.emptyText, { color: colors.muted }]}>
          {t('widget.noDecks', "Henüz deste seçmedin. Bir destenin ⋯ menüsünden \"Widget'ta göster\"e dokun.")}
        </Text>
      </View>
    );
  } else {
    const byId = new Map((deckRows || []).map((row) => [row.id, row]));
    deckSection = (
      <View style={styles.deckCards}>
        {decks.map((deck) => {
          const row = byId.get(deck.id);
          if (!row) return deckRows ? null : <CommunityDeckSkeleton key={deck.id} />;
          return (
            <CommunityDeckCard
              key={deck.id}
              deck={withKnowiaAuthor(row)}
              colors={colors}
              onPress={(d) => navigation.navigate('DeckDetail', { deck: d })}
              cornerAction={{
                icon: ICONS.close,
                label: t('widget.removeFromWidget', "Widget'tan kaldır"),
                onPress: removeDeck,
              }}
            />
          );
        })}
      </View>
    );
  }

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic" showsVerticalScrollIndicator={false}>
        {sectionTitle(t('widget.modeTitle', 'Kart görünümü'))}
        <SegmentedControl
          segments={segments}
          progress={modeProgress}
          onChange={(index) => {
            const mode = MODES[index];
            if (mode && mode !== settings.mode) update({ mode });
          }}
          // Looks like the search bar: faint fill, thin grey border, round.
          height={48}
          trackColor="rgba(255, 255, 255, 0.05)"
          borderColor="#4A4A4A"
          thumbColor="rgba(255, 255, 255, 0.14)"
          inactiveTextColor="#A0A0A0"
          activeTextColor="#FFFFFF"
          style={styles.segmented}
        />
        <WidgetShowcase card={previewCard} mode={settings.mode} />

        <View style={styles.gap} />
        {sectionTitle(t('library.decksSection', 'Desteler'))}
        {deckSection}

        {/* Only when every card in the decks is learned (or it is already on). */}
        {packState === 'allLearned' || settings.useLearned ? (
          <>
            <View style={styles.gap} />
            <ProfileMenuCard
              colors={colors}
              items={[
                {
                  key: 'useLearned',
                  icon: ICONS.answer,
                  label: t('widget.useLearned', 'Öğrenilmiş kartlarla devam et'),
                  right: (
                    <Switch
                      value={!!settings.useLearned}
                      onValueChange={(value) => {
                        triggerHaptic('light');
                        update({ useLearned: value });
                      }}
                      {...switchProps(!!settings.useLearned)}
                    />
                  ),
                },
              ]}
            />
          </>
        ) : null}
      </ScrollView>
      <WidgetHowToSheet sheetRef={howToRef} colors={colors} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginLeft: 16,
    marginBottom: 8,
    textTransform: 'uppercase',
  },

  segmented: {
    marginBottom: 12,
  },
  deckCards: {
    marginHorizontal: -8,
  },
  empty: {
    height: 120,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderStyle: 'dashed',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 24,
  },
  emptyText: {
    textAlign: 'center',
  },
  gap: {
    height: 24,
  },
});

/** How to add the widget: home screen (and lock screen on iOS), per platform. */
function WidgetHowToSheet({ sheetRef, colors }) {
  const { t } = useTranslation();
  const ios = Platform.OS === 'ios';
  const sections = ios
    ? [
        { title: t('widget.howHome', 'Ana ekran'), steps: ['iosHome1', 'iosHome2', 'iosHome3'] },
        { title: t('widget.howLock', 'Kilit ekranı'), steps: ['iosLock1', 'iosLock2', 'iosLock3'] },
      ]
    : [{ title: t('widget.howHome', 'Ana ekran'), steps: ['androidHome1', 'androidHome2', 'androidHome3'] }];

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined}
    >
      <BottomSheetView style={sheetStyles.content}>
        <View style={sheetStyles.header}>
          <Text style={[typography.styles.title2, { color: colors.text, flex: 1 }]} numberOfLines={2}>
            {t('widget.howToTitle', 'Widget nasıl eklenir?')}
          </Text>
          <TouchableOpacity
            onPress={() => sheetRef.current?.dismiss()}
            hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
            accessibilityRole="button"
            accessibilityLabel={t('cardDetail.close', 'Kapat')}
            style={sheetStyles.close}
          >
            <PhosphorIcon icon={ICONS.close} size={24} color={colors.text} />
          </TouchableOpacity>
        </View>
        {sections.map((section) => (
          <View key={section.title} style={sheetStyles.section}>
            <Text style={[typography.styles.headline, { color: colors.text }]}>{section.title}</Text>
            {section.steps.map((key, index) => (
              <View key={key} style={sheetStyles.step}>
                <View style={[sheetStyles.number, { backgroundColor: colors.buttonColor }]}>
                  <Text style={sheetStyles.numberText}>{index + 1}</Text>
                </View>
                <Text style={[typography.styles.body, { color: colors.subtext, flex: 1 }]}>{t(`widget.${key}`)}</Text>
              </View>
            ))}
          </View>
        ))}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const sheetStyles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
    paddingBottom: 28,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 6,
    paddingBottom: 8,
  },
  close: {
    backgroundColor: 'rgba(150, 150, 150, 0.1)',
    padding: 6,
    borderRadius: 99,
  },
  section: {
    marginTop: 14,
    gap: 10,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  number: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  numberText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
