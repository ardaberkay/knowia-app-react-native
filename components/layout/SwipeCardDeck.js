import {
    forwardRef,
    memo,
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
  } from 'react';
  import { StyleSheet, View, useWindowDimensions } from 'react-native';
  import { Gesture, GestureDetector } from 'react-native-gesture-handler';
  import Reanimated, {
    cancelAnimation,
    Easing,
    runOnJS,
    runOnUI,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withRepeat,
    withSpring,
    withTiming,
  } from 'react-native-reanimated';
  import { LinearGradient } from 'expo-linear-gradient';
  
  const DEFAULT_STACK_COUNT = 3;
  const DEFAULT_SWIPE_DURATION = 450;
  const DEFAULT_SWIPE_THRESHOLD_RATIO = 0.24;
  const DEFAULT_VELOCITY_THRESHOLD = 650;
  const DEFAULT_ROTATION_DEG = 9;
  const HORIZONTAL_ACTIVATION_PX = 10;
  const VERTICAL_FAIL_PX = 6;
  // A tap may drift a little and last a moment: a horizontal move past
  // HORIZONTAL_ACTIVATION_PX turns into a swipe anyway (the pan wins the race).
  const TAP_MAX_DISTANCE_PX = 14;
  const TAP_MAX_DURATION_MS = 400;
  // Card flip timeline. A tap flips the card entirely on the UI thread; React
  // is only told afterwards (onCardFlip).
  const FLIP_TIMING = { duration: 280, easing: Easing.out(Easing.cubic) };
  
  // Next card's entrance (its text scaling in), same timeline wherever it starts.
  const ENTRANCE_SPRING = { damping: 12, stiffness: 400, mass: 0.45, overshootClamping: false };
  const ENTRANCE_FADE = { duration: 30 };
  const SPRING_BACK = { damping: 24, stiffness: 310, mass: 0.7 };
  // Counters' icon/colour going back to the number after a card is let go.
  const COUNTER_SETTLE = { duration: 160, easing: Easing.out(Easing.quad) };
  // The card at the back of the deck (two under the top one, unseen) mounts
  // this long after a card has landed, and not while a flip is playing:
  // building it in the same moment made a quick flip of the new card stutter.
  const BACK_CARD_DELAY_MS = 250;

  // The animated values of one card on screen. The deck owns a fixed set of
  // them and a card uses the slot of its index, so the deck's single gesture
  // can move whichever card is on top, entirely on the UI thread.
  // One more slot than cards drawn: a card entering the window never shares a
  // slot with one still in it.
  const SLOT_COUNT = 4;
  const slotOf = (index) => {
    'worklet';
    return ((index % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
  };
  const useCardSlot = (shownAtStart) => {
    const translateX = useSharedValue(0);
    const flipProgress = useSharedValue(0);
    const isAnimating = useSharedValue(0);
    const entranceProgress = useSharedValue(shownAtStart ? 1 : 0);
    const entranceOpacity = useSharedValue(shownAtStart ? 1 : 0);
    return useMemo(
      () => ({ translateX, flipProgress, isAnimating, entranceProgress, entranceOpacity }),
      [entranceOpacity, entranceProgress, flipProgress, isAnimating, translateX]
    );
  };

  // One card of the deck: draws the card and its action buttons, and follows
  // its slot's values. It takes no touches itself (the deck's gesture does);
  // only the action buttons do.
  const SwipeCardLayer = memo(function SwipeCardLayer({
    card,
    cardIndex,
    isActive,
    // The active card and the one right under it: the latter takes over the
    // moment the active one is let go, so its buttons are already there.
    canInteract,
    slot,
    uiActiveIndex,
    cardWidth,
    cardHeight,
    renderCard,
    renderCardActions = null,
    maxRotation,
    skipEntrance = false,
  }) {
    const { translateX, flipProgress, isAnimating, entranceProgress, entranceOpacity } = slot;
    // The card shown when the screen opens is already in place on its first
    // frame (a spring there reads as the screen glitching); every card after
    // it gets the entrance animation. Only read on mount.
    const instantEntranceRef = useRef(skipEntrance);
    const cardId = card?.card_id;

    useEffect(() => {
      // The layer is keyed by card at the parent level, so this runs when the
      // slot gets a new card: it starts clean.
      if (instantEntranceRef.current) return;
      cancelAnimation(translateX);
      cancelAnimation(flipProgress);
      cancelAnimation(entranceProgress);
      cancelAnimation(entranceOpacity);
      translateX.value = 0;
      isAnimating.value = 0;
      flipProgress.value = 0;
      entranceProgress.value = 0;
      entranceOpacity.value = 0;
    }, [cardId, entranceOpacity, entranceProgress, flipProgress, isAnimating, translateX]);

    useEffect(() => {
      if (!isActive || cardId == null) {
        instantEntranceRef.current = false;
        // Not the active card: its content stays hidden, unless it has
        // already taken over on the UI thread (the card above is flying off).
        runOnUI(() => {
          'worklet';
          if (uiActiveIndex.value === cardIndex) return;
          cancelAnimation(entranceProgress);
          cancelAnimation(entranceOpacity);
          entranceProgress.value = 0;
          entranceOpacity.value = 0;
        })();
        return;
      }

      cancelAnimation(entranceProgress);
      cancelAnimation(entranceOpacity);

      if (instantEntranceRef.current) {
        instantEntranceRef.current = false;
        entranceProgress.value = 1;
        entranceOpacity.value = 1;
        return;
      }

      // Already 1 if the card took over while the one above was flying off.
      entranceProgress.value = withSpring(1, ENTRANCE_SPRING);
      entranceOpacity.value = withTiming(1, ENTRANCE_FADE);
    }, [cardId, cardIndex, entranceOpacity, entranceProgress, isActive, uiActiveIndex]);

    // IMPORTANT: zIndex is derived from the card's absolute index, so the
    // next card keeps the same native stacking order (e.g. 99 stays 99)
    // instead of changing 99 -> 100. This avoids an Android compositor
    // reorder/repaint at the exact frame where the old top card disappears.
    const layerZIndex = 100000 - cardIndex;

    const layerStyle = useAnimatedStyle(() => {
      const rotation = (translateX.value / Math.max(1, cardWidth)) * maxRotation;
      return {
        transform: [
          { translateX: translateX.value },
          // No vertical movement: every card stays on the same centre line.
          { rotateZ: `${rotation}deg` },
        ],
        zIndex: layerZIndex,
        // Same compositor elevation for every card, so the cards cannot
        // visually float relative to each other.
        elevation: 10,
      };
    });

    // Memoised: a change that only touches the action buttons (favourite,
    // read aloud, 'see more') re-renders the buttons, not the card's content.
    const content = useMemo(() => renderCard?.(card, {
      isActive,
      isPreview: !isActive,
      index: cardIndex,
      swipeX: translateX,
      flipProgress,
      entranceProgress,
      entranceOpacity,
      cardWidth,
      cardHeight,
    }), [renderCard, card, isActive, cardIndex, translateX, flipProgress, entranceProgress, entranceOpacity, cardWidth, cardHeight]);

    // The buttons sit in the card's layer, so they move with the card, and
    // above the deck's touch surface, so pressing one never flips the card.
    const actions = canInteract
      ? renderCardActions?.(card, {
          isActive,
          isNext: !isActive,
          index: cardIndex,
          swipeX: translateX,
          flipProgress,
          entranceProgress,
          entranceOpacity,
          cardWidth,
          cardHeight,
        })
      : null;

    return (
      <Reanimated.View
        style={[
          styles.layer,
          { width: cardWidth, height: cardHeight },
          layerStyle,
        ]}
        pointerEvents={canInteract ? 'box-none' : 'none'}
      >
        <View style={styles.cardSurface} pointerEvents="none">
          {content}
        </View>

        {actions}
      </Reanimated.View>
    );
  }, (prev, next) => (
    prev.card === next.card &&
    prev.cardIndex === next.cardIndex &&
    prev.isActive === next.isActive &&
    prev.canInteract === next.canInteract &&
    prev.slot === next.slot &&
    prev.uiActiveIndex === next.uiActiveIndex &&
    prev.cardWidth === next.cardWidth &&
    prev.cardHeight === next.cardHeight &&
    prev.renderCard === next.renderCard &&
    prev.renderCardActions === next.renderCardActions &&
    prev.maxRotation === next.maxRotation
  ));

  // How swiping works:
  // - One gesture for the whole deck. It moves the card on top through that
  //   card's slot, on the UI thread.
  // - When a card is let go, the card under it takes over at once (still on
  //   the UI thread): it shows its text and can be tapped or dragged while the
  //   first one is flying off.
  // - React hears about the swipe only when the flight is over (onSwiped), so
  //   nothing renders during the flight and the animation never drops frames.
  const SwipeCardDeck = forwardRef(function SwipeCardDeck({
    cards,
    currentIndex = 0,
    disabled = false,
    // The card under the active one must not take over (it is not part of
    // the session any more): it stays a plain preview.
    holdNext = false,
    cardWidth,
    cardHeight,
    renderCard,
    renderCardActions = null,
    onSwipeStart = () => {},
    onSwiped = () => {},
    onSwipeCancelled = () => {},
    onCardFlip = () => {},
    activeSwipeX,
    stackSize = DEFAULT_STACK_COUNT,
    swipeThreshold = Math.max(80, cardWidth * DEFAULT_SWIPE_THRESHOLD_RATIO),
    velocityThreshold = DEFAULT_VELOCITY_THRESHOLD,
    swipeAnimationDuration = DEFAULT_SWIPE_DURATION,
    maxRotation = DEFAULT_ROTATION_DEG,
    style,
  }, ref) {
    const cardsRef = useRef(cards);
    cardsRef.current = cards;
    const currentIndexRef = useRef(currentIndex);
    currentIndexRef.current = currentIndex;
    // True only during the deck's first render: its first active card skips
    // the entrance animation.
    const isFirstRenderRef = useRef(true);
    useEffect(() => { isFirstRenderRef.current = false; }, []);

    const firstSlot = useRef(slotOf(currentIndex)).current;
    const slot0 = useCardSlot(firstSlot === 0);
    const slot1 = useCardSlot(firstSlot === 1);
    const slot2 = useCardSlot(firstSlot === 2);
    const slot3 = useCardSlot(firstSlot === 3);
    const slots = useMemo(() => [slot0, slot1, slot2, slot3], [slot0, slot1, slot2, slot3]);

    // The card that takes touches. Moves on as soon as a card is let go,
    // ahead of React's currentIndex, and never past maxIndex (the last card
    // that is mounted and allowed to take over).
    const uiActiveIndex = useSharedValue(currentIndex);
    const maxIndex = useSharedValue(currentIndex);
    // The card being dragged, fixed for the length of one drag.
    const panIndex = useSharedValue(-1);
    // Index of the card whose swipe the counters follow (activeSwipeX). A card
    // that finishes its flight resets them only if no newer card took over.
    const swipeOwner = useSharedValue(-1);
    // JS mirror of uiActiveIndex, and how many cards are flying off right now.
    const activeIndexRef = useRef(currentIndex);
    const flightsRef = useRef(0);
    // What a programmatic swipe carries along (e.g. the skip minutes).
    const pendingMetaRef = useRef(new Map());
    const flightMetaRef = useRef(new Map());

    // The top card and the one under it are always there; the one at the back
    // (unseen) comes a moment later, see BACK_CARD_DELAY_MS.
    const [backReadyFor, setBackReadyFor] = useState(currentIndex);
    const backTimerRef = useRef(null);
    const flipEndsAtRef = useRef(0);
    const mountBackCard = useCallback(() => {
      if (backTimerRef.current) {
        clearTimeout(backTimerRef.current);
        backTimerRef.current = null;
      }
      setBackReadyFor(currentIndexRef.current);
    }, []);
    const scheduleBackCard = useCallback((delay) => {
      if (backTimerRef.current) clearTimeout(backTimerRef.current);
      backTimerRef.current = setTimeout(function waitForQuiet() {
        const flipLeft = flipEndsAtRef.current - Date.now();
        if (flipLeft > 0) {
          backTimerRef.current = setTimeout(waitForQuiet, flipLeft);
          return;
        }
        backTimerRef.current = null;
        setBackReadyFor(currentIndexRef.current);
      }, delay);
    }, []);
    useEffect(() => {
      if (backReadyFor !== currentIndex) scheduleBackCard(BACK_CARD_DELAY_MS);
    }, [backReadyFor, currentIndex, scheduleBackCard]);
    useEffect(() => () => {
      if (backTimerRef.current) clearTimeout(backTimerRef.current);
    }, []);

    const visibleCount = Math.max(1, Math.min(stackSize, SLOT_COUNT - 1));
    const windowCount = backReadyFor === currentIndex ? visibleCount : Math.min(visibleCount, 2);
    const visibleCards = useMemo(() => {
      return cards?.slice(currentIndex, currentIndex + windowCount) || [];
    }, [cards, currentIndex, windowCount]);
    const backCardMissing = visibleCards.length < Math.min(visibleCount, (cards?.length ?? 0) - currentIndex);
    const backCardMissingRef = useRef(backCardMissing);
    backCardMissingRef.current = backCardMissing;
    const lastVisibleIndex = currentIndex + visibleCards.length - 1;

    useLayoutEffect(() => {
      maxIndex.value = holdNext ? currentIndex : lastVisibleIndex;
      // With a card still in flight the UI thread is ahead of React; leave it.
      // Otherwise (including undo) React's index is the truth.
      if (flightsRef.current === 0 || currentIndex > activeIndexRef.current) {
        if (currentIndex < activeIndexRef.current && activeSwipeX) activeSwipeX.value = 0;
        activeIndexRef.current = currentIndex;
        uiActiveIndex.value = currentIndex;
      }
    }, [activeSwipeX, currentIndex, holdNext, lastVisibleIndex, maxIndex, uiActiveIndex]);

    // A card was let go and is flying off. Refs only: nothing renders here.
    const handleFlightStart = useCallback((index, direction, programmatic) => {
      activeIndexRef.current = index + 1;
      flightsRef.current += 1;
      // Swiped again before the back card came: the card under the new top
      // one is needed now.
      if (backCardMissingRef.current) mountBackCard();
      const meta = programmatic ? pendingMetaRef.current.get(index) ?? null : null;
      pendingMetaRef.current.delete(index);
      flightMetaRef.current.set(index, meta);
      onSwipeStart?.(index, direction, meta);
    }, [mountBackCard, onSwipeStart]);

    // The flight is over: now React moves on to the next card.
    const handleFlightEnd = useCallback((index, direction, finished) => {
      flightsRef.current = Math.max(0, flightsRef.current - 1);
      const meta = flightMetaRef.current.get(index) ?? null;
      flightMetaRef.current.delete(index);
      if (!finished) {
        // Cut short: nothing was swiped, go back to what React shows.
        if (flightsRef.current === 0) {
          activeIndexRef.current = currentIndexRef.current;
          uiActiveIndex.value = currentIndexRef.current;
        }
        onSwipeCancelled?.(index, true);
        return;
      }
      onSwiped?.(index, direction, meta);
    }, [onSwipeCancelled, onSwiped, uiActiveIndex]);

    // A drag that was not far or fast enough sprang back.
    const handleSwipeCancelled = useCallback((index) => {
      onSwipeCancelled?.(index, false);
    }, [onSwipeCancelled]);

    // JS is notified once per flip; no React state is involved in the flip.
    const handleCardFlip = useCallback((index, flipped) => {
      flipEndsAtRef.current = Date.now() + FLIP_TIMING.duration + 40;
      if (index !== activeIndexRef.current) return;
      onCardFlip?.(index, flipped);
    }, [onCardFlip]);

    // Sends the card off the screen and lets the one under it take over.
    const startFlyOut = useCallback((index, direction, programmatic) => {
      'worklet';
      const slot = slots[slotOf(index)];
      slot.isAnimating.value = 1;
      uiActiveIndex.value = index + 1;
      swipeOwner.value = index;

      const nextIndex = index + 1;
      if (nextIndex <= maxIndex.value) {
        const next = slots[slotOf(nextIndex)];
        next.entranceProgress.value = withSpring(1, ENTRANCE_SPRING);
        next.entranceOpacity.value = withTiming(1, ENTRANCE_FADE);
      }

      const directionName = direction > 0 ? 'right' : 'left';
      runOnJS(handleFlightStart)(index, directionName, programmatic);

      const targetX = direction > 0
        ? cardWidth + 220
        : -(cardWidth + 220);
      const timingConfig = { duration: swipeAnimationDuration };
      slot.translateX.value = withTiming(
        targetX,
        timingConfig,
        (finished) => {
          'worklet';
          if (!finished) slot.isAnimating.value = 0;
          runOnJS(handleFlightEnd)(index, directionName, Boolean(finished));
        }
      );
      // The counters already show the swipe's new number (the screen counts
      // it at release): their icon and colour go back right away.
      if (activeSwipeX) {
        activeSwipeX.value = withTiming(0, COUNTER_SETTLE);
      }
    }, [activeSwipeX, cardWidth, handleFlightEnd, handleFlightStart, maxIndex, slots, swipeAnimationDuration, swipeOwner, uiActiveIndex]);

    // Flips the card on top.
    const flipTopCard = useCallback(() => {
      'worklet';
      const index = uiActiveIndex.value;
      if (index > maxIndex.value) return;
      const slot = slots[slotOf(index)];
      if (slot.isAnimating.value) return;
      const flipped = slot.flipProgress.value < 0.5;
      slot.flipProgress.value = withTiming(flipped ? 1 : 0, FLIP_TIMING);
      runOnJS(handleCardFlip)(index, flipped);
    }, [handleCardFlip, maxIndex, slots, uiActiveIndex]);

    const panGesture = useMemo(() => {
      return Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX([-HORIZONTAL_ACTIVATION_PX, HORIZONTAL_ACTIVATION_PX])
        .failOffsetY([-VERTICAL_FAIL_PX, VERTICAL_FAIL_PX])
        .onStart(() => {
          'worklet';
          const index = uiActiveIndex.value;
          if (index > maxIndex.value) {
            panIndex.value = -1;
            return;
          }
          panIndex.value = index;
          // From here on the counters follow this card, not one still flying.
          swipeOwner.value = index;
        })
        .onUpdate((event) => {
          'worklet';
          const index = panIndex.value;
          if (index < 0) return;
          const slot = slots[slotOf(index)];
          if (slot.isAnimating.value) return;
          slot.translateX.value = event.translationX;
          if (activeSwipeX) activeSwipeX.value = event.translationX;
        })
        .onEnd((event) => {
          'worklet';
          const index = panIndex.value;
          panIndex.value = -1;
          if (index < 0) return;
          const slot = slots[slotOf(index)];
          if (slot.isAnimating.value) return;

          const x = slot.translateX.value;
          const absX = Math.abs(x);
          const velocityX = event.velocityX || 0;
          const velocityY = event.velocityY || 0;
          const direction = x >= 0 ? 1 : -1;
          const farEnough = absX >= swipeThreshold;
          const fastEnough =
            Math.abs(velocityX) >= velocityThreshold &&
            Math.abs(velocityX) > Math.abs(velocityY);

          if (farEnough || fastEnough) {
            startFlyOut(index, direction, false);
            return;
          }

          slot.isAnimating.value = 1;
          slot.translateX.value = withSpring(
            0,
            SPRING_BACK,
            (finished) => {
              'worklet';
              slot.isAnimating.value = 0;
              if (activeSwipeX && swipeOwner.value === index) activeSwipeX.value = 0;
              if (finished) runOnJS(handleSwipeCancelled)(index);
            }
          );
          if (activeSwipeX) {
            activeSwipeX.value = withSpring(0, SPRING_BACK);
          }
        });
    }, [activeSwipeX, disabled, handleSwipeCancelled, maxIndex, panIndex, slots, startFlyOut, swipeOwner, swipeThreshold, uiActiveIndex, velocityThreshold]);

    const tapGesture = useMemo(() => {
      return Gesture.Tap()
        .enabled(!disabled)
        .maxDistance(TAP_MAX_DISTANCE_PX)
        .maxDuration(TAP_MAX_DURATION_MS)
        .onEnd((_event, success) => {
          'worklet';
          if (success) flipTopCard();
        });
    }, [disabled, flipTopCard]);

    const composedGesture = useMemo(
      () => Gesture.Race(tapGesture, panGesture),
      [panGesture, tapGesture]
    );

    const startImperativeSwipe = useCallback((direction, meta = null) => {
      // One at a time: not while a card is still flying off.
      if (disabled || flightsRef.current > 0) return;
      const index = activeIndexRef.current;
      if (!cardsRef.current?.[index]) return;

      if (meta) pendingMetaRef.current.set(index, meta);
      else pendingMetaRef.current.delete(index);
      runOnUI(() => {
        'worklet';
        if (uiActiveIndex.value !== index || index > maxIndex.value) return;
        if (slots[slotOf(index)].isAnimating.value) return;
        startFlyOut(index, direction, true);
      })();
    }, [disabled, maxIndex, slots, startFlyOut, uiActiveIndex]);

    useImperativeHandle(ref, () => ({
      swipeLeft: (meta = null) => startImperativeSwipe(-1, meta),
      swipeRight: (meta = null) => startImperativeSwipe(1, meta),
      flip: () => {
        if (flightsRef.current > 0) return;
        runOnUI(flipTopCard)();
      },
      reset: () => {
        flightsRef.current = 0;
        activeIndexRef.current = currentIndexRef.current;
        uiActiveIndex.value = currentIndexRef.current;
        slots.forEach((slot) => {
          cancelAnimation(slot.translateX);
          cancelAnimation(slot.flipProgress);
          slot.translateX.value = 0;
          slot.flipProgress.value = 0;
          slot.isAnimating.value = 0;
        });
        if (activeSwipeX) activeSwipeX.value = 0;
      },
    }), [activeSwipeX, flipTopCard, slots, startImperativeSwipe, uiActiveIndex]);

    const safeRender = useCallback((card, params) => {
      if (!card) return null;
      return renderCard?.(card, params);
    }, [renderCard]);

    return (
      <View style={[styles.deck, { width: cardWidth, height: cardHeight }, style]}>
        {/* The deck's touch surface, under the cards: the cards let touches
            through (only their action buttons take them), so everything else
            lands here and goes to the card on top. */}
        <GestureDetector gesture={composedGesture}>
          <View collapsable={false} style={styles.touchSurface} />
        </GestureDetector>

        {visibleCards.map((card, offset) => {
          const cardIndex = currentIndex + offset;
          const isActive = offset === 0;

          return (
            <SwipeCardLayer
              key={String(card?.queue_id ?? card?.card_id ?? `card-${cardIndex}`)}
              card={card}
              cardIndex={cardIndex}
              isActive={isActive}
              canInteract={isActive || (offset === 1 && !holdNext)}
              slot={slots[slotOf(cardIndex)]}
              uiActiveIndex={uiActiveIndex}
              cardWidth={cardWidth}
              cardHeight={cardHeight}
              renderCard={safeRender}
              renderCardActions={renderCardActions}
              maxRotation={maxRotation}
              skipEntrance={isFirstRenderRef.current && isActive}
            />
          );
        })}
      </View>
    );
  });
  
  SwipeCardDeck.displayName = 'SwipeCardDeck';

  // Swipe card: fixed 2:3 portrait ratio, as big as fits: at most 88% of the
  // window width (capped for tablets) and the height of the stage minus a
  // little breathing room. On short screens it shrinks as a whole.
  const CARD_ASPECT_RATIO = 1.5;
  const CARD_MAX_WIDTH_RATIO = 0.88;
  const CARD_MAX_WIDTH = 440;
  const CARD_AREA_VERTICAL_GAP = 16;
  const MIN_SWIPE_THRESHOLD = 90;
  const SWIPE_THRESHOLD_RATIO = 0.28;

  // The area the deck lives in. It measures itself and sizes the card, so the
  // screen around it never re-renders for that. On the New Architecture the
  // first measurement is read synchronously in a layout effect, before the
  // first paint: the card appears together with the screen, already at its
  // final size (no empty first frame, no jump). onLayout keeps it in sync if
  // the area later changes (window resize, split view).
  export const SwipeCardStage = memo(forwardRef(function SwipeCardStage({
    style,
    showDeck = true,
    cardWidthValue,
    loading = false,
    placeholderColors = null,
    ...deckProps
  }, ref) {
    const { width: windowWidth } = useWindowDimensions();
    // The placeholder deck is there while the cards load and stays a moment
    // after, for its exit (it gathers and fades over the real first card).
    const [placeholderMounted, setPlaceholderMounted] = useState(loading);
    useEffect(() => {
      if (loading) setPlaceholderMounted(true);
    }, [loading]);
    const handlePlaceholderExited = useCallback(() => setPlaceholderMounted(false), []);
    // The placeholder gathers only once the real deck has been drawn under it
    // (two frames after it is shown): building the first cards (texts,
    // gradients, layers) in the same frames as the gather made it stutter.
    const [deckPainted, setDeckPainted] = useState(false);
    const stageRef = useRef(null);
    const [area, setArea] = useState(null);

    const applyArea = useCallback((w, h) => {
      if (!(w > 0) || !(h > 0)) return;
      setArea((prev) => (prev && Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w, h }));
    }, []);

    useLayoutEffect(() => {
      const rect = stageRef.current?.getBoundingClientRect?.();
      if (rect) applyArea(rect.width, rect.height);
    }, [applyArea]);

    const handleLayout = useCallback((e) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      applyArea(w, h);
    }, [applyArea]);

    const size = useMemo(() => {
      if (!area) return null;
      const maxWidth = Math.min(windowWidth * CARD_MAX_WIDTH_RATIO, CARD_MAX_WIDTH);
      const width = Math.max(0, Math.min(maxWidth, (area.h - CARD_AREA_VERTICAL_GAP) / CARD_ASPECT_RATIO));
      return { width, height: width * CARD_ASPECT_RATIO };
    }, [area, windowWidth]);

    useEffect(() => {
      if (cardWidthValue && size) cardWidthValue.value = size.width;
    }, [cardWidthValue, size]);

    const deckVisible = Boolean(size && showDeck);
    useEffect(() => {
      if (!deckVisible || loading) {
        setDeckPainted(false);
        return undefined;
      }
      let second = null;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setDeckPainted(true));
      });
      return () => {
        cancelAnimationFrame(first);
        if (second != null) cancelAnimationFrame(second);
      };
    }, [deckVisible, loading]);
    // No deck to wait for (e.g. nothing to study): exit as soon as loading ends.
    const placeholderLoading = loading || (deckVisible && !deckPainted);

    return (
      <View ref={stageRef} collapsable={false} onLayout={handleLayout} style={style}>
        {size && showDeck ? (
          <SwipeCardDeck
            ref={ref}
            {...deckProps}
            cardWidth={size.width}
            cardHeight={size.height}
            swipeThreshold={Math.max(MIN_SWIPE_THRESHOLD, size.width * SWIPE_THRESHOLD_RATIO)}
          />
        ) : null}
        {size && placeholderMounted ? (
          <View pointerEvents="none" style={styles.placeholderHost}>
            <SwipeDeckPlaceholder
              width={size.width}
              height={size.height}
              colors={placeholderColors}
              loading={placeholderLoading}
              onExited={handlePlaceholderExited}
            />
          </View>
        ) : null}
      </View>
    );
  }));
  
  // While the session's cards load: the front card in the deck's colours at
  // the real card's spot, with two cards peeking out behind it to the left and
  // right that sway very slightly. When the cards arrive the two side cards
  // slide in under the front one, as if the deck is squared up, and the whole
  // placeholder fades over the real first card (same spot, same gradient), so
  // all the user sees is the card's text appearing.
  const PLACEHOLDER_RADIUS = 26;
  const PLACEHOLDER_SIDE_OPACITY = 0.4;
  const PLACEHOLDER_SWAY = { duration: 1600, easing: Easing.inOut(Easing.quad) };
  const PLACEHOLDER_GATHER = { duration: 300, easing: Easing.out(Easing.cubic) };
  const PLACEHOLDER_FADE = { duration: 220, easing: Easing.out(Easing.quad) };
  const PLACEHOLDER_FALLBACK_COLORS = ['#F2A65A', '#E8873A'];

  const SwipeDeckPlaceholder = memo(function SwipeDeckPlaceholder({ width, height, colors, loading, onExited }) {
    const sway = useSharedValue(0);
    const gather = useSharedValue(0);
    const fade = useSharedValue(1);

    useEffect(() => {
      sway.value = withRepeat(withTiming(1, PLACEHOLDER_SWAY), -1, true);
      return () => {
        cancelAnimation(sway);
        cancelAnimation(gather);
        cancelAnimation(fade);
      };
    }, [fade, gather, sway]);

    useEffect(() => {
      if (loading) return;
      gather.value = withTiming(1, PLACEHOLDER_GATHER);
      fade.value = withDelay(
        PLACEHOLDER_GATHER.duration - 60,
        withTiming(0, PLACEHOLDER_FADE, (finished) => {
          if (finished) runOnJS(onExited)();
        })
      );
    }, [fade, gather, loading, onExited]);

    const rootStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
    // open: 1 while fanned out, 0 once gathered under the front card
    const leftStyle = useAnimatedStyle(() => {
      const open = 1 - gather.value;
      return {
        transform: [
          { translateX: -(width * 0.06 + sway.value * 3) * open },
          { rotateZ: `${-(5 + sway.value * 1.5) * open}deg` },
          { scale: 1 - 0.06 * open },
        ],
      };
    });
    const rightStyle = useAnimatedStyle(() => {
      const open = 1 - gather.value;
      return {
        transform: [
          { translateX: (width * 0.06 + sway.value * 3) * open },
          { rotateZ: `${(5 + sway.value * 1.5) * open}deg` },
          { scale: 1 - 0.06 * open },
        ],
      };
    });

    const gradient = colors?.length ? colors : PLACEHOLDER_FALLBACK_COLORS;
    const cardStyle = [styles.placeholderCard, { width, height }];
    const fill = (
      <LinearGradient
        colors={gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    );

    return (
      <Reanimated.View style={[{ width, height }, rootStyle]}>
        <Reanimated.View style={[cardStyle, { opacity: PLACEHOLDER_SIDE_OPACITY }, leftStyle]}>{fill}</Reanimated.View>
        <Reanimated.View style={[cardStyle, { opacity: PLACEHOLDER_SIDE_OPACITY }, rightStyle]}>{fill}</Reanimated.View>
        <View style={cardStyle}>{fill}</View>
      </Reanimated.View>
    );
  });

  const styles = StyleSheet.create({
    placeholderHost: {
      ...StyleSheet.absoluteFill,
      alignItems: 'center',
      justifyContent: 'center',
      // above every card layer (their zIndex counts down from 100000)
      zIndex: 200000,
      elevation: 30,
    },
    placeholderCard: {
      position: 'absolute',
      left: 0,
      top: 0,
      borderRadius: PLACEHOLDER_RADIUS,
      overflow: 'hidden',
    },
    deck: {
      position: 'relative',
      alignSelf: 'center',
      overflow: 'visible',
    },
    layer: {
      position: 'absolute',
      left: 0,
      top: 0,
      overflow: 'visible',
    },
    cardSurface: {
      width: '100%',
      height: '100%',
    },
    touchSurface: {
      ...StyleSheet.absoluteFill,
      zIndex: 0,
    },});
  
  