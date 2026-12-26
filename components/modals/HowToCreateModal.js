import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Reanimated, { FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import StepGuideSheet from './StepGuideSheet';
import { DeckCard } from '../lists/DeckList';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { CARD_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { CATEGORY_ICONS, ICONS, getCategoryDecorIcon, getCategoryIcon } from '../../theme/icons';
import { fontSizes, fonts } from '../../theme/typography';
import { useTheme } from '../../theme/theme';
import { appLanguageName } from '../../lib/i18n';

const HISTORY = 4; // sort_order of the example deck's category
const NO_CATEGORY_COLORS = ['#6E6E70', '#3C3C3E'];
const CARD_RATIO = 1.32;
const EXTRA_HEIGHT = 112;
const EXTRA_GAP = 14;
const TYPING_MS = 70;
const noop = () => {};

/** The example name being typed: letter by letter, once, when the step opens. */
const useTyping = (text, typing) => {
  const letters = useMemo(() => Array.from(text), [text]);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!typing) return undefined;
    setCount(0);
    const timer = setInterval(() => setCount((n) => {
      if (n >= letters.length) clearInterval(timer);
      return Math.min(n + 1, letters.length);
    }), TYPING_MS);
    return () => clearInterval(timer);
  }, [typing, letters]);
  return typing ? `${letters.slice(0, count).join('')}|` : text;
};

const DetailRow = ({ icon, label, value, colors, divided }) => (
  <View style={[styles.detailRow, divided && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
    <PhosphorIcon icon={icon} size={19} color={colors.muted} />
    <Text style={[styles.detailLabel, { color: colors.text }]} numberOfLines={1}>{label}</Text>
    <Text style={[styles.detailValue, { color: colors.muted }]} numberOfLines={1}>{value}</Text>
  </View>
);

function DeckGuideArt({ step, active, cardWidth }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const name = t('howToCreate.exName', 'Roma Tarihi');
  const typedName = useTyping(name, active && step === 0);

  const deck = {
    id: 'guide',
    name: typedName,
    to_name: t('howToCreate.exTopic', 'Önemli Olaylar'),
    card_count: step === 3 ? 2 : 0,
    chapter_count: 0,
  };
  const gradient = getCategoryColors(colors, HISTORY);
  // The category's colour comes over the plain card on the second step.
  const coloured = useSharedValue(0);
  useEffect(() => {
    coloured.value = withTiming(step > 0 ? 1 : 0, { duration: 260 });
  }, [coloured, step]);
  const colouredStyle = useAnimatedStyle(() => ({ opacity: coloured.value }));

  const cardHeight = cardWidth * CARD_RATIO;
  const renderCard = (gradientColors, categoryIcon) => (
    <DeckCard
      deck={deck}
      onPress={noop}
      onToggleFavorite={noop}
      isInitiallyFavorite={false}
      colors={colors}
      variant="myDecks"
      compact
      gradientColors={gradientColors}
      categoryIcon={categoryIcon}
      cardStyle={styles.card}
      height={cardHeight}
      iconDimensions={ICON_DIMENSIONS}
    />
  );
  const cards = [
    [t('howToCreate.exQuestion1', 'Roma ne zaman kuruldu?'), t('howToCreate.exAnswer1', 'MÖ 753')],
    [t('howToCreate.exQuestion2', 'İlk imparator kim?'), t('howToCreate.exAnswer2', 'Augustus')],
  ];

  return (
    <>
      <View style={{ width: cardWidth, height: cardHeight }}>
        {renderCard(NO_CATEGORY_COLORS, null)}
        <Reanimated.View style={[StyleSheet.absoluteFill, colouredStyle]}>
          {renderCard(gradient, getCategoryDecorIcon(HISTORY))}
        </Reanimated.View>
      </View>

      {step > 0 ? (
        <Reanimated.View key={step} entering={FadeIn.duration(260)} style={styles.extra}>
          {step === 1 ? (
            <View style={styles.categories}>
              {Object.keys(CATEGORY_ICONS).map(Number).map((sortOrder) => (
                <View key={sortOrder} style={[styles.ring, sortOrder === HISTORY && { borderColor: colors.text }]}>
                  <LinearGradient colors={getCategoryColors(colors, sortOrder)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.circle}>
                    <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={17} color="#fff" />
                  </LinearGradient>
                </View>
              ))}
            </View>
          ) : null}
          {step === 2 ? (
            <>
              <DetailRow icon={ICONS.language} label={t('create.language', 'Deste dili')} value={appLanguageName(i18n.language)} colors={colors} />
              <DetailRow icon={ICONS.description} label={t('create.description', 'Açıklama')} value={t('howToCreate.exAbout', "Roma'nın önemli olayları")} colors={colors} divided />
            </>
          ) : null}
          {step === 3 ? cards.map(([question, answer]) => (
            <LinearGradient key={question} colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.cardRow}>
              <LinearGradient colors={CARD_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
              <Text style={styles.cardQuestion} numberOfLines={1}>{question}</Text>
              <Text style={styles.cardAnswer} numberOfLines={1}>{answer}</Text>
            </LinearGradient>
          )) : null}
        </Reanimated.View>
      ) : null}
    </>
  );
}

/** How to create a deck: the deck form's guide. */
export default function HowToCreateModal({ isVisible, onClose }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  // a smaller deck on short phones, so the whole guide fits without scrolling
  const cardWidth = height < 720 ? 132 : 160;

  const steps = [
    { title: t('howToCreate.nameTitle', 'Deste adını yaz'), text: t('howToCreate.nameText', 'Alta karşılığını ya da konusunu ekleyebilirsin.') },
    { title: t('howToCreate.categoryTitle', 'Kategorisini seç'), text: t('howToCreate.categoryText', 'Destenin rengi ve simgesi buradan gelir.') },
    { title: t('howToCreate.detailsTitle', 'Dilini ve açıklamasını ekle'), text: t('howToCreate.detailsText', 'Dil, kartların doğru sesle okunmasını sağlar.') },
    { title: t('howToCreate.cardsTitle', 'Sonra kartlarını ekle'), text: t('howToCreate.cardsText', 'Tek tek yaz ya da CSV ile topluca yükle.') },
  ];

  return (
    <StepGuideSheet
      isVisible={isVisible}
      onClose={onClose}
      steps={steps}
      artHeight={cardWidth * CARD_RATIO + EXTRA_GAP + EXTRA_HEIGHT}
      renderArt={(step, active) => <DeckGuideArt step={step} active={active} cardWidth={cardWidth} />}
    />
  );
}

const ICON_DIMENSIONS = { verticalIconSize: 120 };

const styles = StyleSheet.create({
  card: { width: '100%', borderRadius: 18, overflow: 'hidden' },
  extra: { width: '100%', maxWidth: 360, height: EXTRA_HEIGHT, marginTop: EXTRA_GAP },
  categories: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  ring: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  detailRow: { height: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  detailLabel: { fontSize: fontSizes.subhead, fontFamily: fonts.medium },
  detailValue: { flex: 1, textAlign: 'right', fontSize: fontSizes.subhead, fontFamily: fonts.regular },
  cardRow: { height: 50, marginBottom: 8, borderRadius: 14, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  cardQuestion: { flex: 1, color: '#fff', fontSize: fontSizes.subhead, fontFamily: fonts.semibold },
  cardAnswer: { flexShrink: 1, color: '#fff', fontSize: fontSizes.subhead, fontFamily: fonts.regular },
});
