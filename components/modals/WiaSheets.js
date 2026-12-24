import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { BottomSheetModal, BottomSheetScrollView, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import * as WebBrowser from 'expo-web-browser';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Text } from '../ui/AppText';
import { Image } from '../ui/AppImage';
import PhosphorIcon from '../ui/PhosphorIcon';
import TopGlow from '../ui/TopGlow';
import { WIA_IMAGES, useCardsText } from '../ui/WiaUi';
import { useSnackbarHelpers } from '../ui/Snackbar';
import CreateButton from '../tools/CreateButton';
import { FormField } from '../layout/FormField';
import { useTheme } from '../../theme/theme';
import { ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts, lineHeights } from '../../theme/typography';
import { DECK_LIMITS } from '../../lib/limits';
import { triggerHaptic } from '../../lib/hapticManager';
import {
  buyWiaOffer, getWiaOffers, refreshWiaStatus, restoreWiaPurchases, useWiaStatus,
} from '../../services/WiaService';
import { useAuth } from '../../contexts/AuthContext';

/*
 * Bottom sheets of Wia. Each takes a sheetRef; open with sheetRef.current.present().
 *   WiaConsentSheet  once, before anything is sent
 *   WiaUpgradeSheet  Knowia Plus, or card packs for subscribers
 *   WiaDeckSheet     name / other side / description of a deck not saved yet
 */

const LINKS = {
  privacy: 'https://www.knowia.online/policy',
  terms: 'https://www.knowia.online/terms',
};
const openLink = (url) => WebBrowser.openBrowserAsync(url).catch(() => {});
const useSheetBackground = () => {
  const { colors } = useTheme();
  return Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined; // iOS: system Liquid Glass
};

function CloseButton({ sheetRef, style }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <TouchableOpacity
      onPress={() => sheetRef.current?.dismiss()}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={t('cardDetail.close', 'Kapat')}
      style={[styles.close, { backgroundColor: colors.iconBackground }, style]}
    >
      <PhosphorIcon icon={ICONS.close} size={18} color={colors.text} />
    </TouchableOpacity>
  );
}

// ─── Consent ───

const CONSENT_ROWS = [
  { key: 'consentAi', icon: ICONS.wia },
  { key: 'consentSent', icon: ICONS.sentData },
  { key: 'consentKept', icon: ICONS.keptData },
  { key: 'consentCheck', icon: { name: 'eye', weight: 'fill' } },
];

export function WiaConsentSheet({ sheetRef, onAccept }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const backgroundStyle = useSheetBackground();
  return (
    <BottomSheetModal ref={sheetRef} enablePanDownToClose backgroundStyle={backgroundStyle}>
      <BottomSheetView style={styles.consent}>
        <Text style={[typography.styles.title2, styles.centerText, { color: colors.text }]}>{t('wia.consentTitle')}</Text>
        <View style={styles.consentRows}>
          {CONSENT_ROWS.map(({ key, icon }) => (
            <View key={key} style={styles.consentRow}>
              <View style={[styles.consentIcon, { backgroundColor: colors.iconBackground }]}>
                <PhosphorIcon icon={icon} size={20} color={colors.buttonColor} />
              </View>
              <View style={styles.flex}>
                <Text style={[typography.styles.headline, { color: colors.text }]}>{t(`wia.${key}`)}</Text>
                <Text style={[styles.consentSub, { color: colors.muted }]}>{t(`wia.${key}Sub`)}</Text>
              </View>
            </View>
          ))}
        </View>
        <CreateButton
          style={styles.wide}
          text={t('wia.consentAccept')}
          onPress={() => { sheetRef.current?.dismiss(); onAccept(); }}
        />
        <TouchableOpacity onPress={() => sheetRef.current?.dismiss()} style={styles.later} accessibilityRole="button">
          <Text style={[styles.laterText, { color: colors.muted }]}>{t('wia.consentLater')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => openLink(LINKS.privacy)} hitSlop={10} accessibilityRole="link">
          <Text style={[styles.legal, styles.underline, { color: colors.muted }]}>{t('profile.privacy', 'Gizlilik Politikası')}</Text>
        </TouchableOpacity>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

// ─── Knowia Plus / card packs ───

function Benefit({ icon, text }) {
  const { colors } = useTheme();
  return (
    <View style={styles.benefit}>
      <PhosphorIcon icon={icon} size={19} color={colors.buttonColor} />
      <Text style={[styles.benefitText, { color: colors.text }]}>{text}</Text>
    </View>
  );
}

function Offer({ title, sub, price, priceSub, tag, selected, onPress }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      onPress={() => { triggerHaptic('selection'); onPress(); }}
      activeOpacity={0.8}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={[styles.offer, { borderColor: selected ? colors.buttonColor : colors.progressBar }, selected && styles.offerOn]}
    >
      {tag ? (
        <View style={[styles.tag, { backgroundColor: colors.buttonColor }]}>
          <Text style={styles.tagText}>{tag}</Text>
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text style={[styles.offerTitle, { color: colors.text }]}>{title}</Text>
        {sub ? <Text style={[styles.offerSub, { color: colors.muted }]}>{sub}</Text> : null}
      </View>
      <View style={styles.offerPrice}>
        <Text style={[styles.offerTitle, { color: colors.text }]}>{price}</Text>
        {priceSub ? <Text style={[styles.offerSub, { color: colors.muted }]}>{priceSub}</Text> : null}
      </View>
    </TouchableOpacity>
  );
}

const CARDS_IN_A_DECK = 20;

/** Knowia Plus for free users, card packs for subscribers. onDone: bought. */
export function WiaUpgradeSheet({ sheetRef, onDone }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const backgroundStyle = useSheetBackground();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { showError } = useSnackbarHelpers();
  const { is_plus: isPlus, cards_left: cardsLeft, weekly_cards: weeklyCards } = useWiaStatus();
  const [opened, setOpened] = useState(false);
  const [picked, setPicked] = useState(null);
  const [buying, setBuying] = useState(false);
  const { data: offers, isLoading } = useQuery({
    queryKey: ['wiaOffers'],
    // undefined isn't a valid query result, null is
    queryFn: async () => (await getWiaOffers()) ?? null,
    enabled: opened,
  });

  const plans = !offers ? [] : isPlus
    ? offers.packs.map((pack) => ({
      id: pack.id,
      title: cardsText(pack.cards),
      sub: t('wia.packDecks', { cards: cardsText(CARDS_IN_A_DECK), decks: Math.round(pack.cards / CARDS_IN_A_DECK) }),
      price: pack.price,
      button: t('wia.packBuy', { cards: cardsText(pack.cards) }),
    }))
    : [
      {
        id: offers.plus.yearly.id,
        title: t('wia.yearly'),
        sub: t('wia.perMonth', { price: offers.plus.yearly.perMonth }),
        price: offers.plus.yearly.price,
        priceSub: t('wia.oncePerYear'),
        tag: offers.plus.yearly.savePercent ? t('wia.saving', { percent: offers.plus.yearly.savePercent }) : null,
        button: t('wia.goPlus'),
      },
      {
        id: offers.plus.monthly.id,
        title: t('wia.monthly'),
        sub: offers.plus.monthly.firstPrice ? t('wia.thenMonthly', { price: offers.plus.monthly.price }) : null,
        price: offers.plus.monthly.firstPrice || offers.plus.monthly.price,
        priceSub: t(offers.plus.monthly.firstPrice ? 'wia.firstMonth' : 'wia.oncePerMonth'),
        button: t('wia.goPlus'),
      },
    ];
  const selected = plans.find((plan) => plan.id === picked) || plans[0] || null;

  const pay = useCallback(async (action) => {
    setBuying(true);
    try {
      const bought = await action();
      if (!bought) return; // cancelled in the store's own window
      triggerHaptic('success');
      await refreshWiaStatus(userId);
      sheetRef.current?.dismiss();
      onDone?.();
    } catch (e) {
      console.error('Store error:', e?.message || e);
      showError(t('wia.buyFailed'));
    } finally {
      setBuying(false);
    }
  }, [onDone, sheetRef, showError, t, userId]);

  const benefits = isPlus
    ? [
      { icon: ICONS.time, text: t('wia.packNoExpiry') },
      { icon: ICONS.renewal, text: t('wia.packAfterWeek') },
      { icon: ICONS.favorite, text: t('wia.packKeep') },
    ]
    : [
      { icon: ICONS.wia, text: t('wia.benefitCards', { cards: cardsText(weeklyCards) }) },
      { icon: { name: 'books', weight: 'fill' }, text: t('wia.benefitReady') },
      { icon: ICONS.stack, text: t('wia.benefitDecks') },
      { icon: ICONS.noAds, text: t('wia.benefitAds') },
    ];

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      onChange={(index) => setOpened(index >= 0)}
      backgroundStyle={backgroundStyle}
    >
      <BottomSheetScrollView contentContainerStyle={styles.upgrade} showsVerticalScrollIndicator={false} bounces={false}>
        <TopGlow id="wiaUpgradeGlow" color={colors.buttonColor} strength={0.32} height={300} />
        <Image source={WIA_IMAGES.happy} style={styles.happy} contentFit="contain" />
        <Text style={[styles.upgradeTitle, { color: colors.text }]}>{t(isPlus ? 'wia.packTitle' : 'wia.plusTitle')}</Text>
        <Text style={[styles.upgradeSub, { color: colors.muted }]}>
          {isPlus ? t('wia.packSub') : t(cardsLeft > 0 ? 'wia.plusSubtitle' : 'wia.plusSubtitleOut')}
        </Text>
        <View style={styles.benefits}>
          {benefits.map((benefit) => <Benefit key={benefit.text} {...benefit} />)}
        </View>
        {plans.map((plan) => (
          <Offer key={plan.id} {...plan} selected={plan.id === selected?.id} onPress={() => setPicked(plan.id)} />
        ))}
        {!plans.length && !isLoading ? (
          <Text style={[styles.noPrices, { color: colors.muted }]}>{t('wia.pricesFailed')}</Text>
        ) : null}
        {selected ? (
          <CreateButton
            style={[styles.wide, styles.pay]}
            disabled={buying}
            text={buying ? t('common.loading', 'Yükleniyor...') : selected.button}
            onPress={() => pay(() => buyWiaOffer(selected.id))}
          />
        ) : null}
        <Text style={[styles.legal, { color: colors.muted }]}>{t(isPlus ? 'wia.packLegal' : 'wia.plusLegal')}</Text>
        {!isPlus ? (
          <View style={styles.legalLinks}>
            {[
              [t('wia.restore'), () => pay(restoreWiaPurchases)],
              [t('profile.terms', 'Kullanım Koşulları'), () => openLink(LINKS.terms)],
              [t('profile.privacy', 'Gizlilik Politikası'), () => openLink(LINKS.privacy)],
            ].map(([label, onPress]) => (
              <TouchableOpacity key={label} onPress={onPress} disabled={buying} hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }} accessibilityRole="link">
                <Text style={[styles.legal, styles.underline, { color: colors.muted }]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        <CloseButton sheetRef={sheetRef} style={styles.floatingClose} />
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

// ─── Deck details of a proposal ───

// Android: full height, so the keyboard never covers the fields. iOS lifts
// the sheet above the keyboard by itself.
const DECK_SNAP_POINTS = Platform.OS === 'android' ? ['100%'] : undefined;

export function WiaDeckSheet({ sheetRef, deck, onSave }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const backgroundStyle = useSheetBackground();
  const [values, setValues] = useState(deck);
  const [error, setError] = useState(null);
  useEffect(() => { setValues(deck); setError(null); }, [deck]);
  const set = (name) => (value) => { setValues((prev) => ({ ...prev, [name]: value })); setError(null); };

  const save = () => {
    const name = values.name.trim();
    if (!name) {
      setError(t('create.requiredName', 'Deste adı zorunludur.'));
      triggerHaptic('error');
      return;
    }
    onSave({ name, to_name: values.to_name?.trim() || '', description: values.description?.trim() || '' });
    sheetRef.current?.dismiss();
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={DECK_SNAP_POINTS}
      enablePanDownToClose
      onChange={(index) => { if (index === -1) setValues(deck); }}
      backgroundStyle={backgroundStyle}
    >
      <BottomSheetView style={styles.deck}>
        <View style={styles.header}>
          <Text style={[typography.styles.title2, styles.flex, { color: colors.text }]} numberOfLines={1}>
            {t('tabs.deckEdit', 'Desteyi Düzenle')}
          </Text>
          <CloseButton sheetRef={sheetRef} />
        </View>
        <View style={styles.fields}>
          <FormField icon={ICONS.deckName} label={t('create.name', 'Deste Adı')} value={values.name} onChangeText={set('name')} maxLength={DECK_LIMITS.name} error={error} />
          <FormField icon={ICONS.pair} label={t('create.toName', 'Karşılığı')} value={values.to_name || ''} onChangeText={set('to_name')} maxLength={DECK_LIMITS.toName} />
          <FormField icon={ICONS.description} label={t('create.description', 'Açıklama')} value={values.description || ''} onChangeText={set('description')} maxLength={DECK_LIMITS.description} multiline />
        </View>
        <CreateButton style={styles.wide} text={t('create.save', 'Kaydet')} onPress={save} />
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wide: { flex: 0, alignSelf: 'stretch' },
  centerText: { textAlign: 'center' },
  underline: { textDecorationLine: 'underline' },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  legal: { fontSize: fontSizes.micro, lineHeight: 16, fontFamily: fonts.regular, textAlign: 'center' },

  consent: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 24, alignItems: 'center' },
  consentRows: { alignSelf: 'stretch', gap: 18, paddingHorizontal: 4, marginTop: 18, marginBottom: 24 },
  consentRow: { flexDirection: 'row', gap: 14 },
  consentIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  consentSub: { fontSize: fontSizes.subhead, lineHeight: 20, fontFamily: fonts.regular, marginTop: 2 },
  later: { paddingVertical: 14, paddingHorizontal: 20 },
  laterText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold },

  upgrade: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 28, alignItems: 'center' },
  floatingClose: { position: 'absolute', top: 14, right: 14 },
  happy: { height: 176, width: 176 },
  upgradeTitle: { fontSize: fontSizes.title2, lineHeight: 30, fontFamily: fonts.bold, marginTop: 8, textAlign: 'center' },
  upgradeSub: { fontSize: fontSizes.subhead, lineHeight: 20, fontFamily: fonts.regular, textAlign: 'center', marginTop: 6, marginHorizontal: 14 },
  benefits: { alignSelf: 'stretch', gap: 11, marginHorizontal: 10, marginTop: 20, marginBottom: 26 },
  benefit: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  benefitText: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.medium },
  offer: {
    alignSelf: 'stretch',
    minHeight: 66,
    borderRadius: 20,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingVertical: 11,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  offerOn: { backgroundColor: 'rgba(249, 138, 33, 0.1)' },
  offerTitle: { fontSize: fontSizes.body, fontFamily: fonts.semibold },
  offerSub: { fontSize: fontSizes.footnote, fontFamily: fonts.regular, marginTop: 3 },
  offerPrice: { alignItems: 'flex-end' },
  tag: { position: 'absolute', top: -11, left: 16, height: 21, borderRadius: 11, paddingHorizontal: 10, justifyContent: 'center' },
  tagText: { fontSize: fontSizes.caption, fontFamily: fonts.semibold, color: '#FFFFFF' },
  noPrices: { fontSize: fontSizes.subhead, fontFamily: fonts.medium, textAlign: 'center', marginBottom: 16 },
  pay: { marginTop: 4, marginBottom: 14 },
  legalLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 14, marginTop: 4 },

  deck: { paddingHorizontal: 16, paddingBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 6, paddingBottom: 14 },
  fields: { gap: 18, marginBottom: 20, marginTop: 4 },
});
