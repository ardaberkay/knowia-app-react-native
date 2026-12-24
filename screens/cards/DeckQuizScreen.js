import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, Pressable, TouchableOpacity, Animated, Easing, useWindowDimensions, Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStableHeaderHeight } from '../../components/ui/TabBarInset';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { Text } from '../../components/ui/AppText';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { DelayedSpinner } from '../../components/skeleton/DeckSkeleton';
import CardDetailSheet from '../../components/layout/CardDetailView';
import { useTheme } from '../../theme/theme';
import { getCategoryColors, STUDY_CORNER_LIGHT } from '../../theme/colors';
import { getCategoryIcon, ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { useAuth } from '../../contexts/AuthContext';
import { getQuizCardPool, normAnswerKey } from '../../services/CardService';
import { chapterTitle } from '../../services/ChapterService';
import {
  useSpeakText, isSpeechAvailable, readTtsPrefs, saveSpeechRate, SPEECH_RATES, SPEECH_RATE, formatRate,
} from '../../lib/speech';
import { triggerHaptic } from '../../lib/hapticManager';

/**
 * The games on a deck (practice only: nothing is saved, no progress, no
 * daily goal, no streak):
 *  - quiz  (Bil Bakalım, multiple choice): a question and 4 answers; the wrong ones come
 *    from other cards of the chapter (topped up from the deck). A wrong pick
 *    stays red and the question stays open; after the 3rd wrong pick the
 *    answer is shown. Questions can be read aloud ("Sesli": text hidden until
 *    answered) at an adjustable speed.
 *  - match (Eşini Bul): up to 6 question / answer pairs to pair up. A
 *    question's misses count; after its 3rd its pair is shown in amber.
 * Score: 100 / 50 / 25 for the 1st / 2nd / 3rd try (0 when shown), plus a
 * bonus for answers right in a row. Nothing scrolls during a game: long texts
 * are cut and open in full from an icon.
 */
const QUIZ_ROUND_MAX = 20;
const MATCH_PAIRS = 6;
const MIN_CARDS = 4;
const CHOICES = 4;
const ATTEMPT_POINTS = [100, 50, 25];
const STREAK_STEP = 20;
const STREAK_BONUS_MAX = 100;
const CORRECT = '#27AE60';
const WRONG = '#EB5757';
const REVEALED = '#FFB25E'; // answer shown for the user (no points)
const ORANGE = ['#F98A21', '#FF6B35'];
const LETTERS = ['A', 'B', 'C', 'D'];
const OPTION_HEIGHT = 60;

// Bonus for the n-th right answer in a row (the first one has none).
const streakBonus = (streak) => Math.min(Math.max(streak - 1, 0) * STREAK_STEP, STREAK_BONUS_MAX);

const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// One card per distinct text in `field`, so two options never read the same.
const distinctBy = (cards, field) => {
  const seen = new Set();
  return cards.filter((c) => {
    const key = normAnswerKey(c[field]);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const formatTime = (ms) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

// Cards not asked yet in this visit first; once all were asked, all again.
const pickFresh = (pool, askedIds) => {
  let fresh = pool.filter((c) => !askedIds.has(c.id));
  if (fresh.length === 0) {
    askedIds.clear();
    fresh = pool;
  }
  const freshIds = new Set(fresh.map((c) => c.id));
  return [...shuffle(fresh), ...shuffle(pool.filter((c) => !freshIds.has(c.id)))];
};

/**
 * Text cut at maxLines; renderMore shows only when it doesn't fit, and
 * onOverflow reports it (for an icon drawn outside the text). A hidden copy
 * without a line limit counts the real lines at the same width.
 */
function ClampedText({ text, style, maxLines, renderMore, onOverflow }) {
  const [lines, setLines] = useState(0);
  const overflow = lines > maxLines;
  useEffect(() => { onOverflow?.(overflow); }, [overflow]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={styles.clampWrap}>
      <Text
        key={text}
        style={[style, styles.measureText]}
        onTextLayout={(e) => setLines(e.nativeEvent.lines.length)}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {text}
      </Text>
      <Text style={style} numberOfLines={maxLines}>{text}</Text>
      {overflow && renderMore ? renderMore() : null}
    </View>
  );
}

/** Full text of a cut question / answer (nothing else, so no answer leaks). */
function TextSheet({ sheetRef, text, colors, t }) {
  const { height } = useWindowDimensions();
  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView style={styles.sheetContent}>
        <View style={styles.sheetHeader}>
          <TouchableOpacity
            onPress={() => sheetRef.current?.dismiss()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={t('cardDetail.close', 'Kapat')}
            style={[styles.sheetClose, { backgroundColor: colors.cardBackground }]}
          >
            <PhosphorIcon icon={ICONS.close} size={20} color={colors.text} />
          </TouchableOpacity>
        </View>
        <ScrollView style={{ maxHeight: height * 0.6 }} showsVerticalScrollIndicator={false}>
          <Text style={[styles.sheetText, { color: colors.text }]}>{text}</Text>
        </ScrollView>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

/** Score + streak in the top bar; "+120" floats up from the score. */
function ScoreBar({ left, score, streak, popup, colors }) {
  return (
    <View style={styles.topRow}>
      <Text style={[styles.topText, { color: colors.muted }]} numberOfLines={1}>{left}</Text>
      <View style={styles.topRight}>
        {streak > 1 ? (
          <View style={styles.streakChip}>
            <PhosphorIcon icon={ICONS.streak} size={13} color="#FFB25E" />
            <Text style={styles.streakText}>{streak}</Text>
          </View>
        ) : null}
        <View>
          <Text style={[styles.scoreText, { color: colors.text }]}>{score}</Text>
          <Animated.View pointerEvents="none" style={[styles.popup, popup.style]}>
            <Text style={styles.popupText}>{popup.text}</Text>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

function usePointsPopup() {
  const anim = useRef(new Animated.Value(0)).current;
  const [text, setText] = useState('');
  const show = useCallback((points) => {
    if (!points) return;
    setText(`+${points}`);
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [anim]);
  // Made once: new interpolations on every render would rebuild the native
  // animation nodes each time the game re-renders.
  const style = useMemo(() => ({
    opacity: anim.interpolate({ inputRange: [0, 0.15, 0.7, 1], outputRange: [0, 1, 1, 0] }),
    transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [0, -22] }) }],
  }), [anim]);
  return { show, popup: { text, style } };
}

function useShake() {
  const value = useRef(new Animated.Value(0)).current;
  const shake = useCallback(() => {
    value.setValue(0);
    Animated.sequence([
      Animated.timing(value, { toValue: 1, duration: 50, useNativeDriver: true }),
      Animated.timing(value, { toValue: -1, duration: 70, useNativeDriver: true }),
      Animated.timing(value, { toValue: 0.6, duration: 60, useNativeDriver: true }),
      Animated.timing(value, { toValue: 0, duration: 50, useNativeDriver: true }),
    ]).start();
  }, [value]);
  const style = useMemo(
    () => ({ transform: [{ translateX: value.interpolate({ inputRange: [-1, 1], outputRange: [-8, 8] }) }] }),
    [value]
  );
  return { shake, style };
}

// The running time of a round, ticking on its own: the board around it
// doesn't re-render every second. Rendered inside the score bar's text.
function RoundClock({ startedAtRef, running }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  return formatTime(Date.now() - startedAtRef.current);
}

/** Mistakes of the round in a sheet (question + right answer). */
function MistakesSheet({ sheetRef, mistakes, colors, t }) {
  const { height } = useWindowDimensions();
  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView style={styles.sheetContent}>
        <View style={styles.sheetHeaderRow}>
          <Text style={[styles.sheetTitle, { color: colors.text }]} numberOfLines={1}>{t('quiz.mistakes', 'Yanlış yaptıkların')}</Text>
          <TouchableOpacity
            onPress={() => sheetRef.current?.dismiss()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={t('cardDetail.close', 'Kapat')}
            style={[styles.sheetClose, { backgroundColor: colors.cardBackground }]}
          >
            <PhosphorIcon icon={ICONS.close} size={20} color={colors.text} />
          </TouchableOpacity>
        </View>
        <ScrollView style={{ maxHeight: height * 0.65 }} showsVerticalScrollIndicator={false}>
          <View style={[styles.listCard, { backgroundColor: colors.cardBackground }]}>
            {mistakes.map((card, i) => (
              <View
                key={card.id}
                style={[styles.mistakeRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
              >
                <Text style={[styles.mistakeQuestion, { color: colors.text }]}>{card.question}</Text>
                <View style={styles.mistakeLine}>
                  <PhosphorIcon icon={ICONS.check} size={14} color={CORRECT} />
                  <Text style={[styles.mistakeAnswer, { color: colors.subtext }]}>{card.answer}</Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

/**
 * End of a round (both games), on one screen with nothing to scroll so a new
 * round is one tap away. The mistakes open in a sheet.
 */
function ResultView({ gradient, title, score, stats, mistakes, onNewRound, onFinish, colors, t, topInset, bottom }) {
  const sheetRef = useRef(null);
  return (
    <View style={[styles.resultScreen, { paddingTop: topInset, paddingBottom: bottom }]}>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.resultCard}>
        {/* soft light in the top-left corner */}
        <LinearGradient
          colors={STUDY_CORNER_LIGHT}
          locations={[0, 0.6]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.8, y: 0.8 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <PhosphorIcon icon={ICONS.trophy} size={30} color="rgba(255,255,255,0.9)" />
        <Text style={styles.resultScore}>{score}</Text>
        <Text style={styles.resultScoreLabel}>{t('quiz.points', 'Puan')}</Text>
        <Text style={styles.resultTitle}>{title}</Text>
      </LinearGradient>

      <View style={[styles.statsRow, { backgroundColor: colors.cardBackground }]}>
        {stats.map((s, i) => (
          <View key={s.label} style={[styles.stat, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border }]}>
            <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{s.value}</Text>
            <Text style={[styles.statLabel, { color: colors.muted }]} numberOfLines={1}>{s.label}</Text>
          </View>
        ))}
      </View>

      {mistakes.length > 0 ? (
        <Pressable
          onPress={() => sheetRef.current?.present()}
          style={({ pressed }) => [styles.mistakesButton, { backgroundColor: colors.cardBackground }, pressed && { opacity: 0.8 }]}
        >
          <View style={styles.mistakesIcon}>
            <PhosphorIcon icon={ICONS.close} size={14} color="#fff" />
          </View>
          <Text style={[styles.mistakesText, { color: colors.text }]} numberOfLines={1}>{t('quiz.mistakes', 'Yanlış yaptıkların')}</Text>
          <Text style={[styles.mistakesCount, { color: colors.muted }]}>{mistakes.length}</Text>
          <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} />
        </Pressable>
      ) : null}

      <View style={styles.resultSpacer} />

      <TouchableOpacity style={styles.primaryButton} activeOpacity={0.85} onPress={onNewRound}>
        <LinearGradient colors={ORANGE} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.primaryButtonGradient}>
          <PhosphorIcon icon={ICONS.repeat} size={18} color="#fff" />
          <Text style={styles.primaryButtonText}>{t('quiz.newRound', 'Yeni tur')}</Text>
        </LinearGradient>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.secondaryButton, { backgroundColor: colors.cardBackground }]}
        activeOpacity={0.75}
        onPress={onFinish}
      >
        <Text style={[styles.secondaryButtonText, { color: colors.text }]}>{t('quiz.finish', 'Bitir')}</Text>
      </TouchableOpacity>

      <MistakesSheet sheetRef={sheetRef} mistakes={mistakes} colors={colors} t={t} />
    </View>
  );
}

const resultTitle = (ratio, t) => {
  if (ratio >= 0.8) return t('quiz.resultGreat', 'Harika gidiyorsun');
  if (ratio >= 0.5) return t('quiz.resultGood', 'İyi, biraz daha pratik');
  return t('quiz.resultKeepGoing', 'Tekrar etmeye devam');
};

// ───────────────────────── Multiple choice ─────────────────────────

function QuizGame({ deck, pool, distractorPool, scopeLabel, gradient, colors, t, navigation, insets, topInset, onOpenText, onOpenCard }) {
  const { speakingKey, speak, stop } = useSpeakText(deck?.id);
  const [spoken, setSpoken] = useState(false); // "Sesli": question read aloud, text hidden until answered
  const [rate, setRate] = useState(SPEECH_RATE);
  const [round, setRound] = useState([]);
  const [index, setIndex] = useState(0);
  const [wrongPicks, setWrongPicks] = useState([]);
  const [solved, setSolved] = useState(null); // { points, attempts, auto }
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [results, setResults] = useState([]);
  const [cardHeight, setCardHeight] = useState(0);
  const [cutOptions, setCutOptions] = useState({}); // option index -> text is cut
  const askedIdsRef = useRef(new Set());
  const startedAtRef = useRef(Date.now());
  const endedAtRef = useRef(null);
  const solvingRef = useRef(false); // the current question has been scored
  const { show: showPoints, popup } = usePointsPopup();
  const shakes = [useShake(), useShake(), useShake(), useShake()];
  const pulse = useRef(new Animated.Value(1)).current;
  const categoryIcon = getCategoryIcon(deck?.categories?.sort_order);

  // Every game starts written; only the reading speed is remembered.
  useEffect(() => {
    readTtsPrefs().then((p) => setRate(p.rate)).catch(() => {});
  }, []);

  const toggleSpoken = useCallback(() => {
    triggerHaptic('selection');
    setSpoken((prev) => {
      if (prev) stop();
      return !prev;
    });
  }, [stop]);

  useLayoutEffect(() => {
    if (!isSpeechAvailable) return;
    navigation.setOptions({
      // Both modes in view (so the spoken one is noticed); one tap anywhere
      // switches to the other. The current one sits on orange.
      headerRight: () => (
        <TouchableOpacity
          onPress={toggleSpoken}
          accessibilityRole="button"
          accessibilityLabel={spoken ? t('quiz.spoken', 'Sesli') : t('quiz.written', 'Yazılı')}
          accessibilityHint={t('quiz.switchMode', 'Diğer moda geçer')}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.modeToggle}
        >
          {[{ on: !spoken, icon: ICONS.readText }, { on: spoken, icon: ICONS.listen }].map((item) => (
            <View key={item.icon.name} style={[styles.modeToggleItem, item.on && styles.modeToggleItemOn]}>
              <PhosphorIcon icon={item.icon} size={16} color={item.on ? '#fff' : colors.muted} />
            </View>
          ))}
        </TouchableOpacity>
      ),
    });
  }, [navigation, spoken, toggleSpoken, colors.text, colors.muted, t]);

  const startRound = useCallback(() => {
    const size = Math.min(pool.length, QUIZ_ROUND_MAX);
    const questions = [];
    for (const card of pickFresh(pool, askedIdsRef.current)) {
      if (questions.length >= size) break;
      const correctKey = normAnswerKey(card.answer);
      const wrong = shuffle(distinctBy(distractorPool, 'answer').filter((c) => normAnswerKey(c.answer) !== correctKey))
        .slice(0, CHOICES - 1);
      if (wrong.length < CHOICES - 1) continue;
      const options = shuffle([card, ...wrong]);
      questions.push({ card, options, correctIndex: options.indexOf(card) });
    }
    questions.forEach((q) => askedIdsRef.current.add(q.card.id));
    solvingRef.current = false;
    setRound(questions);
    setIndex(0);
    setCutOptions({});
    setWrongPicks([]);
    setSolved(null);
    setScore(0);
    setStreak(0);
    setBestStreak(0);
    setResults([]);
    startedAtRef.current = Date.now();
    endedAtRef.current = null;
  }, [pool, distractorPool]);

  useEffect(() => { startRound(); }, [startRound]);

  const question = round[index];
  const finished = round.length > 0 && index >= round.length;
  useEffect(() => { if (finished && !endedAtRef.current) endedAtRef.current = Date.now(); }, [finished]);

  const speakQuestion = useCallback(() => {
    if (question) speak(question.card.id, question.card.question, 'front');
  }, [question, speak]);

  // Spoken: read each new question as it shows.
  useEffect(() => {
    if (spoken && question && !solved) speakQuestion();
  }, [spoken, question?.card.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stop(), [stop]);

  const cycleRate = useCallback(async () => {
    triggerHaptic('selection');
    const next = SPEECH_RATES[(SPEECH_RATES.indexOf(rate) + 1) % SPEECH_RATES.length];
    setRate(next);
    await saveSpeechRate(next);
    if (spoken && question && !solved) {
      stop();
      speak(question.card.id, question.card.question, 'front');
    }
  }, [rate, spoken, question, solved, stop, speak]);

  const solve = useCallback((attempts, auto) => {
    if (solvingRef.current) return;
    solvingRef.current = true;
    const firstTry = attempts === 0 && !auto;
    const nextStreak = firstTry ? streak + 1 : 0;
    const points = auto ? 0 : (ATTEMPT_POINTS[attempts] ?? 0) + (firstTry ? streakBonus(nextStreak) : 0);
    setStreak(nextStreak);
    setBestStreak((b) => Math.max(b, nextStreak));
    setScore((s) => s + points);
    setSolved({ points, attempts, auto });
    setResults((prev) => [...prev, { card: question.card, attempts, auto, points }]);
    showPoints(points);
    pulse.setValue(1);
    Animated.sequence([
      Animated.timing(pulse, { toValue: 1.03, duration: 120, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 160, useNativeDriver: true }),
    ]).start();
  }, [streak, question, showPoints, pulse]);

  const handlePick = (i) => {
    // After the 3rd wrong pick the answer is about to show: no more picks.
    if (!question || solved || solvingRef.current || wrongPicks.includes(i) || wrongPicks.length >= CHOICES - 1) return;
    if (i === question.correctIndex) {
      triggerHaptic('success');
      solve(wrongPicks.length, false);
      return;
    }
    triggerHaptic('error');
    shakes[i].shake();
    const nextWrong = [...wrongPicks, i];
    setWrongPicks(nextWrong);
    // Only the right one is left: show it, no points.
    if (nextWrong.length >= CHOICES - 1) setTimeout(() => solve(nextWrong.length, true), 450);
  };

  const handleNext = () => {
    stop();
    solvingRef.current = false;
    setCutOptions({});
    setWrongPicks([]);
    setSolved(null);
    setIndex((i) => i + 1);
  };

  if (round.length === 0) return null;

  if (finished) {
    const firstTryCount = results.filter((r) => r.attempts === 0 && !r.auto).length;
    return (
      <ResultView
        gradient={gradient}
        title={resultTitle(firstTryCount / round.length, t)}
        score={score}
        stats={[
          { label: t('quiz.firstTry', 'İlk denemede'), value: `${firstTryCount}/${round.length}` },
          { label: t('quiz.bestStreak', 'En uzun seri'), value: bestStreak },
          { label: t('quiz.time', 'Süre'), value: formatTime((endedAtRef.current || Date.now()) - startedAtRef.current) },
        ]}
        mistakes={results.filter((r) => r.attempts > 0 || r.auto).map((r) => r.card)}
        onNewRound={startRound}
        onFinish={() => navigation.goBack()}
        colors={colors}
        t={t}
        topInset={topInset}
        bottom={insets.bottom + 12}
      />
    );
  }

  const card = question.card;
  const showText = !spoken || Boolean(solved);
  const isSpeaking = speakingKey === card.id;
  const isLong = card.question.length > 80;
  // Lines that fit the card above its bottom controls.
  const lineHeight = isLong ? 24 : 28;
  const maxLines = Math.max(2, Math.floor((cardHeight - 48 - 52) / lineHeight) || 4);
  const extra = [card.example, card.note].filter((x) => x?.trim()).join(' · ');

  return (
    <View style={[styles.game, { paddingTop: topInset, paddingBottom: insets.bottom + 12 }]}>
      <ScoreBar
        left={`${index + 1}/${round.length} · ${scopeLabel}`}
        score={score}
        streak={streak}
        popup={popup}
        colors={colors}
      />
      <View style={[styles.track, { backgroundColor: colors.progressBar }]}>
        <View style={[styles.trackFill, { width: `${((index + (solved ? 1 : 0)) / round.length) * 100}%` }]} />
      </View>

      {/* Question: takes the space left above the options */}
      <Animated.View style={[styles.questionWrap, { transform: [{ scale: pulse }] }]} onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)}>
        <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.questionCard}>
          {/* soft light in the top-left corner */}
          <LinearGradient
            colors={STUDY_CORNER_LIGHT}
            locations={[0, 0.6]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.8, y: 0.8 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={styles.questionWatermark} pointerEvents="none">
            <PhosphorIcon icon={categoryIcon} size={170} color="rgba(255,255,255,0.08)" />
          </View>
          <View style={styles.questionBody}>
            {showText ? (
              <ClampedText
                text={card.question}
                maxLines={maxLines}
                style={[styles.questionText, isLong && styles.questionTextLong]}
                renderMore={() => (
                  <TouchableOpacity onPress={() => onOpenText(card.question)} style={styles.moreButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <PhosphorIcon icon={ICONS.expand} size={14} color="#fff" />
                    <Text style={styles.moreText}>{t('quiz.seeMore', 'Devamını gör')}</Text>
                  </TouchableOpacity>
                )}
              />
            ) : (
              <TouchableOpacity style={styles.listenBig} activeOpacity={0.8} onPress={speakQuestion}>
                <PhosphorIcon icon={isSpeaking ? ICONS.stopSpeak : ICONS.listen} size={34} color="#fff" />
                <Text style={styles.listenHint}>
                  {isSpeaking ? t('quiz.listening', 'Dinleniyor…') : t('quiz.tapToListen', 'Dinlemek için dokun')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          {isSpeechAvailable ? (
            <View style={styles.questionControls}>
              {showText ? (
                <TouchableOpacity
                  onPress={speakQuestion}
                  style={styles.controlButton}
                  accessibilityLabel={t('quiz.listenAgain', 'Tekrar dinle')}
                >
                  <PhosphorIcon icon={isSpeaking ? ICONS.stopSpeak : ICONS.speak} size={18} color="#fff" />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity onPress={cycleRate} style={styles.rateChip} accessibilityLabel={t('quiz.speed', 'Okuma hızı')}>
                <Text style={styles.rateText}>{formatRate(rate)}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </LinearGradient>
      </Animated.View>

      {/* Options: all the same height; a cut text opens in full from its icon */}
      <View style={styles.options}>
        {question.options.map((option, i) => {
          const isCorrect = i === question.correctIndex;
          const isWrong = wrongPicks.includes(i);
          let tint = null;
          if (isWrong) tint = WRONG;
          else if (solved && isCorrect) tint = CORRECT;
          return (
            <Animated.View key={`${card.id}_${option.id}`} style={shakes[i].style}>
              <Pressable
                onPress={() => handlePick(i)}
                disabled={Boolean(solved) || isWrong}
                style={({ pressed }) => [
                  styles.option,
                  { backgroundColor: tint ? tint + '26' : colors.cardBackground, borderColor: tint || 'transparent' },
                  solved && !tint && { opacity: 0.55 },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <View style={[styles.optionLetter, { backgroundColor: tint || 'rgba(255,255,255,0.08)' }]}>
                  {tint ? (
                    <PhosphorIcon icon={isWrong ? ICONS.close : ICONS.check} size={14} color="#fff" />
                  ) : (
                    <Text style={[styles.optionLetterText, { color: colors.muted }]}>{LETTERS[i]}</Text>
                  )}
                </View>
                <View style={styles.optionTextWrap}>
                  <ClampedText
                    text={option.answer}
                    maxLines={2}
                    style={[styles.optionText, { color: colors.text }]}
                    onOverflow={(cut) => setCutOptions((prev) => (prev[i] === cut ? prev : { ...prev, [i]: cut }))}
                  />
                </View>
                {/* Own column, a gap away from the text: before answering a cut
                    text opens in full; after, any option opens its card. */}
                <View style={styles.optionSide}>
                  {solved ? (
                    <TouchableOpacity
                      onPress={() => onOpenCard(option)}
                      hitSlop={{ top: 14, bottom: 14, left: 10, right: 10 }}
                      accessibilityLabel={t('quiz.cardInfo', 'Kartı gör')}
                    >
                      <PhosphorIcon icon={ICONS.info} size={18} color={colors.muted} />
                    </TouchableOpacity>
                  ) : cutOptions[i] ? (
                    <TouchableOpacity
                      onPress={() => onOpenText(option.answer)}
                      hitSlop={{ top: 14, bottom: 14, left: 10, right: 10 }}
                      accessibilityLabel={t('quiz.seeMore', 'Devamını gör')}
                    >
                      <PhosphorIcon icon={ICONS.expand} size={16} color={colors.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </Pressable>
            </Animated.View>
          );
        })}
      </View>

      {/* Fixed-height feedback line: hint, then points + the card's example / note */}
      <Pressable
        style={styles.feedback}
        disabled={!solved || !extra}
        onPress={() => onOpenCard(card)}
      >
        {!solved ? (
          <Text style={[styles.feedbackHint, { color: colors.muted }]}>
            {wrongPicks.length ? t('quiz.tryAgain', 'Tekrar dene') : t('quiz.pickCorrect', 'Doğru cevabı seç')}
          </Text>
        ) : (
          <>
            <Text
              style={[styles.feedbackTitle, { color: solved.auto ? colors.muted : solved.attempts === 0 ? CORRECT : '#FFB25E' }]}
              numberOfLines={1}
            >
              {solved.auto
                ? t('quiz.answerShown', 'Cevap gösterildi')
                : `${[t('quiz.firstTry', 'İlk denemede'), t('quiz.secondTry', 'İkinci denemede'), t('quiz.thirdTry', 'Üçüncü denemede')][solved.attempts]} · +${solved.points}`}
            </Text>
            {extra ? (
              <Text style={[styles.feedbackExtra, { color: colors.subtext }]} numberOfLines={1}>{extra}</Text>
            ) : null}
          </>
        )}
      </Pressable>

      <TouchableOpacity
        style={[styles.primaryButton, styles.nextButton, !solved && { opacity: 0.35 }]}
        activeOpacity={0.85}
        disabled={!solved}
        onPress={handleNext}
      >
        <LinearGradient colors={ORANGE} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.primaryButtonGradient}>
          <Text style={styles.primaryButtonText}>
            {index === round.length - 1 ? t('quiz.seeResult', 'Sonucu gör') : t('quiz.next', 'Devam')}
          </Text>
          <PhosphorIcon icon={ICONS.arrowRight} size={18} color="#fff" />
        </LinearGradient>
      </TouchableOpacity>
    </View>
  );
}

// ───────────────────────── Matching ─────────────────────────

function MatchTile({ text, height, state, onPress, onExpand, shakeStyle, colors, t }) {
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (state === 'done') Animated.timing(fade, { toValue: 0, duration: 260, delay: 220, useNativeDriver: true }).start();
    else if (state === 'revealed') Animated.timing(fade, { toValue: 0, duration: 260, delay: 700, useNativeDriver: true }).start();
    else fade.setValue(1);
  }, [state, fade]);
  let tint = null;
  if (state === 'selected') tint = ORANGE[0];
  else if (state === 'wrong') tint = WRONG;
  else if (state === 'done') tint = CORRECT;
  else if (state === 'revealed') tint = REVEALED;
  const [cut, setCut] = useState(false);
  // A cut text gives one line to the expand icon's row below it.
  const fitLines = Math.max(1, Math.floor((height - 20) / 18));
  const maxLines = cut ? Math.max(1, fitLines - 1) : fitLines;
  return (
    <Animated.View style={[{ height, opacity: fade }, shakeStyle]}>
      <Pressable
        onPress={onPress}
        disabled={state === 'done' || state === 'revealed'}
        style={({ pressed }) => [
          styles.matchTile,
          { backgroundColor: tint ? tint + '26' : colors.cardBackground, borderColor: tint || 'transparent' },
          pressed && { opacity: 0.8 },
        ]}
      >
        <ClampedText
          text={text}
          maxLines={maxLines}
          style={[styles.matchText, { color: colors.text }]}
          onOverflow={setCut}
        />
        {cut ? (
          <TouchableOpacity
            onPress={onExpand}
            style={styles.matchExpand}
            hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
            accessibilityLabel={t('quiz.seeMore', 'Devamını gör')}
          >
            <PhosphorIcon icon={ICONS.expand} size={13} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

function MatchGame({ pool, scopeLabel, gradient, colors, t, navigation, insets, topInset, onOpenText }) {
  const [pairs, setPairs] = useState([]); // cards of this round
  const [left, setLeft] = useState([]); // card ids, question side order
  const [right, setRight] = useState([]); // card ids, answer side order
  const [selected, setSelected] = useState(null); // { side, id }
  const [done, setDone] = useState(() => new Set());
  const [wrong, setWrong] = useState(null); // { leftId, rightId }
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [misses, setMisses] = useState(() => new Map()); // question card id -> wrong answers tried for it
  const [revealed, setRevealed] = useState(() => new Set()); // pairs shown after 3 misses (no points)
  const [gridHeight, setGridHeight] = useState(0);
  const askedIdsRef = useRef(new Set());
  const startedAtRef = useRef(Date.now());
  const endedAtRef = useRef(null);
  const { show: showPoints, popup } = usePointsPopup();
  const leftShakes = [useShake(), useShake(), useShake(), useShake(), useShake(), useShake()];
  const rightShakes = [useShake(), useShake(), useShake(), useShake(), useShake(), useShake()];

  const startRound = useCallback(() => {
    const eligible = distinctBy(distinctBy(pool, 'answer'), 'question');
    const round = pickFresh(eligible, askedIdsRef.current).slice(0, Math.min(MATCH_PAIRS, eligible.length));
    round.forEach((c) => askedIdsRef.current.add(c.id));
    setPairs(round);
    setLeft(shuffle(round.map((c) => c.id)));
    setRight(shuffle(round.map((c) => c.id)));
    setSelected(null);
    setDone(new Set());
    setWrong(null);
    setScore(0);
    setStreak(0);
    setBestStreak(0);
    setMistakes(0);
    setMisses(new Map());
    setRevealed(new Set());
    startedAtRef.current = Date.now();
    endedAtRef.current = null;
  }, [pool]);

  useEffect(() => { startRound(); }, [startRound]);

  const finished = pairs.length > 0 && done.size === pairs.length;
  useEffect(() => {
    if (finished && !endedAtRef.current) endedAtRef.current = Date.now();
  }, [finished]);

  const byId = useMemo(() => new Map(pairs.map((c) => [c.id, c])), [pairs]);

  const handlePress = (side, id) => {
    if (wrong || done.has(id)) return;
    if (!selected || selected.side === side) {
      triggerHaptic('selection');
      setSelected(selected?.side === side && selected.id === id ? null : { side, id });
      return;
    }
    const leftId = side === 'left' ? id : selected.id;
    const rightId = side === 'right' ? id : selected.id;
    setSelected(null);
    if (leftId === rightId) {
      // Points by how many wrong pairs this card was in: 100 / 50 / 25.
      const tries = misses.get(leftId) || 0;
      const firstTry = tries === 0;
      const nextStreak = firstTry ? streak + 1 : 0;
      const points = ATTEMPT_POINTS[Math.min(tries, ATTEMPT_POINTS.length - 1)] + (firstTry ? streakBonus(nextStreak) : 0);
      triggerHaptic('success');
      setStreak(nextStreak);
      setBestStreak((b) => Math.max(b, nextStreak));
      setScore((s) => s + points);
      showPoints(points);
      setDone((prev) => new Set(prev).add(leftId));
      return;
    }
    triggerHaptic('error');
    setStreak(0);
    setMistakes((m) => m + 1);
    // The miss counts for the question; after its 3rd miss the question's
    // own pair is shown in amber and leaves (no points), like the shown
    // answer in Bil Bakalım. The wrongly picked answer just goes back.
    const missCount = (misses.get(leftId) || 0) + 1;
    setMisses((prev) => new Map(prev).set(leftId, missCount));
    leftShakes[left.indexOf(leftId)]?.shake();
    rightShakes[right.indexOf(rightId)]?.shake();
    setWrong({ leftId, rightId });
    setTimeout(() => {
      setWrong(null);
      if (missCount >= ATTEMPT_POINTS.length) {
        setRevealed((prev) => new Set(prev).add(leftId));
        setDone((prev) => new Set(prev).add(leftId));
      }
    }, 450);
  };

  if (pairs.length === 0) return null;

  if (finished) {
    const missed = pairs.filter((c) => (misses.get(c.id) || 0) > 0);
    const clean = pairs.length - missed.length;
    return (
      <ResultView
        gradient={gradient}
        title={resultTitle(clean / pairs.length, t)}
        score={score}
        stats={[
          { label: t('quiz.mistakesCount', 'Hata'), value: mistakes },
          { label: t('quiz.bestStreak', 'En uzun seri'), value: bestStreak },
          { label: t('quiz.time', 'Süre'), value: formatTime((endedAtRef.current || Date.now()) - startedAtRef.current) },
        ]}
        mistakes={missed}
        onNewRound={startRound}
        onFinish={() => navigation.goBack()}
        colors={colors}
        t={t}
        topInset={topInset}
        bottom={insets.bottom + 12}
      />
    );
  }

  const rows = pairs.length;
  const gap = 10;
  const tileHeight = Math.min(96, Math.max(52, gridHeight ? (gridHeight - gap * (rows - 1)) / rows : 72));
  const tileState = (side, id) => {
    if (revealed.has(id)) return 'revealed';
    if (done.has(id)) return 'done';
    if (wrong && (side === 'left' ? wrong.leftId : wrong.rightId) === id) return 'wrong';
    if (selected?.side === side && selected.id === id) return 'selected';
    return 'idle';
  };

  return (
    <View style={[styles.game, { paddingTop: topInset, paddingBottom: insets.bottom + 12 }]}>
      <ScoreBar
        left={<>{`${done.size}/${rows} · `}<RoundClock startedAtRef={startedAtRef} running={!finished} /></>}
        score={score}
        streak={streak}
        popup={popup}
        colors={colors}
      />
      <View style={[styles.track, { backgroundColor: colors.progressBar }]}>
        <View style={[styles.trackFill, { width: `${(done.size / rows) * 100}%` }]} />
      </View>
      <Text style={[styles.matchHint, { color: colors.muted }]} numberOfLines={1}>
        {scopeLabel} · {t('quiz.matchHint', 'Soruyu cevabıyla eşleştir')}
      </Text>

      <View style={styles.matchGrid} onLayout={(e) => setGridHeight(e.nativeEvent.layout.height)}>
        {[['left', left, leftShakes, 'question'], ['right', right, rightShakes, 'answer']].map(([side, ids, shakes, field]) => (
          <View key={side} style={[styles.matchColumn, { gap }]}>
            {ids.map((id, i) => (
              <MatchTile
                key={`${side}_${id}`}
                text={byId.get(id)?.[field] || ''}
                height={tileHeight}
                state={tileState(side, id)}
                onPress={() => handlePress(side, id)}
                onExpand={() => onOpenText(byId.get(id)?.[field] || '')}
                shakeStyle={shakes[i]?.style}
                colors={colors}
                t={t}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

// ───────────────────────── Screen ─────────────────────────

export default function DeckQuizScreen({ route, navigation }) {
  const { deck, chapter, mode = 'quiz' } = route.params || {};
  const isMatch = mode === 'match';
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // iOS: the header is see-through and the game does not scroll, so it starts
  // below it, at the real header height known on the first frame (remembered
  // from DeckDetail). Android's header is opaque (content starts below).
  const stableHeaderHeight = useStableHeaderHeight();
  const topInset = Platform.OS === 'ios' ? stableHeaderHeight + 8 : 12;
  const { session } = useAuth();
  const userId = session?.user?.id;
  const [pool, setPool] = useState(null);
  const [distractorPool, setDistractorPool] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const textSheetRef = useRef(null);
  const [sheetText, setSheetText] = useState('');
  const [detailCard, setDetailCard] = useState(null);

  const gradient = getCategoryColors(colors, deck?.categories?.sort_order);
  const scopeLabel = chapter?.id
    ? chapterTitle(chapter, t)
    : t('deckDetail.allCards', 'Tüm kartlar');

  useLayoutEffect(() => {
    navigation.setOptions({
      title: isMatch ? t('deckDetail.modeMatch', 'Eşini Bul') : t('deckDetail.modeQuiz', 'Bil Bakalım'),
    });
  }, [navigation, isMatch, t]);

  // Chapter (or deck) cards; wrong answers also from the deck when the chapter is small.
  useEffect(() => {
    if (!deck?.id) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const scoped = await getQuizCardPool(deck.id, { chapterId: chapter?.id || null, userId });
        let others = scoped;
        if (!isMatch && chapter?.id && distinctBy(scoped, 'answer').length < CHOICES) {
          others = await getQuizCardPool(deck.id, { userId });
        }
        if (cancelled) return;
        setPool(scoped);
        setDistractorPool(others);
      } catch (e) {
        console.error('Game cards could not be loaded:', e);
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => { cancelled = true; };
  }, [deck?.id, chapter?.id, userId, isMatch]);

  const openText = useCallback((text) => {
    setSheetText(text);
    requestAnimationFrame(() => textSheetRef.current?.present());
  }, []);
  const openCard = useCallback((card) => setDetailCard(card), []);

  let body;
  if (loadError) {
    body = (
      <View style={styles.center}>
        <Text style={[styles.emptyText, { color: colors.muted }]}>{t('common.error', 'Hata')}</Text>
      </View>
    );
  } else if (!pool) {
    body = <DelayedSpinner />;
  } else if (
    (isMatch ? distinctBy(distinctBy(pool, 'answer'), 'question').length : pool.length) < MIN_CARDS
    || (!isMatch && distinctBy(distractorPool, 'answer').length < CHOICES)
  ) {
    body = (
      <View style={styles.center}>
        <PhosphorIcon icon={isMatch ? ICONS.match : ICONS.quiz} size={40} color={colors.muted} />
        <Text style={[styles.emptyText, { color: colors.muted }]}>
          {t('deckDetail.gameNeedsCards', { count: MIN_CARDS, defaultValue: 'Bu mod için destede en az {{count}} kart olmalı.' })}
        </Text>
        <TouchableOpacity style={[styles.secondaryButton, { backgroundColor: colors.cardBackground }]} onPress={() => navigation.goBack()}>
          <Text style={[styles.secondaryButtonText, { color: colors.text }]}>{t('quiz.finish', 'Bitir')}</Text>
        </TouchableOpacity>
      </View>
    );
  } else {
    const shared = { pool, scopeLabel, gradient, colors, t, navigation, insets, topInset, onOpenText: openText };
    body = isMatch
      ? <MatchGame {...shared} />
      : <QuizGame {...shared} deck={deck} distractorPool={distractorPool} onOpenCard={openCard} />;
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {body}
      <TextSheet sheetRef={textSheetRef} text={sheetText} colors={colors} t={t} />
      <CardDetailSheet
        card={detailCard}
        deck={deck}
        visible={Boolean(detailCard)}
        onDismiss={() => setDetailCard(null)}
        showLearningStatus={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 32,
  },
  emptyText: {
    ...typography.styles.body,
    textAlign: 'center',
  },
  game: {
    flex: 1,
    paddingHorizontal: 16,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 12,
  },
  topText: {
    flex: 1,
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  streakChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(249,138,33,0.16)',
  },
  streakText: {
    color: '#FFB25E',
    fontSize: fontSizes.caption,
    fontFamily: fonts.bold,
  },
  scoreText: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
    minWidth: 40,
    textAlign: 'right',
  },
  popup: {
    position: 'absolute',
    right: 0,
    top: -18,
  },
  popupText: {
    color: '#FFB25E',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.bold,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 14,
  },
  trackFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: ORANGE[0],
  },
  modeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  modeToggleItem: {
    width: 32,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeToggleItemOn: {
    backgroundColor: ORANGE[0],
  },

  // Multiple choice
  questionWrap: {
    flex: 1,
    minHeight: 150,
  },
  questionCard: {
    flex: 1,
    borderRadius: 28,
    borderCurve: 'continuous',
    padding: 24,
    overflow: 'hidden',
  },
  // tilted like the deck cards' category icon
  questionWatermark: {
    position: 'absolute',
    right: -44,
    bottom: -36,
    transform: [{ rotate: '-10deg' }],
  },
  questionBody: {
    flex: 1,
    justifyContent: 'center',
  },
  questionText: {
    ...typography.styles.title2,
    color: '#fff',
    textAlign: 'center',
    lineHeight: 28,
  },
  questionTextLong: {
    ...typography.styles.bodyLarge,
    fontFamily: fonts.semibold,
    lineHeight: 24,
  },
  moreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    marginTop: 10,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  moreText: {
    color: '#fff',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
  listenBig: {
    alignSelf: 'center',
    alignItems: 'center',
    gap: 10,
  },
  listenHint: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
  },
  questionControls: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    height: 36,
    marginTop: 12,
  },
  controlButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rateChip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rateText: {
    color: '#fff',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.bold,
  },
  options: {
    gap: 8,
    marginTop: 14,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: OPTION_HEIGHT,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  optionLetter: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionLetterText: {
    fontSize: fontSizes.footnote,
    fontFamily: fonts.bold,
  },
  optionTextWrap: {
    flex: 1,
  },
  optionSide: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: {
    ...typography.styles.body,
    lineHeight: 20,
  },
  feedback: {
    height: 46,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  feedbackHint: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
  },
  feedbackTitle: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.bold,
  },
  feedbackExtra: {
    fontSize: fontSizes.footnote,
    fontFamily: fonts.regular,
    marginTop: 2,
  },
  nextButton: {
    marginTop: 4,
  },

  // Matching
  matchHint: {
    fontSize: fontSizes.footnote,
    fontFamily: fonts.medium,
    marginBottom: 12,
  },
  matchGrid: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
  },
  matchColumn: {
    flex: 1,
  },
  matchTile: {
    flex: 1,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  matchText: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.medium,
    lineHeight: 18,
    textAlign: 'center',
  },
  matchExpand: {
    alignSelf: 'center',
    height: 16,
    justifyContent: 'center',
    marginTop: 2,
  },

  // Shared
  clampWrap: {
    alignSelf: 'stretch',
  },
  measureText: {
    position: 'absolute',
    left: 0,
    right: 0,
    opacity: 0,
  },
  primaryButton: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: ORANGE[0],
  },
  primaryButtonGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    paddingHorizontal: 20,
  },
  primaryButtonText: {
    color: '#fff',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  secondaryButton: {
    marginTop: 12,
    minHeight: 52,
    paddingHorizontal: 24,
    borderRadius: 26,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  secondaryButtonText: {
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.semibold,
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 14,
    paddingBottom: 8,
  },
  sheetClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetText: {
    ...typography.styles.bodyLarge,
    lineHeight: 26,
  },

  // Result
  resultScreen: {
    flex: 1,
    paddingHorizontal: 16,
  },
  resultSpacer: {
    flex: 1,
    minHeight: 16,
  },
  mistakesButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  mistakesIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderCurve: 'continuous',
    backgroundColor: WRONG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mistakesText: {
    flex: 1,
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
  },
  mistakesCount: {
    fontSize: fontSizes.subhead,
    fontFamily: fonts.semibold,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 14,
    paddingBottom: 12,
  },
  sheetTitle: {
    flex: 1,
    ...typography.styles.title3,
  },
  resultCard: {
    borderRadius: 28,
    borderCurve: 'continuous',
    overflow: 'hidden',
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  resultScore: {
    color: '#fff',
    fontSize: fontSizes.display,
    fontFamily: fonts.bold,
    marginTop: 6,
  },
  resultScoreLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: fontSizes.footnote,
    fontFamily: fonts.semibold,
  },
  resultTitle: {
    color: '#fff',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.semibold,
    marginTop: 10,
  },
  statsRow: {
    flexDirection: 'row',
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  statValue: {
    fontSize: fontSizes.title3,
    fontFamily: fonts.bold,
  },
  statLabel: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
    marginTop: 2,
  },
  listCard: {
    borderRadius: 26,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  mistakeRow: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 6,
  },
  mistakeQuestion: {
    fontSize: fontSizes.body,
    fontFamily: fonts.semibold,
  },
  mistakeLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  mistakeAnswer: {
    flex: 1,
    fontSize: fontSizes.subhead,
    fontFamily: fonts.regular,
  },
});
