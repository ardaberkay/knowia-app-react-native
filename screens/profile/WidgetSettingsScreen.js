import { useEffect, useState, useCallback, useRef, useLayoutEffect } from 'react';
import { View, StyleSheet, ScrollView, Switch, Platform, TouchableOpacity } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { ProfileMenuCard } from './ProfileScreen';
import { typography, fonts } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import CommunityDeckCard from '../../components/ui/CommunityDeckCard';
import CommunityDeckSkeleton from '../../components/skeleton/CommunityDeckSkeleton';
import { WidgetShowcase, WIDGET_PALETTE } from '../../components/ui/WidgetPreview';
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
  WIDGET_COLORS,
} from '../../services/WidgetService';

// Deck rows of the last visit, so coming back draws the cards at once.
const rowsCache = {};

/**
 * Widget page (from the widget card on Profile): the
 * card style, picked in rows under a picture of the widget; the decks the widget shows;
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
  const MODES = [
    { key: 'open', title: t('widget.modeOpenShort', 'Açık kart'), desc: t('widget.modeOpen', 'Soru ve cevap') },
    { key: 'flip', title: t('widget.modeFlipShort', 'Çevirmeli'), desc: t('widget.modeFlip', 'Cevabı görmek için çevir') },
  ];

  // Section header as on Home / Kitaplığım: orange icon and title.
  const sectionHeader = (icon, text, style) => (
    <View style={[styles.sectionHeader, style]}>
      <PhosphorIcon icon={icon} size={22} color={colors.buttonColor} />
      <Text style={[typography.styles.title3, { color: colors.text, flex: 1 }]} numberOfLines={1}>{text}</Text>
    </View>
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
          {t('widget.noDecksHint', 'Bir destenin ⋯ menüsünden ekle')}
        </Text>
        {/* The menu item to look for, drawn like one (not a button). */}
        <View style={[styles.menuItemHint, { backgroundColor: colors.cardBackground }]} pointerEvents="none">
          <PhosphorIcon icon={ICONS.widgetAdd} size={16} color={colors.text} />
          <Text style={[typography.styles.subhead, { color: colors.text }]} numberOfLines={1}>
            {t('widget.showInWidget', "Widget'ta göster")}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('selection');
            navigation.navigate('MainTabs', { screen: 'Library' });
          }}
          activeOpacity={0.6}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          style={styles.goToDecks}
        >
          <Text style={[typography.styles.headline, { color: colors.buttonColor }]}>
            {t('widget.goToDecks', 'Destelerime git')}
          </Text>
          <PhosphorIcon icon={ICONS.chevronRight} size={14} color={colors.buttonColor} />
        </TouchableOpacity>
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
        {sectionHeader(ICONS.widget, t('widget.modeTitle', 'Kart görünümü'))}
        <WidgetShowcase card={previewCard} mode={settings.mode} color={settings.color} />
        {/* The two styles as rows, like the daily goal choices: title, one line, a check. */}
        <View style={[styles.modeCard, { backgroundColor: colors.cardBackground }]}>
          {MODES.map((mode, index) => {
            const selected = settings.mode === mode.key;
            return (
              <TouchableOpacity
                key={mode.key}
                activeOpacity={0.6}
                onPress={() => {
                  if (selected) return;
                  triggerHaptic('selection');
                  update({ mode: mode.key });
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[
                  styles.modeRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[typography.styles.headline, { color: selected ? colors.buttonColor : colors.text }]}>
                    {mode.title}
                  </Text>
                  <Text style={[typography.styles.subhead, { color: colors.muted }]} numberOfLines={1}>
                    {mode.desc}
                  </Text>
                </View>
                {selected ? <PhosphorIcon icon={ICONS.check} size={22} color={colors.buttonColor} /> : null}
              </TouchableOpacity>
            );
          })}
        </View>
        {/* Colour: one row of swatches, the picked one ringed in orange. */}
        <View style={[styles.colorCard, { backgroundColor: colors.cardBackground }]}>
          <Text style={[typography.styles.headline, { color: colors.text, flex: 1 }]} numberOfLines={1}>
            {t('widget.colorTitle', 'Renk')}
          </Text>
          {WIDGET_COLORS.map((key) => {
            const selected = (settings.color || 'dark') === key;
            return (
              <TouchableOpacity
                key={key}
                activeOpacity={0.7}
                hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
                onPress={() => {
                  if (selected) return;
                  triggerHaptic('selection');
                  update({ color: key });
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={t(`widget.colors.${key}`)}
                style={[styles.swatchRing, { borderColor: selected ? colors.buttonColor : 'transparent' }]}
              >
                <View style={[styles.swatch, { backgroundColor: WIDGET_PALETTE[key].bg }]} />
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.gap} />
        {sectionHeader(ICONS.deck, t('library.decksSection', 'Desteler'), styles.decksHeader)}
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
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  colorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 10,
    borderRadius: 26,
    borderCurve: 'continuous',
  },
  swatchRing: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  decksHeader: {
    marginBottom: 16,
  },
  modeCard: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  deckCards: {
    marginHorizontal: -8,
  },
  empty: {
    paddingVertical: 20,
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
  menuItemHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  goToDecks: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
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
          <Text style={[typography.styles.title2, { color: colors.text, flex: 1, fontFamily: fonts.bold }]} numberOfLines={2}>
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
                <View style={[sheetStyles.number, { backgroundColor: colors.buttonColor + '22' }]}>
                  <Text style={[sheetStyles.numberText, { color: colors.buttonColor }]}>{index + 1}</Text>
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
    fontSize: 13,
    fontFamily: fonts.bold,
  },
});
