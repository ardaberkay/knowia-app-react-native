import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ORANGE_GRADIENT, useCardsText, wiaNoticeKey } from '../ui/WiaUi';
import { useSnackbarHelpers } from '../ui/Snackbar';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../contexts/AuthContext';
import { ICONS } from '../../theme/icons';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import { askWia, hasWiaConsent, refreshWiaStatus, saveWiaConsent, setCardsLeft, useWiaStatus } from '../../services/WiaService';

/*
 * "Doldur" on Kart Ekle: the question is typed, Wia writes the empty fields.
 *   useWiaFill      its state and actions
 *   WiaFillButton   on the answer's label row
 *   WiaFillMessage  under the fields: result note, spelling question, refusals
 */

const FIELDS = ['answer', 'example', 'note'];
const IDLE = { phase: 'idle' };

/**
 * values / setValue: the card form's. consentRef: the consent sheet.
 * onUpgrade(): no cards left. onFilled(): fields were written.
 * phase: 'idle' | 'filling' | 'filled' | 'didYouMean' | 'unsure' | 'declined'
 */
export function useWiaFill({ enabled, deckId, values, setValue, consentRef, onUpgrade, onFilled }) {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const status = useWiaStatus();
  const { showError } = useSnackbarHelpers();
  const [state, setState] = useState(IDLE);
  const controllerRef = useRef(null);
  const afterConsentRef = useRef(null);
  const question = values.question.trim();

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState(IDLE);
  }, []);
  // Another question: what Wia did for the previous one no longer counts.
  useEffect(() => {
    if (state.phase !== 'idle' && state.question !== question) reset();
  }, [question, reset, state.phase, state.question]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  // typed: the card as the user typed it, before Wia wrote anything
  const run = async (typed, extra = {}) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    const before = state;
    setState({ ...before, phase: 'filling', question: typed.question });
    try {
      const result = await askWia({
        kind: extra.parent ? 'retry' : 'fill', language: i18n.language, deck_id: deckId, card: typed, ...extra,
      }, { signal: controller.signal });
      if (controllerRef.current !== controller) return;
      setCardsLeft(userId, result.cards_left);
      if (result.action === 'filled') {
        FIELDS.forEach((field) => { if (!typed[field]) setValue(field, result.card[field] || ''); });
        triggerHaptic('success');
        setState({
          phase: 'filled',
          question: typed.question,
          typed,
          requestId: result.request_id,
          retried: Boolean(extra.parent),
          cardsLeft: result.cards_left,
        });
        onFilled?.(result.card);
      } else if (result.action === 'did_you_mean') {
        setState({ phase: 'didYouMean', question: typed.question, typed, suggestion: result.question });
      } else {
        setState({ phase: result.action === 'unsure' ? 'unsure' : 'declined', question: typed.question });
      }
    } catch (e) {
      if (controllerRef.current !== controller) return;
      const code = e?.code || 'failed';
      setState(before.phase === 'filled' ? { ...before, retried: code === 'no_retry' || before.retried } : IDLE);
      if (code === 'no_cards') { refreshWiaStatus(userId); onUpgrade?.(); return; }
      if (code === 'off') refreshWiaStatus(userId);
      if (code === 'stopped') return;
      showError(t(code === 'offline' ? 'wia.noInternet' : wiaNoticeKey(code) || 'wia.fillFailed'));
    }
  };

  const withConsent = async (action) => {
    if (await hasWiaConsent(userId)) { action(); return; }
    afterConsentRef.current = action;
    consentRef.current?.present();
  };
  const acceptConsent = async () => {
    await saveWiaConsent(userId);
    afterConsentRef.current?.();
    afterConsentRef.current = null;
  };

  const typedCard = (nextQuestion = question) => ({
    question: nextQuestion,
    ...Object.fromEntries(FIELDS.map((field) => [field, values[field].trim()])),
  });
  const fill = () => {
    if (status.cards_left <= 0) { onUpgrade?.(); return; }
    withConsent(() => run(typedCard()));
  };
  const retry = () => run(state.typed, {
    parent: state.requestId,
    previous: Object.fromEntries(FIELDS.map((field) => [field, values[field].trim()])),
  });
  const fixSpelling = () => {
    const { suggestion } = state;
    setValue('question', suggestion);
    run({ ...state.typed, question: suggestion });
  };

  let button = null;
  if (enabled && status.enabled && question) {
    if (state.phase === 'filling') button = 'filling';
    else if (state.phase === 'filled') button = state.retried ? null : 'retry';
    else if (FIELDS.some((field) => !values[field].trim())) button = status.cards_left > 0 ? 'fill' : 'upgrade';
  }
  return { state, button, isPlus: status.is_plus, fill, retry, fixSpelling, reset, acceptConsent };
}

export function WiaFillButton({ wia }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { button, isPlus, fill, retry } = wia;
  if (!button) return null;
  const press = (action) => () => { triggerHaptic('light'); action(); };

  if (button === 'filling') {
    return (
      <View style={[styles.pill, styles.quiet, { backgroundColor: colors.progressBar }]}>
        <ActivityIndicator size="small" color="#FFFFFF" style={styles.spinner} />
        <Text style={styles.text}>{t('wia.filling')}</Text>
      </View>
    );
  }
  if (button === 'retry') {
    return (
      <TouchableOpacity onPress={press(retry)} activeOpacity={0.8} hitSlop={8} accessibilityRole="button" style={[styles.pill, styles.quiet, { backgroundColor: colors.progressBar }]}>
        <PhosphorIcon icon={ICONS.retry} size={14} color="#FFFFFF" />
        <Text style={styles.text}>{t('wia.fillAgain')}</Text>
      </TouchableOpacity>
    );
  }
  if (button === 'upgrade') {
    return (
      <TouchableOpacity onPress={press(fill)} activeOpacity={0.8} hitSlop={8} accessibilityRole="button" style={[styles.pill, { backgroundColor: colors.progressBar }]}>
        <View style={[styles.part, styles.leftPart]}>
          <PhosphorIcon icon={ICONS.wia} size={21} color={colors.buttonColor} />
          <Text style={styles.text}>{t('wia.fill')}</Text>
        </View>
        <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.part, styles.rightPart]}>
          <Text style={styles.text}>{t(isPlus ? 'wia.buyCards' : 'wia.plus')}</Text>
        </LinearGradient>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity onPress={press(fill)} activeOpacity={0.8} hitSlop={8} accessibilityRole="button" style={styles.pill}>
      <LinearGradient colors={ORANGE_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.part, styles.whole]}>
        <PhosphorIcon icon={ICONS.wia} size={21} color="#FFFFFF" />
        <Text style={styles.text}>{t('wia.fill')}</Text>
      </LinearGradient>
    </TouchableOpacity>
  );
}

export function WiaFillMessage({ wia }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = useCardsText();
  const { state, fixSpelling } = wia;
  let text = null;
  if (state.phase === 'filled') text = t('wia.filledNote', { cards: cardsText(state.cardsLeft) });
  else if (state.phase === 'didYouMean') text = t('wia.didYouMean', { question: state.suggestion });
  else if (state.phase === 'unsure') text = t('wia.fillUnsure');
  else if (state.phase === 'declined') text = t('wia.fillDeclined');
  if (!text) return null;
  return (
    <View style={styles.message} accessibilityLiveRegion="polite">
      <PhosphorIcon icon={ICONS.wia} size={20} color={colors.buttonColor} style={styles.messageIcon} />
      <Text style={[styles.messageText, { color: colors.muted }]}>{text}</Text>
      {state.phase === 'didYouMean' ? (
        <TouchableOpacity onPress={() => { triggerHaptic('light'); fixSpelling(); }} hitSlop={12} accessibilityRole="button">
          <Text style={[styles.fix, { color: colors.buttonColor }]}>{t('wia.fixSpelling')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // taller than the label row it sits on, without making that row taller
  pill: { height: 32, borderRadius: 16, marginVertical: -7, flexDirection: 'row', overflow: 'hidden' },
  quiet: { alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  part: { height: 32, flexDirection: 'row', alignItems: 'center', gap: 6 },
  whole: { paddingLeft: 10, paddingRight: 12 },
  leftPart: { paddingLeft: 9, paddingRight: 10 },
  rightPart: { paddingLeft: 10, paddingRight: 12 },
  text: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold, color: '#FFFFFF' },
  spinner: { transform: [{ scale: 0.75 }] },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 14, paddingHorizontal: 2 },
  messageIcon: { marginTop: -1 },
  messageText: { flex: 1, fontSize: fontSizes.footnote, lineHeight: lineHeights.footnote, fontFamily: fonts.regular },
  fix: { fontSize: fontSizes.subhead, lineHeight: lineHeights.footnote, fontFamily: fonts.semibold },
});
