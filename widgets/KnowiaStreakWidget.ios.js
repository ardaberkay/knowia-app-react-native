// Lock Screen circular widget, iOS: the study streak (flame + days).
// The app writes a short timeline: today's streak now, 0 once the streak
// would break (see services/WidgetService.js, pushStreak).
import { AccessoryWidgetBackground, HStack, Image, Text, ZStack } from '@expo/ui/swift-ui';
import { containerBackground, font, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

const KnowiaStreakWidget = (props) => {
  'widget';
  const streak = props.streak || 0;
  return (
    <ZStack modifiers={[containerBackground('#00000000', 'widget'), widgetURL('knowia://home')]}>
      <AccessoryWidgetBackground />
      <HStack spacing={2}>
        <Image systemName={streak > 0 ? 'flame.fill' : 'flame'} size={15} />
        <Text modifiers={[font({ size: 22, weight: 'bold' })]}>{String(streak)}</Text>
      </HStack>
    </ZStack>
  );
};

export default createWidget('KnowiaStreak', KnowiaStreakWidget, { streak: 0 });
