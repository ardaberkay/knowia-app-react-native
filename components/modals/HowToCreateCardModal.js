import { useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Reanimated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import StepGuideSheet from './StepGuideSheet';
import { Image } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { CATEGORY_DECOR_COLOR, STUDY_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { getCategoryDecorIcon } from '../../theme/icons';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { useTheme } from '../../theme/theme';

const LANGUAGE = 1; // sort_order of the example card's category
const FLIP = { duration: 520, easing: Easing.inOut(Easing.cubic) };

/** One side of the example card. */
function Face({ width, height, colors, children }) {
  const iconSize = width * 0.62;
  return (
    <LinearGradient
      colors={getCategoryColors(colors, LANGUAGE)}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.face, { width, height }]}
    >
      <LinearGradient colors={STUDY_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
      <PhosphorIcon
        icon={getCategoryDecorIcon(LANGUAGE)}
        size={iconSize}
        color={CATEGORY_DECOR_COLOR}
        style={[styles.decor, { right: -iconSize * 0.34, top: height * 0.3 }]}
      />
      {children}
    </LinearGradient>
  );
}

function CardGuideArt({ step, height }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { width: screenWidth } = useWindowDimensions();
  const question = t('howToCreateCard.exQuestion', 'mushroom');
  const answer = t('howToCreateCard.exAnswer', 'mantar');

  // Step 2 turns the card around, as a tap does while studying.
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withTiming(step === 0 ? 0 : 1, FLIP);
  }, [step, turn]);
  const frontStyle = useAnimatedStyle(() => ({ transform: [{ perspective: 900 }, { rotateY: `${turn.value * 180}deg` }] }));
  const backStyle = useAnimatedStyle(() => ({ transform: [{ perspective: 900 }, { rotateY: `${turn.value * 180 + 180}deg` }] }));

  if (step === 2) {
    const pairWidth = Math.min((screenWidth - 40 - 12) / 2, 164);
    const pairHeight = Math.min(pairWidth * 1.36, height - 16);
    const image = Math.min(pairWidth - 32, pairHeight * 0.58);
    return (
      <Reanimated.View entering={FadeIn.duration(260)} style={styles.pair}>
        <View style={styles.tiltLeft}>
          <Face width={pairWidth} height={pairHeight} colors={colors}>
            <Image source={require('../../assets/images/guide_mushroom.webp')} style={[styles.image, { width: image, height: image }]} contentFit="cover" />
            <Text style={[styles.textMedium, styles.imageCaption]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{question}</Text>
          </Face>
        </View>
        <View style={styles.tiltRight}>
          <Face width={pairWidth} height={pairHeight} colors={colors}>
            <Text style={styles.textMedium} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{answer}</Text>
            <View style={styles.divider} />
            <Text style={styles.textSmall}>{t('howToCreateCard.exExample', 'The mushroom grows under the tree.')}</Text>
            <View style={styles.divider} />
            <Text style={styles.textSmall} numberOfLines={2}>{t('howToCreateCard.exNote', 'Çoğulu: mushrooms')}</Text>
          </Face>
        </View>
      </Reanimated.View>
    );
  }

  const cardHeight = height - 16;
  const cardWidth = cardHeight / 1.36;
  const behind = { width: cardWidth, height: cardHeight, backgroundColor: getCategoryColors(colors, LANGUAGE)[1] };
  return (
    <View style={{ width: cardWidth, height: cardHeight, marginTop: 8 }}>
      <View style={[styles.behind, behind, styles.behindLeft]} />
      <View style={[styles.behind, behind, styles.behindRight]} />
      <Reanimated.View style={[styles.side, frontStyle]}>
        <Face width={cardWidth} height={cardHeight} colors={colors}>
          <Text style={styles.textLarge} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{question}</Text>
        </Face>
      </Reanimated.View>
      <Reanimated.View style={[styles.side, backStyle]}>
        <Face width={cardWidth} height={cardHeight} colors={colors}>
          <Text style={styles.textLarge} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{answer}</Text>
        </Face>
      </Reanimated.View>
    </View>
  );
}

/** How to create a card: the card form's guide. */
export default function HowToCreateCardModal({ isVisible, onClose }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const artHeight = height < 720 ? 240 : 296;

  const steps = [
    { title: t('howToCreateCard.questionTitle', 'Soruyu yaz'), text: t('howToCreateCard.questionText', 'Çalışırken önce bu yüzü görürsün.') },
    { title: t('howToCreateCard.answerTitle', 'Cevabı yaz'), text: t('howToCreateCard.answerText', 'Karta dokununca döner ve bunu görürsün.') },
    { title: t('howToCreateCard.extrasTitle', 'Görsel, örnek ve not ekle'), text: t('howToCreateCard.extrasText', 'Üçü de isteğe bağlı. Kartı akılda tutmanı kolaylaştırır.') },
  ];

  return (
    <StepGuideSheet
      isVisible={isVisible}
      onClose={onClose}
      steps={steps}
      artHeight={artHeight}
      renderArt={(step) => <CardGuideArt step={step} height={artHeight} />}
    />
  );
}

const styles = StyleSheet.create({
  face: { borderRadius: 22, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  decor: { position: 'absolute', transform: [{ rotate: '-10deg' }] },
  side: { position: 'absolute', top: 0, left: 0, backfaceVisibility: 'hidden' },
  behind: { position: 'absolute', borderRadius: 22, opacity: 0.45 },
  behindLeft: { transform: [{ rotate: '-4deg' }] },
  behindRight: { transform: [{ rotate: '5deg' }] },
  pair: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  tiltLeft: { transform: [{ rotate: '-3deg' }] },
  tiltRight: { marginTop: 10, transform: [{ rotate: '3deg' }] },
  image: { borderRadius: 16 },
  imageCaption: { marginTop: 10 },
  divider: { width: '86%', height: 1, marginVertical: 11, backgroundColor: 'rgba(255, 255, 255, 0.22)' },
  textLarge: { color: '#fff', textAlign: 'center', fontSize: fontSizes.title2, fontFamily: fonts.semibold },
  textMedium: { color: '#fff', textAlign: 'center', fontSize: fontSizes.bodyLarge, fontFamily: fonts.semibold },
  textSmall: { color: '#fff', textAlign: 'center', fontSize: fontSizes.footnote, lineHeight: lineHeights.footnote, fontFamily: fonts.medium },
});
