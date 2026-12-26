import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import CreateButton from '../tools/CreateButton';
import { ICONS } from '../../theme/icons';
import { useTheme } from '../../theme/theme';
import { fontSizes, fonts, lineHeights, typography } from '../../theme/typography';
import { triggerHaptic } from '../../lib/hapticManager';

/**
 * Short "Nasıl oluşturulur?" guide: a drawing, one title and one sentence per
 * step. The sheet keeps its height on every step.
 *
 * steps: [{ title, text }]
 * artHeight: fixed height of the drawing
 * renderArt(step, active): active is false while the sheet is closed
 */
export default function StepGuideSheet({ isVisible, onClose, steps, artHeight, renderArt }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const isLast = step === steps.length - 1;

  const sheetRef = useRef(null);
  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;
  useEffect(() => {
    if (isVisible) {
      setStep(0);
      sheetRef.current?.present();
    } else {
      sheetRef.current?.dismiss();
    }
  }, [isVisible]);
  // Swipe/backdrop dismiss tells the parent; skipped when the parent closed it.
  const handleDismiss = () => {
    if (visibleRef.current) onClose();
  };

  const goTo = (next) => {
    triggerHaptic('selection');
    setStep(next);
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      onDismiss={handleDismiss}
      enablePanDownToClose
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
    >
      <BottomSheetView style={styles.content}>
        <View style={styles.header}>
          <Text style={[typography.styles.title2, styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
            {t('form.howToTitle', 'Nasıl oluşturulur?')}
          </Text>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t('cardDetail.close', 'Kapat')}
            style={styles.close}
          >
            <PhosphorIcon icon={ICONS.close} size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* One bar per step; tapping a bar opens its step. */}
        <View style={styles.bars}>
          {steps.map((item, index) => (
            <Pressable
              key={item.title}
              onPress={() => goTo(index)}
              hitSlop={{ top: 12, bottom: 12 }}
              accessibilityRole="button"
              accessibilityLabel={item.title}
              accessibilityState={{ selected: index === step }}
              style={[styles.bar, { backgroundColor: index <= step ? colors.buttonColor : 'rgba(255, 255, 255, 0.16)' }]}
            />
          ))}
        </View>

        <View style={[styles.art, { height: artHeight }]} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {renderArt(step, isVisible)}
        </View>

        {/* Every step's text lies side by side, so the row is as tall as the
            longest one and nothing below it moves. */}
        <View style={styles.textWindow}>
          <View
            style={[
              styles.textRow,
              { width: `${steps.length * 100}%`, transform: [{ translateX: `${(-100 / steps.length) * step}%` }] },
            ]}
          >
            {steps.map((item, index) => (
              <View
                key={item.title}
                style={styles.textCell}
                accessibilityElementsHidden={index !== step}
                importantForAccessibility={index === step ? 'auto' : 'no-hide-descendants'}
              >
                <Text style={[typography.styles.title3, styles.center, { color: colors.text }]}>{item.title}</Text>
                <Text style={[styles.text, styles.center, { color: colors.muted }]}>{item.text}</Text>
              </View>
            ))}
          </View>
        </View>

        <CreateButton
          text={isLast ? t('home.activity.start', 'Başla') : t('quiz.next', 'Devam')}
          onPress={isLast ? onClose : () => goTo(step + 1)}
          style={styles.button}
        />
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerTitle: { flex: 1 },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(150, 150, 150, 0.14)' },
  bars: { flexDirection: 'row', gap: 6, marginTop: 12 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  art: { marginTop: 22, alignItems: 'center' },
  textWindow: { marginTop: 14, marginBottom: 20, overflow: 'hidden' },
  textRow: { flexDirection: 'row', alignItems: 'flex-start' },
  textCell: { flex: 1, paddingHorizontal: 8, gap: 5 },
  center: { textAlign: 'center' },
  text: { fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  button: { flex: 0 },
});
