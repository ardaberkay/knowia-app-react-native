// Home screen card widget, Android (Jetpack Compose subset that Glance supports).
//
// Android widgets have no timeline: the whole pack (up to 50 cards) is in
// props, `index` says which card is showing. The background task
// (services/WidgetService.js) moves `index` about every 30 minutes, the
// Next button moves it right away. Everything inside the 'widget' function
// runs in the widget runtime: nothing from module scope, no hooks.
import { Box, Button, Column, Image, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  size,
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';

const KnowiaCardWidget = (props) => {
  'widget';
  const ORANGE = '#F98A21';
  // Colours picked in the app (props.color). Text is dark on the light one.
  const PALETTE = {
    dark: { bg: '#1E1E1E' },
    navy: { bg: '#1B2333' },
    plum: { bg: '#2A1E2B' },
    forest: { bg: '#1C2A24' },
    cream: { bg: '#F4F1EA', q: '#1E1E1E', a: '#3A3A3A', ex: '#1E1E1E', tr: '#6A6A6A', button: '#E4DFD3' },
  };
  const theme = Object.assign(
    { q: '#FFFFFF', a: '#E0E0E0', ex: '#FFFFFF', tr: '#BDBDBD', button: '#2C2C2C' },
    PALETTE[props.color] || PALETTE.dark
  );
  const BG = theme.bg;
  const cards = props.cards || [];
  const count = cards.length;
  const index = count > 0 ? (props.index || 0) % count : 0;
  const card = count > 0 ? cards[index] : null;
  const fit = (card && card.md) || { q: 2, a: 2, ex: false };
  const showAnswer = props.mode !== 'flip' || props.revealed;

  const fold = props.fold ? (
    <Box modifiers={[fillMaxSize()]} contentAlignment="topEnd">
      <Image source={{ uri: props.fold }} contentDescription={null} modifiers={[size(34, 34)]} />
    </Box>
  ) : null;

  // Soft orange light from the folded corner, and the big faded logo cut off
  // by the bottom-right corner (both drawn behind the text).
  const glow = props.glow ? (
    <Box modifiers={[fillMaxSize()]} contentAlignment="topEnd">
      <Image source={{ uri: props.glow }} contentDescription={null} modifiers={[size(240, 170)]} />
    </Box>
  ) : null;
  const mark = props.mark ? (
    <Box modifiers={[fillMaxSize()]} contentAlignment="bottomEnd">
      <Image source={{ uri: props.mark }} contentDescription={null} modifiers={[size(87, 83)]} />
    </Box>
  ) : null;

  if (!card || props.state !== 'card') {
    return (
      <Box modifiers={[fillMaxSize(), background(BG), cornerRadius(22)]}>
        {glow}
        <Column
          modifiers={[fillMaxSize(), padding(18, 16, 18, 16)]}
          verticalArrangement="center"
          horizontalAlignment="center"
        >
          {props.logo ? (
            <Image source={{ uri: props.logo }} contentDescription={null} modifiers={[size(28, 28)]} />
          ) : null}
          <Spacer modifiers={[height(8)]} />
          <Text color={theme.q} maxLines={2} style={{ fontSize: 15, fontWeight: 'bold', textAlign: 'center' }}>
            {props.message || 'Knowia'}
          </Text>
        </Column>
        {fold}
      </Box>
    );
  }

  return (
    <Box modifiers={[fillMaxSize(), background(BG), cornerRadius(22)]}>
      {glow}
      {mark}
      <Column modifiers={[fillMaxSize(), padding(18, 14, 18, 12)]}>
        <Row verticalAlignment="center" modifiers={[fillMaxWidth(), padding(0, 0, 30, 0)]}>
          <Text color={ORANGE} maxLines={1} style={{ fontSize: 10, fontWeight: 'bold' }}>
            {card.deck}
          </Text>
        </Row>
        <Spacer modifiers={[height(4)]} />
        <Text color={theme.q} maxLines={fit.q} style={{ fontSize: 20, fontWeight: 'bold' }}>
          {card.q}
        </Text>
        {showAnswer ? (
          <Text color={theme.a} maxLines={fit.a} style={{ fontSize: 15 }}>
            {card.a}
          </Text>
        ) : null}
        {showAnswer && fit.ex ? <Spacer modifiers={[height(6)]} /> : null}
        {showAnswer && fit.ex ? <Box modifiers={[size(24, 2), background(ORANGE)]} /> : null}
        {showAnswer && fit.ex ? <Spacer modifiers={[height(4)]} /> : null}
        {showAnswer && fit.ex ? (
          <Text color={theme.ex} maxLines={1} style={{ fontSize: 12 }} modifiers={[padding(0, 0, 56, 0)]}>
            {card.ex}
          </Text>
        ) : null}
        {showAnswer && fit.ex && card.tr ? (
          <Text color={theme.tr} maxLines={1} style={{ fontSize: 12 }} modifiers={[padding(0, 0, 56, 0)]}>
            {card.tr}
          </Text>
        ) : null}
      </Column>
      {fold}
      <Box modifiers={[fillMaxSize(), padding(0, 0, 14, 14)]} contentAlignment="bottomEnd">
        <Row verticalAlignment="center">
          {!showAnswer && props.flipIcon ? (
            <Button
              target="flip"
              onClick={() => Object.assign({}, props, { revealed: true })}
              colors={{ containerColor: theme.button }}
              modifiers={[size(44, 44), cornerRadius(22)]}
            >
              <Image source={{ uri: props.flipIcon }} contentDescription={null} modifiers={[size(22, 22)]} />
            </Button>
          ) : null}
          {!showAnswer && props.flipIcon ? <Spacer modifiers={[width(8)]} /> : null}
          {count > 1 && props.nextIcon ? (
            <Button
              target="next"
              onClick={() => Object.assign({}, props, { index: (index + 1) % count, revealed: false })}
              colors={{ containerColor: ORANGE }}
              modifiers={[size(44, 44), cornerRadius(22)]}
            >
              <Image source={{ uri: props.nextIcon }} contentDescription={null} modifiers={[size(20, 20)]} />
            </Button>
          ) : null}
        </Row>
      </Box>
    </Box>
  );
};

export default createWidget('KnowiaCard', KnowiaCardWidget, {
  state: 'empty',
  message: 'Knowia',
  cards: [],
  index: 0,
});
