import { Platform, Pressable, StyleSheet } from 'react-native';
import PhosphorIcon from './PhosphorIcon';
import { useTheme } from '../../theme/theme';

/** Size of the native header's own buttons. */
export const GLASS_ICON_BUTTON_SIZE = 44;

/**
 * Round icon button for the title rows we draw ourselves (tab screens have no
 * native header), looking like the native header's buttons: Liquid Glass on
 * iOS 26, the bare icon elsewhere.
 * symbol: SF Symbol name (iOS); icon: ICONS entry (Android).
 */
export default function GlassIconButton({ symbol, icon, label, onPress }) {
  const { colors } = useTheme();
  if (Platform.OS === 'ios') {
    const { Host, Button, Image } = require('@expo/ui/swift-ui');
    const { accessibilityLabel, buttonStyle, contentShape, frame, glassEffect, shapes } = require('@expo/ui/swift-ui/modifiers');
    return (
      <Host style={styles.button} colorScheme="dark">
        <Button
          onPress={onPress}
          modifiers={[
            buttonStyle('plain'),
            glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
            accessibilityLabel(label),
          ]}
        >
          <Image
            systemName={symbol}
            size={19}
            color={colors.text}
            modifiers={[
              frame({ width: GLASS_ICON_BUTTON_SIZE, height: GLASS_ICON_BUTTON_SIZE }),
              contentShape(shapes.circle()),
            ]}
          />
        </Button>
      </Host>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <PhosphorIcon icon={icon} size={24} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: GLASS_ICON_BUTTON_SIZE, height: GLASS_ICON_BUTTON_SIZE, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
