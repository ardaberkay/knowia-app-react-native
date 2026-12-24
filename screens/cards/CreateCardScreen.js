import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import HowToCreateCardModal from '../../components/modals/HowToCreateCardModal';
import CsvUploadModal from '../../components/modals/CsvUploadModal';
import { FormHeader } from '../../components/layout/FormField';
import { CardForm } from '../../components/layout/EditCardForm';
import { WiaUpgradeSheet } from '../../components/modals/WiaSheets';
import { Text } from '../../components/ui/AppText';
import { Image } from '../../components/ui/AppImage';
import { ORANGE_GRADIENT, WiaPill, useCardsText, useRenewalDay } from '../../components/ui/WiaUi';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { useWiaStatus } from '../../services/WiaService';

const HEDGEHOG = require('../../assets/images/create_card_hedgehog.webp');

/** Page intro while Wia is on: what it does here, or how to get more cards. */
function WiaIntro({ status, onUpgrade }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const renewalDay = useRenewalDay(status.renews_at);
  const { is_plus: isPlus, cards_left: left } = status;
  const image = <Image source={HEDGEHOG} style={styles.image} contentFit="contain" />;

  if (left <= 0 && !isPlus) {
    return (
      <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.4 }} style={styles.promo}>
        <View style={styles.text}>
          <Text style={[styles.title, styles.onOrange]}>{t('wia.introOut')}</Text>
          <Text style={[styles.sub, styles.onOrange]}>{t('wia.introOutSub')}</Text>
          <WiaPill onOrange text={t('wia.subscribe')} onPress={onUpgrade} style={styles.button} />
        </View>
        {image}
      </LinearGradient>
    );
  }
  const out = left <= 0;
  const sub = out
    ? t('wia.renewsOn', { day: renewalDay })
    : isPlus ? t('wia.introSub') : t('wia.freeLeft', { cards: cardsText(left) });
  return (
    <View style={styles.intro}>
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.text }]}>{t(out ? 'wia.weekOut' : 'wia.intro')}</Text>
        <Text style={[styles.sub, { color: colors.muted }]}>{sub}</Text>
        {out ? <WiaPill icon={ICONS.deck} text={t('wia.buyCards')} onPress={onUpgrade} style={styles.button} /> : null}
      </View>
      {image}
    </View>
  );
}

/** "Kart Ekle" page (route AddCard): the shared card form under the intro (title in the app bar). */
export default function AddCardScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { deck } = route.params;
  const { t } = useTranslation();
  const [csvModalVisible, setCsvModalVisible] = useState(false);
  const [howToVisible, setHowToVisible] = useState(false);
  const wiaStatus = useWiaStatus();
  const upgradeRef = useRef(null);
  const openUpgrade = () => upgradeRef.current?.present();

  useEffect(() => {
    if (route.params?.openCsvModal) {
      setCsvModalVisible(true);
      navigation.setParams({ openCsvModal: false });
    }
  }, [route.params?.openCsvModal]);

  return (
    <>
      <CsvUploadModal
        isVisible={csvModalVisible}
        onClose={() => setCsvModalVisible(false)}
        onImported={() => {
          // let the sheet slide away, then back to the deck (or open it)
          setTimeout(() => navigation.popTo('DeckDetail', { deck }, { merge: true }), 300);
        }}
        deck={deck}
      />
      <CardForm
        mode="create"
        deck={deck}
        onWiaUpgrade={openUpgrade}
        header={(
          <FormHeader
            text={t('addCard.motivationText', 'Bilgini pekiştirmek için soru-cevap kartları oluştur ve öğrenme sürecini hızlandır.')}
            image={HEDGEHOG}
            top={wiaStatus.enabled ? <WiaIntro status={wiaStatus} onUpgrade={openUpgrade} /> : null}
            onHowTo={() => setHowToVisible(true)}
          />
        )}
      />
      <HowToCreateCardModal isVisible={howToVisible} onClose={() => setHowToVisible(false)} />
      <WiaUpgradeSheet sheetRef={upgradeRef} />
    </>
  );
}

const styles = StyleSheet.create({
  intro: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  promo: { flexDirection: 'row', alignItems: 'center', minHeight: 158, borderRadius: 28, paddingLeft: 20, paddingRight: 10, paddingVertical: 12, overflow: 'hidden' },
  text: { flex: 1, paddingRight: 8 },
  title: { fontSize: fontSizes.bodyLarge, lineHeight: lineHeights.bodyLarge, fontFamily: fonts.semibold },
  sub: { fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular, marginTop: 5 },
  onOrange: { color: '#FFFFFF' },
  button: { marginTop: 12 },
  image: { width: 132, height: 132 },
});
