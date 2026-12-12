import { useEffect, useState, useCallback, useLayoutEffect } from 'react';
import { View, StyleSheet, ScrollView, Switch, Platform, TouchableOpacity } from 'react-native';
import HowToGuideSheet from '../../components/modals/HowToGuideSheet';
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
  const [howToVisible, setHowToVisible] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic('selection');
            setHowToVisible(true);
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
    { key: 'open', title: t('widget.modeOpenShort', 'Açık'), desc: t('widget.modeOpen', 'Soru ve cevap') },
    { key: 'flip', title: t('widget.modeFlipShort', 'Tıkla gör'), desc: t('widget.modeFlip', 'Cevabı görmek için dokun') },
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
        {/* The menu item to look for, drawn like the real one (not a button):
            iOS menus put the SF Symbol after the title, Android the icon first. */}
        <View style={[styles.menuItemHint, { backgroundColor: colors.cardBackground }]} pointerEvents="none">
          {Platform.OS === 'ios' ? null : <PhosphorIcon icon={ICONS.widgetAdd} size={18} color={colors.text} />}
          <Text style={[typography.styles.body, { color: colors.text }]} numberOfLines={1}>
            {t('widget.showInWidget', "Widget'ta göster")}
          </Text>
          {Platform.OS === 'ios' ? <MenuSymbol name="rectangle.stack.badge.plus" color={colors.text} /> : null}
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
        {sectionHeader(ICONS.widget, t('widget.modeTitle', 'Widget görünümü'))}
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
      <WidgetHowToSheet isVisible={howToVisible} onClose={() => setHowToVisible(false)} />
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
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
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

/** An SF Symbol as the native iOS menu draws it (same name as theme/menuIcons.js). */
function MenuSymbol({ name, color }) {
  const { Host, Image: SymbolImage } = require('@expo/ui/swift-ui');
  return (
    <Host matchContents>
      <SymbolImage systemName={name} size={17} color={color} />
    </Host>
  );
}

/**
 * How to add the widget, in the same guide sheet as the deck and card forms:
 * home screen (and lock screen on iOS), then picking decks.
 */
function WidgetHowToSheet({ isVisible, onClose }) {
  const { t } = useTranslation();
  const ios = Platform.OS === 'ios';
  const decksStep = {
    icon: ICONS.deck,
    title: t('widget.guide.decksTitle', 'Destelerini seç'),
    description: t('widget.guide.decksDesc', "Widget'ın göstereceği desteleri bir destenin ⋯ menüsündeki Widget'ta göster ile ekle."),
  };
  const steps = ios
    ? [
        { icon: ICONS.edit, title: t('widget.guide.homeEditTitle', 'Düzenleme moduna geç'), description: t('widget.guide.homeEditDesc') },
        { icon: ICONS.add, title: t('widget.guide.homeAddTitle', "Widget'ı ekle"), description: t('widget.guide.homeAddDesc') },
        { icon: ICONS.locked, title: t('widget.guide.lockTitle', 'Kilit ekranına ekle'), description: t('widget.guide.lockDesc') },
        decksStep,
      ]
    : [
        { icon: ICONS.widget, title: t('widget.guide.androidListTitle', 'Widget listesini aç'), description: t('widget.guide.androidListDesc') },
        { icon: ICONS.add, title: t('widget.guide.androidAddTitle', "Widget'ı ekle"), description: t('widget.guide.androidAddDesc') },
        decksStep,
      ];

  return (
    <HowToGuideSheet
      isVisible={isVisible}
      onClose={onClose}
      title={t('widget.howToTitle', 'Widget nasıl eklenir?')}
      intro={t('widget.guide.intro', 'Kartların ana ekranında dursun, uygulamayı açmadan tekrar et.')}
      steps={steps}
      tip={ios ? t('widget.guide.tipIos') : t('widget.guide.tipAndroid')}
    />
  );
}
