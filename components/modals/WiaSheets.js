import { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BottomSheetFlatList, BottomSheetModal, BottomSheetScrollView, BottomSheetView } from '@expo/ui/community/bottom-sheet';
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
import { ChapterSheetHeader } from './ChapterSelector';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { getCategoryIcon, ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import {
  buyWiaOffer, getWiaDecks, getWiaOffers, refreshWiaStatus, restoreWiaPurchases, useWiaStatus,
} from '../../services/WiaService';
import { setWiaDeck, useWiaItem } from '../../services/WiaChat';
import { useAuth } from '../../contexts/AuthContext';

/*
 * Bottom sheets of Wia. Each takes a sheetRef; open with sheetRef.current.present().
 *   WiaConsentSheet  once, before anything is sent
 *   WiaUpgradeSheet  Knowia Plus, or card packs for subscribers
 *   WiaDeckSheet     the deck prepared cards are saved to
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
                <PhosphorIcon icon={icon} size={icon.image ? 25 : 20} color={colors.buttonColor} />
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
        {/* the store asks for the receiver's name on this sheet, not only in the policy */}
        <Text style={[styles.legal, { color: colors.muted }]}>
          {t('wia.consentProvider')}{' '}
          <Text style={styles.underline} onPress={() => openLink(LINKS.privacy)} accessibilityRole="link">{t('profile.privacy', 'Gizlilik Politikası')}</Text>
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

// ─── Knowia Plus / card packs ───

function Benefit({ icon, text }) {
  const { colors } = useTheme();
  return (
    <View style={styles.benefit}>
      <View style={styles.benefitIcon}>
        <PhosphorIcon icon={icon} size={icon.image ? 25 : 19} color={colors.buttonColor} />
      </View>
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
          <Text style={[styles.notice, { color: colors.muted }]}>{t('wia.pricesFailed')}</Text>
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

// ─── Deck of prepared cards ───

function DeckChoice({ title, sub, icon, gradient, selected, onPress }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={[styles.offer, styles.deckChoice, { borderColor: selected ? colors.buttonColor : colors.progressBar }]}
    >
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.deckIcon}>
        <PhosphorIcon icon={icon} size={19} color="#FFFFFF" />
      </LinearGradient>
      <View style={styles.flex}>
        <Text style={[styles.offerTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={[styles.offerSub, { color: colors.muted }]} numberOfLines={1}>{sub}</Text> : null}
      </View>
      {selected ? <PhosphorIcon icon={ICONS.check} size={17} color={colors.buttonColor} /> : null}
    </TouchableOpacity>
  );
}

/** A new deck or one of the person's own, for the cards of one message (itemId). */
export function WiaDeckSheet({ sheetRef, itemId }) {
  const { height } = useWindowDimensions();
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const backgroundStyle = useSheetBackground();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { showInfo } = useSnackbarHelpers();
  const proposal = useWiaItem(itemId)?.proposal;
  const [opened, setOpened] = useState(false);
  const { data: decks, isLoading, isError } = useQuery({
    queryKey: ['wiaDecks', userId],
    queryFn: () => getWiaDecks(userId),
    enabled: opened && Boolean(userId),
    staleTime: 0,
  });

  const choose = async (deck) => {
    triggerHaptic('selection');
    sheetRef.current?.dismiss();
    if ((deck?.id ?? null) === (proposal?.deckId ?? null)) return;
    const repeats = await setWiaDeck(itemId, deck);
    if (repeats) showInfo(t('wia.repeatsLeftOut', { cards: cardsText(repeats) }));
  };

  const planned = proposal?.isNew ? proposal.deck : proposal?.newDeck;
  const renderItem = ({ item: deck }) => (deck ? (
    <DeckChoice
      title={deck.name}
      sub={[deck.to_name, cardsText(deck.card_count || 0)].filter(Boolean).join(' · ')}
      icon={getCategoryIcon(deck.categories?.sort_order)}
      gradient={getCategoryColors(colors, deck.categories?.sort_order)}
      selected={deck.id === proposal?.deckId}
      onPress={() => choose(deck)}
    />
  ) : (
    <DeckChoice
      title={t('wia.newDeck')}
      sub={[planned?.name, planned?.to_name].filter(Boolean).join(' · ')}
      icon={ICONS.add}
      gradient={[colors.progressBar, colors.progressBar]}
      selected={Boolean(proposal?.isNew)}
      onPress={() => choose(null)}
    />
  ));

  return (
    <BottomSheetModal
      ref={sheetRef}
      index={0}
      enablePanDownToClose
      onChange={(index) => setOpened(index >= 0)}
      backgroundStyle={backgroundStyle}
    >
      <View style={{ maxHeight: Math.round(height * 0.75) }}>
        <ChapterSheetHeader title={t('wia.pickDeck')} onClose={() => sheetRef.current?.dismiss()} colors={colors} t={t} />
        <BottomSheetFlatList
          data={[null, ...(decks || [])]}
          keyExtractor={(deck) => deck?.id ?? 'new'}
          renderItem={renderItem}
          ListFooterComponent={(
            <>
              {isLoading ? <ActivityIndicator color={colors.muted} style={styles.decksLoading} /> : null}
              {isError ? <Text style={[styles.notice, { color: colors.muted }]}>{t('common.error', 'Bir hata oluştu')}</Text> : null}
            </>
          )}
          contentContainerStyle={styles.decks}
          showsVerticalScrollIndicator={false}
          style={styles.deckList}
        />
      </View>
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
  benefitIcon: { width: 25, height: 22, alignItems: 'center', justifyContent: 'center' },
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
  notice: { fontSize: fontSizes.subhead, fontFamily: fonts.medium, textAlign: 'center', marginBottom: 16 },
  pay: { marginTop: 4, marginBottom: 14 },
  legalLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 14, marginTop: 4 },

  deckList: { flexGrow: 0, flexShrink: 1 },
  decks: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 28, gap: 8 },
  deckChoice: { minHeight: 62, borderWidth: 1, paddingLeft: 12, marginBottom: 0 },
  deckIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  decksLoading: { marginVertical: 20 },
});
