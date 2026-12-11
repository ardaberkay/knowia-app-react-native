import { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Switch, Pressable, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { ProfileMenuCard } from './ProfileScreen';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { typography, fonts } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import CommunityDeckCard from '../../components/ui/CommunityDeckCard';
import CommunityDeckSkeleton from '../../components/skeleton/CommunityDeckSkeleton';
import WidgetPreview from '../../components/ui/WidgetPreview';
import { getDecksByIds, withKnowiaAuthor } from '../../services/DeckService';
import {
  getWidgetDecks,
  getWidgetSettings,
  getWidgetPreviewCard,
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
 * card style, picked on pictures of the widget; the decks the widget shows;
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

  const load = useCallback(async () => {
    if (!userId) return;
    const [d, s, c] = await Promise.all([getWidgetDecks(userId), getWidgetSettings(userId), getWidgetPreviewCard(userId)]);
    setDecks(d);
    setSettings(s);
    setCard(c);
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
  const modes = [
    { value: 'open', label: t('widget.modeOpen', 'Soru ve cevap') },
    { value: 'flip', label: t('widget.modeFlip', 'Cevabı görmek için çevir') },
  ];

  const sectionTitle = (text) => (
    <Text style={[typography.styles.footnote, styles.sectionTitle, { color: colors.muted }]}>{text}</Text>
  );
  const note = (text) => (
    <Text style={[typography.styles.footnote, styles.note, { color: colors.muted }]}>{text}</Text>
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
    deckSection = (
      <View style={[styles.empty, { backgroundColor: colors.cardBackground }]}>
        <Text style={[typography.styles.subhead, { color: colors.subtext }]}>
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
        <View style={styles.modes}>
          {modes.map(({ value, label }) => {
            const selected = settings.mode === value;
            return (
              <Pressable
                key={value}
                style={styles.mode}
                onPress={() => {
                  triggerHaptic('selection');
                  update({ mode: value });
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={label}
              >
                <View style={[styles.modeFrame, { borderColor: selected ? colors.buttonColor : 'transparent' }]}>
                  <WidgetPreview card={previewCard} mode={value} size="small" />
                </View>
                <View style={styles.modeLabelRow}>
                  <PhosphorIcon
                    icon={selected ? ICONS.valid : ICONS.check}
                    size={16}
                    color={selected ? colors.buttonColor : 'transparent'}
                  />
                  <Text
                    style={[styles.modeLabel, { color: selected ? colors.text : colors.muted }]}
                    numberOfLines={2}
                  >
                    {label}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        {Platform.OS === 'ios'
          ? note(t('widget.modeNoteIos', 'Bir widget için ayrı bir görünüm de seçebilirsin: widget\'a basılı tut ve "Widget\'ı Düzenle"ye dokun.'))
          : null}

        <View style={styles.gap} />
        {sectionTitle(t('widget.decksTitle', "Widget'taki desteler"))}
        {deckSection}
        {note(t('widget.decksNote', 'Kartlar seçtiğin destelerden karışık gelir ve 30 dakikada bir değişir. Uygulamadan her çıktığında yeni kartlar hazırlanır.'))}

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
        {note(t('widget.useLearnedNote', 'Seçtiğin destelerdeki tüm kartları öğrendiğinde widget öğrenilmiş kartları göstermeye devam eder.'))}
      </ScrollView>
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
  note: {
    marginHorizontal: 16,
    marginTop: 8,
  },
  modes: {
    flexDirection: 'row',
    gap: 12,
  },
  mode: {
    flex: 1,
  },
  // The selection ring sits outside the widget picture.
  modeFrame: {
    borderWidth: 2,
    borderRadius: 26,
    borderCurve: 'continuous',
    padding: 3,
  },
  modeLabelRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 4,
    marginTop: 8,
    paddingHorizontal: 4,
  },
  modeLabel: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13,
  },
  deckCards: {
    marginHorizontal: -8,
  },
  empty: {
    borderRadius: 26,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  gap: {
    height: 24,
  },
});
