import React, {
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
  // Card flip timeline. The layer owns flipProgress, so a tap flips the card
  // entirely on the UI thread; React is only told afterwards (onCardFlip).
  const FLIP_TIMING = { duration: 280, easing: Easing.out(Easing.cubic) };
  
  const SwipeCardLayer = forwardRef(function SwipeCardLayerImpl({
    card,
    cardIndex,
    isActive,
    // Swiped and still flying off the screen: drawn, but out of the game.
    isLeaving = false,
    disabled,
    cardWidth,
    cardHeight,
    renderCard,
    renderCardActions = null,
    onSwiped,
    onExited,
    onSwipeCancelled,
    onCardFlip,
    swipeThreshold,
    activeSwipeX,
    swipeOwner,
    velocityThreshold,
    swipeAnimationDuration,
    maxRotation,
    skipEntrance = false,
  }, ref) {
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);
    const isAnimating = useSharedValue(0);
    const swipeMetaRef = useRef(null);
  
    // Shared by the card and its action row so the favorite controls use the
    // exact same entrance/exit and flip timeline as the card itself.
    const flipProgress = useSharedValue(0);
    // The card shown when the screen opens is already in place on its first
    // frame (a spring there reads as the screen glitching); every card after
    // it gets the entrance animation. Only read on mount.
    const instantEntranceRef = useRef(skipEntrance);
    const entranceProgress = useSharedValue(skipEntrance ? 1 : 0);
    const entranceOpacity = useSharedValue(skipEntrance ? 1 : 0);
  
    const reset = useCallback(() => {
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      translateX.value = 0;
      translateY.value = 0;
      isAnimating.value = 0;
      swipeMetaRef.current = null;
      cancelAnimation(flipProgress);
      cancelAnimation(entranceProgress);
      cancelAnimation(entranceOpacity);
      flipProgress.value = 0;
      entranceProgress.value = 0;
      entranceOpacity.value = 0;
      // The counters' swipe value is not touched here: a card that mounts
      // while another is still flying off must not cut that swipe short.
    }, [entranceOpacity, entranceProgress, flipProgress, isAnimating, translateX, translateY]);
  
    useEffect(() => {
      // The layer is keyed by card id at the parent level, so this runs only
      // when this physical React layer receives a truly different card.
      if (instantEntranceRef.current) return;
      reset();
    }, [card?.card_id, reset]);
  
    useEffect(() => {
      // A leaving card keeps what it shows; its content fades with the swipe.
      if (isLeaving) return;

      cancelAnimation(entranceProgress);
      cancelAnimation(entranceOpacity);
  
      if (!isActive || !card) {
        instantEntranceRef.current = false;
        entranceProgress.value = 0;
        entranceOpacity.value = 0;
        return;
      }

      if (instantEntranceRef.current) {
        instantEntranceRef.current = false;
        entranceProgress.value = 1;
        entranceOpacity.value = 1;
        return;
      }
  
      entranceProgress.value = withSpring(1, {
        damping: 12,
        stiffness: 400,
        mass: 0.45,
        overshootClamping: false,
      });
      entranceOpacity.value = withTiming(1, { duration: 30 });
    }, [card, entranceOpacity, entranceProgress, isActive, isLeaving]);

    // Undo while the card was still flying out: it is the active card again,
    // so it comes back to the centre, front face up.
    const wasLeavingRef = useRef(isLeaving);
    useEffect(() => {
      if (wasLeavingRef.current && !isLeaving && isActive) {
        cancelAnimation(translateX);
        cancelAnimation(flipProgress);
        translateX.value = 0;
        flipProgress.value = 0;
        isAnimating.value = 0;
      }
      wasLeavingRef.current = isLeaving;
    }, [flipProgress, isActive, isAnimating, isLeaving, translateX]);
  
    // The swipe counts from the moment the card is let go: the next card
    // becomes the active one right away and can be tapped or dragged while
    // this one is still flying off (it used to wait for the whole flight, and
    // touches in that time were lost).
    const commitSwipe = useCallback((direction) => {
      const meta = swipeMetaRef.current;
      swipeMetaRef.current = null;
      onSwiped?.(cardIndex, direction, meta);
    }, [cardIndex, onSwiped]);

    // The flight is over (or was cut short): the deck can drop this layer.
    const exitSwipe = useCallback(() => {
      onExited?.(cardIndex);
    }, [cardIndex, onExited]);
  
    const cancelSwipe = useCallback(() => {
      swipeMetaRef.current = null;
      onSwipeCancelled?.(cardIndex);
    }, [cardIndex, onSwipeCancelled]);
  
    const animateOut = useCallback((direction, meta = null) => {
      if (!isActive || disabled || !card) return;
      if (isAnimating.value) return;
  
      swipeMetaRef.current = meta;
      isAnimating.value = 1;
  
      const targetX = direction > 0
        ? cardWidth + 220
        : -(cardWidth + 220);
  
      const timingConfig = { duration: swipeAnimationDuration };
      translateX.value = withTiming(
        targetX,
        timingConfig,
        () => {
          'worklet';
          runOnJS(exitSwipe)();
        }
      );
      if (activeSwipeX) {
        if (swipeOwner) swipeOwner.value = cardIndex;
        activeSwipeX.value = withTiming(targetX, timingConfig);
      }
  
      translateY.value = 0;
      commitSwipe(direction > 0 ? 'right' : 'left');
    }, [activeSwipeX, card, cardIndex, cardWidth, commitSwipe, disabled, exitSwipe, isActive, isAnimating, swipeAnimationDuration, swipeOwner, translateX, translateY]);
  
    // JS is notified once per flip; no React state is involved in the flip.
    const notifyFlip = useCallback((flipped) => {
      onCardFlip?.(cardIndex, flipped);
    }, [cardIndex, onCardFlip]);

    // Programmatic flip (auto-play). Taps flip inside the gesture worklet.
    const flip = useCallback(() => {
      if (!isActive || !card || isAnimating.value) return;
      const flipped = flipProgress.value < 0.5;
      flipProgress.value = withTiming(flipped ? 1 : 0, FLIP_TIMING);
      notifyFlip(flipped);
    }, [card, flipProgress, isActive, isAnimating, notifyFlip]);

    useImperativeHandle(ref, () => ({
      swipeLeft: (meta = null) => animateOut(-1, meta),
      swipeRight: (meta = null) => animateOut(1, meta),
      flip,
      reset,
    }), [animateOut, flip, reset]);
  
    const panGesture = useMemo(() => {
      return Gesture.Pan()
        .enabled(Boolean(isActive && !disabled && card))
        .activeOffsetX([-HORIZONTAL_ACTIVATION_PX, HORIZONTAL_ACTIVATION_PX])
        .failOffsetY([-VERTICAL_FAIL_PX, VERTICAL_FAIL_PX])
        .onStart(() => {
          'worklet';
          // From here on the counters follow this card, not one still flying.
          if (swipeOwner) swipeOwner.value = cardIndex;
        })
        .onUpdate((event) => {
          'worklet';
          if (isAnimating.value) return;
          translateX.value = event.translationX;
          if (activeSwipeX) activeSwipeX.value = event.translationX;
          translateY.value = 0;
        })
        .onEnd((event) => {
          'worklet';
          if (isAnimating.value) return;
  
          const x = translateX.value;
          const absX = Math.abs(x);
          const velocityX = event.velocityX || 0;
          const velocityY = event.velocityY || 0;
          const direction = x >= 0 ? 1 : -1;
          const farEnough = absX >= swipeThreshold;
          const fastEnough =
            Math.abs(velocityX) >= velocityThreshold &&
            Math.abs(velocityX) > Math.abs(velocityY);
  
          if (farEnough || fastEnough) {
            isAnimating.value = 1;
            // Counted now; the flight below is only the picture of it.
            runOnJS(commitSwipe)(direction > 0 ? 'right' : 'left');
  
            const targetX = direction > 0
              ? cardWidth + 220
              : -(cardWidth + 220);
  
            const timingConfig = { duration: swipeAnimationDuration };
            translateX.value = withTiming(
              targetX,
              timingConfig,
              () => {
                'worklet';
                runOnJS(exitSwipe)();
              }
            );
            if (activeSwipeX) {
              activeSwipeX.value = withTiming(targetX, timingConfig);
            }
            translateY.value = 0;
            return;
          }
  
          isAnimating.value = 1;
          translateX.value = withSpring(
            0,
            {
              damping: 24,
              stiffness: 310,
              mass: 0.7,
            },
            (finished) => {
              'worklet';
              isAnimating.value = 0;
              if (activeSwipeX) activeSwipeX.value = 0;
              if (finished) runOnJS(cancelSwipe)();
            }
          );
          if (activeSwipeX) {
            activeSwipeX.value = withSpring(0, {
              damping: 24,
              stiffness: 310,
              mass: 0.7,
            });
          }
          translateY.value = 0;
        });
    }, [activeSwipeX, cancelSwipe, card, cardIndex, cardWidth, commitSwipe, disabled, exitSwipe, isActive, isAnimating, swipeAnimationDuration, swipeOwner, swipeThreshold, translateX, translateY, velocityThreshold]);
  
    const tapGesture = useMemo(() => {
      return Gesture.Tap()
        .enabled(Boolean(isActive && !disabled && card))
        .maxDistance(TAP_MAX_DISTANCE_PX)
        .maxDuration(TAP_MAX_DURATION_MS)
        .onEnd((_event, success) => {
          'worklet';
          if (!success || isAnimating.value) return;
          const flipped = flipProgress.value < 0.5;
          flipProgress.value = withTiming(flipped ? 1 : 0, FLIP_TIMING);
          runOnJS(notifyFlip)(flipped);
        });
    }, [card, disabled, flipProgress, isActive, isAnimating, notifyFlip]);
  
    const composedGesture = useMemo(
      () => Gesture.Race(tapGesture, panGesture),
      [panGesture, tapGesture]
    );
  
    // IMPORTANT: zIndex is derived from the card's absolute index, not its
    // The next card keeps the same native stacking order (e.g. 99 stays
    // 99) instead of changing 99 -> 100. This avoids an Android compositor
    // reorder/repaint at the exact frame where the old top card disappears.
    const layerZIndex = 100000 - cardIndex;
  
    const activeStyle = useAnimatedStyle(() => {
      const rotation = (translateX.value / Math.max(1, cardWidth)) * maxRotation;
      return {
        transform: [
          { translateX: translateX.value },
          // No base vertical movement: every card remains on the exact same
          // center line. Swipe is horizontal only; rotation stays unchanged.
          { rotateZ: `${rotation}deg` },
        ],
        zIndex: layerZIndex,
        // Same compositor elevation for every card. There is no depth-based
        // elevation, so the cards cannot visually float relative to each other.
        elevation: 10,
      };
    });
  
    const stackStyle = useMemo(() => ({
      // Every card uses the exact same x/y/size/scale. Only the stable absolute
      // card index determines stacking order. The zIndex does not change when
      // this card moves from preview to active.
      zIndex: layerZIndex,
      elevation: 10,
    }), [layerZIndex]);
  
    // Memoised: a change that only touches the action buttons (favourite,
    // read aloud, 'see more') re-renders the buttons, not the card's content.
    // A leaving card is still drawn as the card it was (not as a preview), so
    // letting go of it doesn't render its content again.
    const isShown = isActive || isLeaving;
    const content = useMemo(() => renderCard?.(card, {
      isActive: isShown,
      isLeaving,
      isPreview: !isShown,
      index: cardIndex,
      swipeX: translateX,
      flipProgress,
      entranceProgress,
      entranceOpacity,
      cardWidth,
      cardHeight,
    }), [renderCard, card, isShown, isLeaving, cardIndex, translateX, flipProgress, entranceProgress, entranceOpacity, cardWidth, cardHeight]);
  
    // Actions deliberately stay outside GestureDetector. They are still inside
    // the same transformed physical card layer, so they move with the card, but
    // a press on the favorite button cannot win the card's flip Tap gesture.
    const actions = isShown
      ? renderCardActions?.(card, {
          isActive: isShown,
          isLeaving,
          index: cardIndex,
          swipeX: translateX,
          flipProgress,
          entranceProgress,
          entranceOpacity,
          cardWidth,
          cardHeight,
        })
      : null;
  
    const layerStyle = isShown ? activeStyle : stackStyle;
  
    return (
      <Reanimated.View
        style={[
          styles.layer,
          { width: cardWidth, height: cardHeight },
          layerStyle,
        ]}
        pointerEvents={isActive ? 'auto' : 'none'}
      >
        <GestureDetector gesture={composedGesture}>
          <Reanimated.View
            style={styles.gestureSurface}
            pointerEvents={isActive ? 'auto' : 'none'}
          >
            {content}
          </Reanimated.View>
        </GestureDetector>
  
        {actions}
      </Reanimated.View>
    );
  });
  
  const MemoizedSwipeCardLayer = memo(SwipeCardLayer, (prev, next) => {
    return (
      prev.card === next.card &&
      prev.cardIndex === next.cardIndex &&
      prev.isActive === next.isActive &&
      prev.isLeaving === next.isLeaving &&
      prev.disabled === next.disabled &&
      prev.cardWidth === next.cardWidth &&
      prev.cardHeight === next.cardHeight &&
      prev.renderCard === next.renderCard &&
      prev.renderCardActions === next.renderCardActions &&
      prev.onSwiped === next.onSwiped &&
      prev.onExited === next.onExited &&
      prev.onSwipeCancelled === next.onSwipeCancelled &&
      prev.onCardFlip === next.onCardFlip &&
      prev.activeSwipeX === next.activeSwipeX &&
      prev.swipeOwner === next.swipeOwner &&
      prev.swipeThreshold === next.swipeThreshold &&
      prev.velocityThreshold === next.velocityThreshold &&
      prev.swipeAnimationDuration === next.swipeAnimationDuration &&
      prev.maxRotation === next.maxRotation
    );
  });
  
  const SwipeCardDeck = forwardRef(function SwipeCardDeck({
    cards,
    currentIndex = 0,
    disabled = false,
    // No card is active (the cards stay as plain previews). For the moment
    // between the session's last swipe and the screen that follows it.
    holdActive = false,
    cardWidth,
    cardHeight,
    renderCard,
    renderCardActions = null,
    onSwipeStart = () => {},
    onSwiped = () => {},
    onSwipeExited = () => {},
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
    const activeIndexRef = useRef(currentIndex);
    const cardsRef = useRef(cards);
    cardsRef.current = cards;
    // True only during the deck's first render: its first active card skips
    // the entrance animation.
    const isFirstRenderRef = useRef(true);
    useEffect(() => { isFirstRenderRef.current = false; }, []);
    const layerRefs = useRef(new Map());
    // Swiped cards that are still flying off. They stay mounted (same key,
    // same layer) until their flight ends; currentIndex has already moved on.
    const [leaving, setLeaving] = useState([]);
    // Index of the card whose swipe the counters follow (activeSwipeX). A card
    // that finishes its flight resets them only if no newer card took over.
    const swipeOwner = useSharedValue(-1);
  
    useLayoutEffect(() => {
      // Going back (undo): the counters start clean for the returning card.
      if (currentIndex < activeIndexRef.current && activeSwipeX) activeSwipeX.value = 0;
      activeIndexRef.current = currentIndex;
    }, [activeSwipeX, currentIndex]);
  
    const handleSwipeCancelled = useCallback((index) => {
      if (index !== activeIndexRef.current) return;
      onSwipeCancelled?.(index);
    }, [onSwipeCancelled]);
  
    // Called when the card is let go. The card keeps flying as a leaving
    // layer while React already moves on to the next card.
    const handleSwiped = useCallback((index, direction, meta) => {
      if (index !== activeIndexRef.current) return;
      const card = cardsRef.current?.[index];
      activeIndexRef.current = index + 1;
      if (card) {
        setLeaving((prev) => (
          prev.some((item) => item.cardIndex === index) ? prev : [...prev, { card, cardIndex: index }]
        ));
      }
      onSwipeStart?.(index, direction, meta);
      onSwiped?.(index, direction, meta);
    }, [onSwipeStart, onSwiped]);

    const handleExited = useCallback((index) => {
      setLeaving((prev) => (
        prev.some((item) => item.cardIndex === index) ? prev.filter((item) => item.cardIndex !== index) : prev
      ));
      onSwipeExited?.(index);
      // Let React show the new count first, then hand the counters back, so
      // the old number is never seen for a frame.
      if (activeSwipeX) {
        requestAnimationFrame(() => {
          runOnUI(() => {
            'worklet';
            if (swipeOwner.value === index) activeSwipeX.value = 0;
          })();
        });
      }
    }, [activeSwipeX, onSwipeExited, swipeOwner]);
  
    const handleCardFlip = useCallback((index, flipped) => {
      if (index !== activeIndexRef.current) return;
      onCardFlip?.(index, flipped);
    }, [onCardFlip]);
  
    const startImperativeSwipe = useCallback((direction, meta = null) => {
      if (disabled || holdActive) return;
      const index = activeIndexRef.current;
      if (!cardsRef.current?.[index]) return;
  
      const layerRef = layerRefs.current.get(index);
      if (direction < 0) layerRef?.current?.swipeLeft?.(meta);
      else layerRef?.current?.swipeRight?.(meta);
    }, [disabled, holdActive]);
  
    useImperativeHandle(ref, () => ({
      swipeLeft: (meta = null) => startImperativeSwipe(-1, meta),
      swipeRight: (meta = null) => startImperativeSwipe(1, meta),
      flip: () => {
        layerRefs.current.get(activeIndexRef.current)?.current?.flip?.();
      },
      reset: () => {
        activeIndexRef.current = currentIndex;
        layerRefs.current.forEach((layerRef) => layerRef.current?.reset?.());
        if (activeSwipeX) activeSwipeX.value = 0;
      },
    }), [activeSwipeX, currentIndex, startImperativeSwipe]);
  
    // After an undo a card that was leaving is in the window again.
    const leavingLayers = useMemo(
      () => leaving.filter((item) => item.cardIndex < currentIndex),
      [currentIndex, leaving]
    );
    // While a card flies off, the window is smaller by that card, so letting
    // go of a card mounts no new one: building a card's views on the UI
    // thread in the middle of the flight made it stall for a moment. The new
    // card at the back mounts when the flight ends. The active card and the
    // one after it are always there.
    const visibleCount = Math.max(1, Math.min(stackSize, 5));
    const windowCount = Math.min(visibleCount, Math.max(2, visibleCount - leavingLayers.length));
    const visibleCards = useMemo(() => {
      return cards?.slice(currentIndex, currentIndex + windowCount) || [];
    }, [cards, currentIndex, windowCount]);
  
    const getLayerRef = useCallback((index) => {
      if (!layerRefs.current.has(index)) {
        layerRefs.current.set(index, React.createRef());
      }
      return layerRefs.current.get(index);
    }, []);
  
    // Clean refs for cards that are no longer drawn.
    useEffect(() => {
      const validIndexes = new Set(visibleCards.map((_, offset) => currentIndex + offset));
      leavingLayers.forEach((item) => validIndexes.add(item.cardIndex));
      layerRefs.current.forEach((_value, index) => {
        if (!validIndexes.has(index)) layerRefs.current.delete(index);
      });
    }, [currentIndex, leavingLayers, visibleCards]);
  
    const safeRender = useCallback((card, params) => {
      if (!card) return null;
      return renderCard?.(card, params);
    }, [renderCard]);

    const layerKey = (card, cardIndex) => String(card?.queue_id ?? card?.card_id ?? `card-${cardIndex}`);
    const renderLayer = (card, cardIndex, { isActive, isLeaving }) => (
      <MemoizedSwipeCardLayer
        key={layerKey(card, cardIndex)}
        ref={getLayerRef(cardIndex)}
        card={card}
        cardIndex={cardIndex}
        isActive={isActive}
        isLeaving={isLeaving}
        disabled={disabled}
        cardWidth={cardWidth}
        cardHeight={cardHeight}
        renderCard={safeRender}
        renderCardActions={renderCardActions}
        onSwiped={handleSwiped}
        onExited={handleExited}
        onSwipeCancelled={handleSwipeCancelled}
        onCardFlip={handleCardFlip}
        activeSwipeX={activeSwipeX}
        swipeOwner={swipeOwner}
        swipeThreshold={swipeThreshold}
        velocityThreshold={velocityThreshold}
        swipeAnimationDuration={swipeAnimationDuration}
        maxRotation={maxRotation}
        skipEntrance={isFirstRenderRef.current && isActive}
      />
    );
  
    return (
      <View style={[styles.deck, { width: cardWidth, height: cardHeight }, style]}>
        {/* One list: a card that goes from the window to the leaving cards
            keeps its key, so it stays the same mounted layer (and keeps flying). */}
        {[
          ...leavingLayers.map((item) => renderLayer(item.card, item.cardIndex, { isActive: false, isLeaving: true })),
          ...visibleCards.map((card, offset) => renderLayer(card, currentIndex + offset, {
            isActive: offset === 0 && !holdActive,
            isLeaving: false,
          })),
        ]}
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
    gestureSurface: {
      width: '100%',
      height: '100%',
    },});
  
  