import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, StyleSheet, TouchableOpacity, Pressable, Platform } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';
import {
  DAILY_GOAL_PRESETS,
  CUSTOM_GOAL_MIN,
  CUSTOM_GOAL_MAX,
  goalMinutes,
} from '../../services/ProfileService';

// Name of a goal: its preset title, or "Kendi hedefim" for a typed-in one.
export function goalName(goal, t) {
  const preset = DAILY_GOAL_PRESETS.find((p) => p.goal === goal);
  return preset
    ? t(`profile.activity.goals.${preset.key}.title`)
    : t('profile.activity.goals.custom.title', 'Kendi hedefim');
}

// ─── Daily goal sheet (Streak page: "Değiştir") ───

const CUSTOM_STEP = 5;
const clampGoal = (value) => Math.min(CUSTOM_GOAL_MAX, Math.max(CUSTOM_GOAL_MIN, value));
const roundToStep = (value) => Math.round(value / CUSTOM_STEP) * CUSTOM_STEP;

/**
 * − / + button of the custom goal stepper. A tap moves one step; holding it
 * repeats, faster after a moment, so 5 → 500 takes a few seconds.
 */
function StepButton({ label, disabled, onStep, colors, isDarkMode }) {
  const timerRef = useRef(null);
  const stop = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const start = () => {
    if (disabled) return;
    onStep();
    let repeats = 0;
    const tick = () => {
      repeats += 1;
      if (!onStep()) { stop(); return; }
      timerRef.current = setTimeout(tick, repeats > 8 ? 45 : 110);
    };
    timerRef.current = setTimeout(tick, 380);
  };

  return (
    <Pressable
      onPressIn={start}
      onPressOut={stop}
      disabled={disabled}
      hitSlop={8}
      style={({ pressed }) => [
        sheetStyles.stepButton,
        {
          backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)',
          opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
        },
      ]}
    >
      <Text style={[sheetStyles.stepLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const DailyGoalSheet = React.memo(function DailyGoalSheet({ sheetRef, goal, onSelect, colors, isDarkMode, bottomInset }) {
  const { t } = useTranslation();
  const isPreset = DAILY_GOAL_PRESETS.some((p) => p.goal === goal);
  const [customOpen, setCustomOpen] = useState(false);
  const [customValue, setCustomValue] = useState(goal);
  // The stepper reads the latest value while a button is held down.
  const customValueRef = useRef(goal);
  const setCustom = (value) => {
    customValueRef.current = value;
    setCustomValue(value);
  };

  const handleChange = useCallback((index) => {
    if (index === -1) setCustomOpen(false);
  }, []);

  const pick = (value) => {
    onSelect(value);
    sheetRef.current?.dismiss();
  };

  const openCustom = () => {
    triggerHaptic('selection');
    setCustom(clampGoal(roundToStep(goal)));
    setCustomOpen(true);
  };

  // One step; returns false at the limit so a held button stops repeating.
  const step = (direction) => () => {
    const next = clampGoal(customValueRef.current + direction * CUSTOM_STEP);
    if (next === customValueRef.current) return false;
    setCustom(next);
    triggerHaptic('selection');
    return true;
  };

  const meta = (count) => t('profile.activity.goalMeta', {
    count,
    min: goalMinutes(count),
    defaultValue: `Günde ${count} kart · ~${goalMinutes(count)} dk`,
  });
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border };

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      onChange={handleChange}
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView style={[sheetStyles.content, { paddingBottom: 20 }]}>
        <View style={sheetStyles.header}>
          <Text style={[typography.styles.title2, { color: colors.text, flex: 1 }]} numberOfLines={1}>
            {t('profile.activity.goalTitle', 'Günlük hedef')}
          </Text>
          <TouchableOpacity
            onPress={() => sheetRef.current?.dismiss()}
            hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
            accessibilityRole="button"
            accessibilityLabel={t('cardDetail.close', 'Kapat')}
            style={sheetStyles.close}
          >
            <PhosphorIcon icon={ICONS.close} size={24} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* Plain rows on the sheet background (no card), thin dividers. */}
        {DAILY_GOAL_PRESETS.map((preset, index) => {
          const selected = preset.goal === goal;
          return (
            <TouchableOpacity
              key={preset.key}
              activeOpacity={0.6}
              onPress={() => { triggerHaptic('selection'); pick(preset.goal); }}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[sheetStyles.row, index > 0 && divider]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[typography.styles.headline, { color: selected ? colors.buttonColor : colors.text }]}>
                  {t(`profile.activity.goals.${preset.key}.title`)}
                </Text>
                <Text style={[typography.styles.subhead, { color: colors.muted }]} numberOfLines={1}>
                  {`${meta(preset.goal)} · ${t(`profile.activity.goals.${preset.key}.desc`)}`}
                </Text>
              </View>
              {selected ? <PhosphorIcon icon={ICONS.check} size={22} color={colors.buttonColor} /> : null}
            </TouchableOpacity>
          );
        })}

        {/* Custom goal: a − / + stepper (5 to 500, steps of 5), no keyboard. */}
        <TouchableOpacity
          activeOpacity={customOpen ? 1 : 0.6}
          onPress={customOpen ? undefined : openCustom}
          style={[sheetStyles.row, divider]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[typography.styles.headline, { color: !isPreset ? colors.buttonColor : colors.text }]}>
              {t('profile.activity.goals.custom.title', 'Kendi hedefim')}
            </Text>
            <Text style={[typography.styles.subhead, { color: colors.muted }]} numberOfLines={1}>
              {customOpen || !isPreset
                ? meta(customOpen ? customValue : goal)
                : t('profile.activity.goals.custom.desc', {
                  min: CUSTOM_GOAL_MIN,
                  max: CUSTOM_GOAL_MAX,
                  defaultValue: `Sayıyı sen belirle (${CUSTOM_GOAL_MIN}–${CUSTOM_GOAL_MAX})`,
                })}
            </Text>
            {customOpen ? (
              <View style={sheetStyles.stepper}>
                <StepButton
                  label="−"
                  disabled={customValue <= CUSTOM_GOAL_MIN}
                  onStep={step(-1)}
                  colors={colors}
                  isDarkMode={isDarkMode}
                />
                <Text style={[sheetStyles.stepValue, { color: colors.text }]} numberOfLines={1}>
                  {t('profile.activity.goalCount', { count: customValue, defaultValue: `${customValue} kart` })}
                </Text>
                <StepButton
                  label="+"
                  disabled={customValue >= CUSTOM_GOAL_MAX}
                  onStep={step(1)}
                  colors={colors}
                  isDarkMode={isDarkMode}
                />
                <TouchableOpacity
                  onPress={() => { triggerHaptic('success'); pick(customValue); }}
                  activeOpacity={0.8}
                  style={[sheetStyles.customSave, { backgroundColor: colors.buttonColor }]}
                >
                  <Text style={[typography.styles.headline, { color: '#FFFFFF' }]}>
                    {t('profile.activity.goals.custom.save', 'Kaydet')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
          {!isPreset && !customOpen ? (
            <PhosphorIcon icon={ICONS.check} size={22} color={colors.buttonColor} />
          ) : null}
        </TouchableOpacity>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

export default DailyGoalSheet;

const sheetStyles = StyleSheet.create({
  content: {
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 6,
    paddingBottom: 14,
  },
  close: {
    backgroundColor: 'rgba(150, 150, 150, 0.1)',
    padding: 6,
    borderRadius: 99,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 2,
    paddingVertical: 13,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },
  stepButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: {
    fontSize: fontSizes.title2,
    fontFamily: fonts.semibold,
    lineHeight: 26,
  },
  stepValue: {
    minWidth: 76,
    textAlign: 'center',
    fontSize: fontSizes.bodyLarge,
    fontFamily: fonts.bold,
  },
  customSave: {
    marginLeft: 'auto',
    height: 40,
    paddingHorizontal: 18,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
