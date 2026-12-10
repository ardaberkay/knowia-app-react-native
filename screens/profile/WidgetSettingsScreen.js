import { useEffect, useState, useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import { View, StyleSheet, ScrollView, Switch, Pressable, Platform } from 'react-native';
import { Text } from '../../components/ui/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { ProfileMenuCard } from './ProfileScreen';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { typography } from '../../theme/typography';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import CommunityDeckCard from '../../components/ui/CommunityDeckCard';
import { getDecksByIds, withKnowiaAuthor } from '../../services/DeckService';
import {
  getWidgetDecks,
  getWidgetSettings,
  setDeckInWidget,
  setWidgetSettings,
  subscribeWidgetChanges,
} from '../../services/WidgetService';

/**
 * Profile › Settings › Widget: the decks the home / lock screen widget shows,
 * "continue with learned cards", and the card style (on iOS a widget can
 * also pick its own: long press › Edit Widget).
 * The widget's "all learned" state opens this screen (knowia://widget-settings).
 */
export default function WidgetSettingsScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;

  const navigation = useNavigation();
  const [decks, setDecks] = useState([]);
  // Full deck rows for the cards (category colours, author, counts).
  const [deckRows, setDeckRows] = useState(null);
  const [settings, setSettings] = useState({ mode: 'open', useLearned: false });

  const load = useCallback(async () => {
    if (!userId) return;
    const [d, s] = await Promise.all([getWidgetDecks(userId), getWidgetSettings(userId)]);
    setDecks(d);
    setSettings(s);
    try {
      setDeckRows(await getDecksByIds(d.map((x) => x.id)));
    } catch (e) {
      if (__DEV__) console.warn('Widget decks could not be loaded:', e?.message || e);
      setDeckRows(null);
    }
  }, [userId]);

  useEffect(() => {
    load();
    return subscribeWidgetChanges(load);
  }, [load]);

  const removeDeck = (deck) => {
    triggerHaptic('light');
    setDecks((list) => list.filter((d) => d.id !== deck.id));
    setDeckRows((rows) => (rows ? rows.filter((d) => d.id !== deck.id) : rows));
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

  const deckItems = decks.map((deck) => ({
    key: deck.id,
    icon: ICONS.deck,
    label: deck.name,
    right: (
      <Pressable
        onPress={() => removeDeck(deck)}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={t('widget.removeFromWidget', "Widget'tan kaldır")}
      >
        <PhosphorIcon icon={ICONS.close} size={18} color={colors.muted} />
      </Pressable>
    ),
  }));

  const modeItems = [
    { value: 'open', label: t('widget.modeOpen', 'Soru ve cevap') },
    { value: 'flip', label: t('widget.modeFlip', 'Cevabı görmek için çevir') },
  ].map(({ value, label }) => ({
    key: `mode-${value}`,
    label,
    onPress: () => {
      triggerHaptic('selection');
      update({ mode: value });
    },
    right: settings.mode === value ? <PhosphorIcon icon={ICONS.check} size={18} color={colors.buttonColor} /> : null,
  }));

  const sectionTitle = (text) => (
    <Text style={[typography.styles.footnote, styles.sectionTitle, { color: colors.muted }]}>{text}</Text>
  );
  const note = (text) => (
    <Text style={[typography.styles.footnote, styles.note, { color: colors.muted }]}>{text}</Text>
  );

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic" showsVerticalScrollIndicator={false}>
        {sectionTitle(t('widget.decksTitle', "Widget'taki desteler"))}
        {deckItems.length > 0 && deckRows ? (
          <View style={styles.deckCards}>
            {deckRows.map((deck) => (
              <CommunityDeckCard
                key={deck.id}
                deck={withKnowiaAuthor(deck)}
                colors={colors}
                onPress={(d) => navigation.navigate('DeckDetail', { deck: d })}
                cornerAction={{
                  icon: ICONS.close,
                  label: t('widget.removeFromWidget', "Widget'tan kaldır"),
                  onPress: removeDeck,
                }}
              />
            ))}
          </View>
        ) : deckItems.length > 0 ? (
          <ProfileMenuCard items={deckItems} colors={colors} />
        ) : (
          <View style={[styles.empty, { backgroundColor: colors.cardBackground }]}>
            <Text style={[typography.styles.subhead, { color: colors.subtext }]}>
              {t('widget.noDecks', "Henüz deste seçmedin. Bir destenin ⋯ menüsünden \"Widget'ta göster\"e dokun.")}
            </Text>
          </View>
        )}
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

        <View style={styles.gap} />
        {sectionTitle(t('widget.modeTitle', 'Kart görünümü'))}
        <ProfileMenuCard items={modeItems} colors={colors} />
        {Platform.OS === 'ios'
          ? note(t('widget.modeNoteIos', 'Bir widget için ayrı bir görünüm de seçebilirsin: widget\'a basılı tut ve "Widget\'ı Düzenle"ye dokun.'))
          : null}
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
