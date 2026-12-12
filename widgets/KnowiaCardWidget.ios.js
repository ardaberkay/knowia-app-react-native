// Home screen (small, medium) and Lock Screen (rectangular) card widget, iOS.
//
// Everything inside the 'widget' function runs in the widget extension's own
// runtime: no hooks, no imports other than Expo UI, nothing from module scope.
// All data arrives in props, one card per timeline entry (see
// services/WidgetService.js, buildCardEntries).
import { Button, Image, Rectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  buttonStyle,
  cornerRadius,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  opacity,
  padding,
  resizable,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

const KnowiaCardWidget = (props, environment) => {
  'widget';
  const ORANGE = '#F98A21';
  // Colours picked in the app (props.color). Text is dark on the light one.
  const PALETTE = {
    dark: { bg: '#1E1E1E' },
    navy: { bg: '#1B2333' },
    plum: { bg: '#2A1E2B' },
    forest: { bg: '#1C2A24' },
    cream: { bg: '#F4F1EA', q: '#1E1E1E', a: '#3A3A3A', ex: '#1E1E1E', tr: '#6A6A6A' },
  };
  const theme = Object.assign({ q: '#FFFFFF', a: '#E0E0E0', ex: '#FFFFFF', tr: '#BDBDBD' }, PALETTE[props.color] || PALETTE.dark);
  const BG = theme.bg;
  const family = environment.widgetFamily;
  // "app" (default): the style picked in the app's Widget settings, sent in props.
  const picked = environment.configuration && environment.configuration.mode;
  const mode = picked && picked !== 'app' ? picked : props.mode || 'open';
  const url = props.url || 'knowia://home';

  // Before the app has sent anything (a widget just added): skeleton bars.
  const bar = (width, height, color) => (
    <Rectangle modifiers={[foregroundStyle(color), frame({ width, height }), cornerRadius(height / 2), opacity(0.3)]} />
  );

  // Lock Screen: three lines at most, the system tints them.
  if (family === 'accessoryRectangular') {
    if (props.state === 'loading') {
      return (
        <VStack
          alignment="leading"
          spacing={7}
          modifiers={[frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'leading' }), containerBackground('#00000000', 'widget')]}
        >
          {bar(120, 11, '#FFFFFF')}
          {bar(96, 9, '#FFFFFF')}
          {bar(70, 9, '#FFFFFF')}
        </VStack>
      );
    }
    if (props.state !== 'card') {
      return (
        <VStack alignment="leading" modifiers={[containerBackground('#00000000', 'widget'), widgetURL(url)]}>
          <Text modifiers={[font({ size: 15, weight: 'semibold' }), lineLimit(2)]}>{props.message || 'Knowia'}</Text>
        </VStack>
      );
    }
    const lk = props.lk || { q: 1, a: 1, ex: false };
    return (
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'leading' }),
          containerBackground('#00000000', 'widget'),
          widgetURL(url),
        ]}
      >
        <Text modifiers={[font({ size: 15, weight: 'bold' }), lineLimit(lk.q)]}>{props.q}</Text>
        <Text modifiers={[font({ size: 15 }), lineLimit(lk.a)]}>{props.a}</Text>
        {lk.ex ? <Text modifiers={[font({ size: 14 }), lineLimit(1), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>{props.ex}</Text> : null}
      </VStack>
    );
  }

  const medium = family === 'systemMedium';
  const fit = (medium ? props.md : props.sm) || { q: 2, a: 2, ex: false };
  const hPad = medium ? 18 : 14;
  const showAnswer = mode !== 'flip' || props.revealed;

  const fold = props.fold ? (
    <Image uiImage={props.fold} modifiers={[resizable(), frame({ width: 34, height: 34 })]} />
  ) : null;
  // Soft orange light from the folded corner, and the big faded logo cut off
  // by the bottom-right corner (both drawn behind the text).
  const glow = props.glow ? (
    <Image uiImage={props.glow} modifiers={[resizable(), frame({ width: 240, height: 170 })]} />
  ) : null;
  const mark = props.mark ? (
    <VStack modifiers={[frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'bottomTrailing' })]}>
      <Image uiImage={props.mark} modifiers={[resizable(), frame({ width: 87, height: 83 })]} />
    </VStack>
  ) : null;

  let content;
  if (props.state === 'loading') {
    content = (
      <VStack
        alignment="leading"
        spacing={8}
        modifiers={[
          frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'topLeading' }),
          padding({ top: 16, leading: hPad, trailing: hPad, bottom: 12 }),
        ]}
      >
        {bar(48, 7, ORANGE)}
        {bar(medium ? 200 : 110, 14, theme.q)}
        {bar(medium ? 140 : 80, 14, theme.q)}
        {bar(medium ? 170 : 96, 10, theme.q)}
      </VStack>
    );
  } else if (props.state !== 'card') {
    // No deck picked yet, signed out, or every card learned.
    content = (
      <VStack
        spacing={8}
        modifiers={[frame({ maxWidth: 10000, maxHeight: 10000 }), padding({ horizontal: hPad })]}
      >
        {props.state === 'allLearned' ? (
          <Image systemName="checkmark.circle" size={30} color="#27AE60" />
        ) : null}
        <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(theme.q), lineLimit(2)]}>
          {props.message || ''}
        </Text>
      </VStack>
    );
  } else {
    content = (
      <VStack
        alignment="leading"
        spacing={3}
        modifiers={[
          frame({ maxWidth: 10000, maxHeight: 10000, alignment: 'topLeading' }),
          padding({ top: 14, leading: hPad, trailing: hPad, bottom: 12 }),
        ]}
      >
        <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(ORANGE), lineLimit(1), padding({ trailing: 24 })]}>
          {props.deck}
        </Text>
        <Text modifiers={[font({ size: medium ? 21 : 18, weight: 'bold' }), foregroundStyle(theme.q), lineLimit(fit.q)]}>
          {props.q}
        </Text>
        {showAnswer ? (
          <Text modifiers={[font({ size: 15 }), foregroundStyle(theme.a), lineLimit(fit.a)]}>{props.a}</Text>
        ) : null}
        {showAnswer && fit.ex ? (
          <Rectangle modifiers={[foregroundStyle(ORANGE), frame({ width: 24, height: 2 }), padding({ top: 4, bottom: 2 })]} />
        ) : null}
        {showAnswer && fit.ex ? (
          <Text modifiers={[font({ size: medium ? 12 : 11 }), foregroundStyle(theme.ex), lineLimit(1), padding({ trailing: 30 })]}>
            {props.ex}
          </Text>
        ) : null}
        {showAnswer && fit.ex && props.tr ? (
          <Text modifiers={[font({ size: medium ? 12 : 11 }), foregroundStyle(theme.tr), lineLimit(1), padding({ trailing: 30 })]}>
            {props.tr}
          </Text>
        ) : null}
        {!showAnswer ? <Spacer /> : null}
        {!showAnswer ? (
          <Button
            target="flip"
            onPress={() => Object.assign({}, props, { revealed: true })}
            modifiers={[buttonStyle('plain')]}
          >
            <Image systemName="arrow.triangle.2.circlepath" size={18} color={ORANGE} />
          </Button>
        ) : null}
      </VStack>
    );
  }

  return (
    <ZStack
      alignment="topTrailing"
      modifiers={[
        frame({ maxWidth: 10000, maxHeight: 10000 }),
        containerBackground(BG, 'widget'),
        widgetURL(url),
      ]}
    >
      {glow}
      {mark}
      {content}
      {fold}
    </ZStack>
  );
};

export default createWidget('KnowiaCard', KnowiaCardWidget, {
  state: 'loading',
});
