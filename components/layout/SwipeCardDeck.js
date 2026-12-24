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
  // A tap that slipped sideways far enough to count as a drag: if it was this
  // short and the card barely moved, it still flips the card.
  const TAP_SLIP_PX = 8;
  const TAP_SLIP_MS = 220;
  // Card flip timeline. A tap flips the card entirely on the UI thread; React
  // is only told afterwards (onCardFlip).
  const FLIP_TIMING = { duration: 280, easing: Easing.out(Easing.cubic) };

  // Next card's entrance (its text scaling in), same timeline wherever it starts.
  const ENTRANCE_SPRING = { damping: 12, stiffness: 400, mass: 0.45, overshootClamping: false };
  const ENTRANCE_FADE = { duration: 30 };
  const SPRING_BACK = { damping: 24, stiffness: 310, mass: 0.7 };
  // Counters' icon/colour going back to the number after a card is let go.
  const COUNTER_SETTLE = { duration: 160, easing: Easing.out(Easing.quad) };

  // The deck keeps this many cards drawn at all times, in layers that are
  // never taken down: when a card has been swiped away its layer gets the
  // next card that is not drawn yet. Nothing is built or removed while the
  // user swipes, and the cards under the top one are always ready.
  const POOL_SIZE = 5;
  // Of those, the top card and this many under it are painted; the rest lie
  // fully covered and are not drawn. The card under the top one shows as
  // soon as the top one moves, so it is painted; the next one only shows
  // once the top one has been let go, and it is painted from that very frame
  // (on the UI thread, see layerStyle).
  const PAINTED_UNDER_TOP = 1;
  // Cards up to this many under the top one are built with the screen; a
  // card further down gets its new card built a moment later.
  const BUILT_UNDER_TOP = 2;
  // React hears about a swiped card in a quiet moment (no card flying, no
  // flip playing), because drawing the screen again in the middle of an
  // animation makes it stutter. It is told anyway when the drawn cards run
  // out (the top card is the last one drawn), or after this long.
  const LANDING_MAX_WAIT_MS = 1200;
  // A card given to a layer at the back (unseen) is built a moment
  // later, on its own, so its cost does not add to the screen catching up.
  // It waits for a quiet moment (no card flying, no flip), at most this long.
  const DEEP_BUILD_DELAY_MS = 80;
  const DEEP_BUILD_MAX_WAIT_MS = 900;

  const slotOf = (index) => {
    'worklet';
    return ((index % POOL_SIZE) + POOL_SIZE) % POOL_SIZE;
  };
  // The card a layer shows: the one in [firstIndex, firstIndex + POOL_SIZE)
  // whose slot it is.
  const indexForSlot = (slot, firstIndex) => firstIndex + slotOf(slot - firstIndex);

  // The animated values of one layer. The deck owns them, so its single
  // gesture can move whichever card is on top, entirely on the UI thread.
  const useCardSlot = (slot, firstIndex) => {
    const isFirst = slotOf(firstIndex) === slot;
    const translateX = useSharedValue(0);
    const flipProgress = useSharedValue(0);
    // 1 while the card is flying off
    const isAnimating = useSharedValue(0);
    const entranceProgress = useSharedValue(isFirst ? 1 : 0);
    const entranceOpacity = useSharedValue(isFirst ? 1 : 0);
    // index of the card the layer shows
    const shownIndex = useSharedValue(indexForSlot(slot, firstIndex));
    // What of the card's text does not fit (1: front, 2: back), set by the
    // card itself; its "see more" button follows it.
    const overflow = useSharedValue(0);
    return useMemo(
      () => ({ translateX, flipProgress, isAnimating, entranceProgress, entranceOpacity, shownIndex, overflow }),
      [entranceOpacity, entranceProgress, flipProgress, isAnimating, overflow, shownIndex, translateX]
    );
  };

  // One layer of the deck: draws its card and the card's action buttons, and
  // follows its slot's values. It takes no touches itself (the deck's gesture
  // does); only the action buttons do.
  const SwipeCardLayer = memo(function SwipeCardLayer({
    card,
    cardIndex,
    isActive,
    // Far enough under React's top card not to be painted.
    deep = false,
    // Far enough under it to have a new card built a moment later.
    buildLater = false,
    slot,
    uiActiveIndex,
    cardWidth,
    cardHeight,
    renderCard,
    renderCardActions = null,
    maxRotation,
    skipEntrance = false,
    // Runs a callback in a quiet moment (returns a cancel function), and
    // where the layer leaves its "build now" function for the deck.
    whenQuiet,
    buildNowRefs,
    slotNumber,
  }) {
    const { translateX, flipProgress, isAnimating, entranceProgress, entranceOpacity, shownIndex, overflow } = slot;
    // The card shown when the screen opens is already in place on its first
    // frame (a spring there reads as the screen glitching); every card after
    // it gets the entrance animation. Only read on mount.
    const instantEntranceRef = useRef(skipEntrance);
    const mountedRef = useRef(false);
    const cardId = card?.card_id;
    const cardKey = card ? String(card.queue_id ?? card.card_id ?? '') : '';

    // The card this layer has built. A deep layer builds a new card later
    // (see DEEP_BUILD_DELAY_MS), the others at once. A card once built stays
    // built, also if the layer becomes deep again (undo moves the window).
    const [builtKey, setBuiltKey] = useState(buildLater ? null : cardKey);
    const builtKeyRef = useRef(builtKey);
    const built = !buildLater || builtKey === cardKey || builtKeyRef.current === cardKey;
    if (built) builtKeyRef.current = cardKey;
    useEffect(() => {
      if (built || !card) return undefined;
      return whenQuiet(() => setBuiltKey(cardKey));
    }, [built, card, cardKey, whenQuiet]);
    // The deck can ask for it right away: the card is about to be seen.
    useEffect(() => {
      if (!buildNowRefs) return undefined;
      const buildNow = () => setBuiltKey(cardKey);
      buildNowRefs.current[slotNumber] = { cardIndex, built, buildNow };
      return undefined;
    }, [buildNowRefs, built, cardIndex, cardKey, slotNumber]);

    // The layer was given another card: it starts clean, under the deck.
    useLayoutEffect(() => {
      if (!mountedRef.current) {
        mountedRef.current = true;
        return;
      }
      runOnUI(() => {
        'worklet';
        shownIndex.value = cardIndex;
        // the new card measures its own text
        overflow.value = 0;
        // Already the card on top (undo): the deck puts it in place.
        if (uiActiveIndex.value >= cardIndex) return;
        cancelAnimation(translateX);
        cancelAnimation(flipProgress);
        cancelAnimation(entranceProgress);
        cancelAnimation(entranceOpacity);
        translateX.value = 0;
        isAnimating.value = 0;
        flipProgress.value = 0;
        entranceProgress.value = 0;
        entranceOpacity.value = 0;
      })();
    }, [cardIndex, cardKey, entranceOpacity, entranceProgress, flipProgress, isAnimating, overflow, shownIndex, translateX, uiActiveIndex]);

    // React's view of the top card. The card has usually come in already (it
    // takes over on the UI thread the moment the one above is let go); this
    // covers the cases that start from React: the first card and undo.
    useEffect(() => {
      if (!isActive || cardId == null) {
        instantEntranceRef.current = false;
        return;
      }
      if (instantEntranceRef.current) {
        instantEntranceRef.current = false;
        entranceProgress.value = 1;
        entranceOpacity.value = 1;
        return;
      }
      entranceProgress.value = withSpring(1, ENTRANCE_SPRING);
      entranceOpacity.value = withTiming(1, ENTRANCE_FADE);
    }, [cardId, cardIndex, cardKey, entranceOpacity, entranceProgress, isActive]);

    const layerStyle = useAnimatedStyle(() => {
      const rotation = (translateX.value / Math.max(1, cardWidth)) * maxRotation;
      return {
        // A deep card is not painted. It is again once the screen has caught
        // up and it has moved up (a quiet moment), or at once if the deck
        // has run ahead and it is the card right under the top one.
        opacity: deep && shownIndex.value - uiActiveIndex.value > 1 ? 0 : 1,
        transform: [
          { translateX: translateX.value },
          // No vertical movement: every card stays on the same centre line.
          { rotateZ: `${rotation}deg` },
        ],
      };
    });

    // Memoised: a change that only touches the action buttons (favourite,
    // read aloud, 'see more') re-renders the buttons, not the card's content.
    const content = useMemo(() => (card && built ? renderCard?.(card, {
      isActive,
      isPreview: !isActive,
      index: cardIndex,
      swipeX: translateX,
      flipProgress,
      entranceProgress,
      entranceOpacity,
      overflow,
      cardWidth,
      cardHeight,
    }) : null), [renderCard, card, built, isActive, cardIndex, translateX, flipProgress, entranceProgress, entranceOpacity, overflow, cardWidth, cardHeight]);

    // The buttons sit in the card's layer, so they move with the card, and
    // above the deck's touch surface, so pressing one never flips the card.
    // Every layer has them: a card can become the top one on the UI thread,
    // before React knows.
    const actions = card && built
      ? renderCardActions?.(card, {
          isActive,
          index: cardIndex,
          swipeX: translateX,
          flipProgress,
          entranceProgress,
          entranceOpacity,
          shownIndex,
          uiActiveIndex,
          overflow,
          cardWidth,
          cardHeight,
        })
      : null;

    return (
      <Reanimated.View
        style={[
          styles.layer,
          // The stacking order follows the card's absolute index, so a card
          // keeps its place in the native order for as long as it is drawn;
          // only a layer that gets a new card moves (to the bottom).
          { width: cardWidth, height: cardHeight, zIndex: 100000 - cardIndex },
          layerStyle,
        ]}
        pointerEvents="box-none"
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
    prev.deep === next.deep &&
    prev.buildLater === next.buildLater &&
    prev.slot === next.slot &&
    prev.uiActiveIndex === next.uiActiveIndex &&
    prev.cardWidth === next.cardWidth &&
    prev.cardHeight === next.cardHeight &&
    prev.renderCard === next.renderCard &&
    prev.renderCardActions === next.renderCardActions &&
    prev.maxRotation === next.maxRotation &&
    prev.whenQuiet === next.whenQuiet
  ));

  const POOL_SLOTS = Array.from({ length: POOL_SIZE }, (_, slot) => slot);

  // How swiping works:
  // - One gesture for the whole deck. It moves the card on top through that
  //   card's slot, on the UI thread.
  // - When a card is let go, the card under it takes over at once (still on
  //   the UI thread): it shows its text and can be tapped or dragged while the
  //   first one is flying off.
  // - The flight ends as soon as the card is out of sight. React hears about
  //   the swipe after that, in a quiet moment (onSwiped), so the screen is
  //   not drawn again while something is moving.
  // - The layers are reused (POOL_SIZE): a swipe never builds or removes a
  //   card.
  const SwipeCardDeck = forwardRef(function SwipeCardDeck({
    cards,
    currentIndex = 0,
    disabled = false,
    // The last card that may become the top one. The cards after it (if any)
    // stay plain previews: they are not part of the session any more.
    lastSwipeableIndex = null,
    cardWidth,
    cardHeight,
    windowWidth = 0,
    renderCard,
    renderCardActions = null,
    onSwipeStart = () => {},
    onSwiped = () => {},
    onSwipeCancelled = () => {},
    onCardFlip = () => {},
    // Filled with a function that tells React about every landed card right
    // away (for the owner to call before it leaves or needs the real index).
    flushRef = null,
    activeSwipeX,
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
    const callbacksRef = useRef(null);
    callbacksRef.current = { onSwipeStart, onSwiped, onSwipeCancelled, onCardFlip };
    // True only during the deck's first render: its first active card skips
    // the entrance animation.
    const isFirstRenderRef = useRef(true);
    useEffect(() => { isFirstRenderRef.current = false; }, []);

    const firstIndex = useRef(currentIndex).current;
    const slot0 = useCardSlot(0, firstIndex);
    const slot1 = useCardSlot(1, firstIndex);
    const slot2 = useCardSlot(2, firstIndex);
    const slot3 = useCardSlot(3, firstIndex);
    const slot4 = useCardSlot(4, firstIndex);
    const slots = useMemo(() => [slot0, slot1, slot2, slot3, slot4], [slot0, slot1, slot2, slot3, slot4]);

    // The last card that can take over: drawn, in the list, in the session.
    const cardCount = cards?.length ?? 0;
    const maxIndexValue = Math.min(
      currentIndex + POOL_SIZE - 1,
      cardCount - 1,
      lastSwipeableIndex == null ? Number.MAX_SAFE_INTEGER : lastSwipeableIndex
    );
    const maxIndexRef = useRef(maxIndexValue);
    maxIndexRef.current = maxIndexValue;

    // The card that takes touches. Moves on as soon as a card is let go,
    // ahead of React's currentIndex, and never past maxIndex.
    const uiActiveIndex = useSharedValue(currentIndex);
    const maxIndex = useSharedValue(maxIndexValue);
    // The card being dragged, fixed for the length of one drag, and where the
    // card was (minus the finger's offset) when the drag took hold.
    const panIndex = useSharedValue(-1);
    const panBaseX = useSharedValue(0);
    const panBeganAt = useSharedValue(0);
    // Index of the card whose swipe the counters follow (activeSwipeX). A card
    // that springs back resets them only if no newer card took over.
    const swipeOwner = useSharedValue(-1);
    // JS mirror of uiActiveIndex, and how many cards are flying off right now.
    const activeIndexRef = useRef(currentIndex);
    const flightsRef = useRef(0);
    // What a programmatic swipe carries along (e.g. the skip minutes).
    const pendingMetaRef = useRef(new Map());
    const flightMetaRef = useRef(new Map());
    // Cards that have flown off and React has not been told about yet, and
    // the index React is told about next (always in order).
    const landedRef = useRef([]);
    const nextCommitIndexRef = useRef(currentIndex);
    const flipEndsAtRef = useRef(0);
    const quietTimerRef = useRef(null);
    const maxWaitTimerRef = useRef(null);
    const lastCurrentIndexRef = useRef(currentIndex);
    // Per layer: { cardIndex, built, buildNow } (see SwipeCardLayer).
    const buildNowRefs = useRef([]);

    // Calls fn once nothing is moving (no card flying, no flip playing), or
    // after DEEP_BUILD_MAX_WAIT_MS anyway. Returns a cancel function.
    const whenQuiet = useCallback((fn) => {
      const startedAt = Date.now();
      let timer = null;
      const attempt = () => {
        const waited = Date.now() - startedAt;
        const flipLeft = flipEndsAtRef.current - Date.now();
        const busyFor = Math.max(flipLeft, flightsRef.current > 0 ? 50 : 0);
        if (busyFor > 0 && waited < DEEP_BUILD_MAX_WAIT_MS) {
          timer = setTimeout(attempt, Math.min(busyFor, DEEP_BUILD_MAX_WAIT_MS - waited));
          return;
        }
        timer = null;
        fn();
      };
      timer = setTimeout(attempt, DEEP_BUILD_DELAY_MS);
      return () => {
        if (timer) clearTimeout(timer);
      };
    }, []);

    // Tells React about the landed cards, oldest first.
    const flushLandings = useCallback(() => {
      if (quietTimerRef.current) {
        clearTimeout(quietTimerRef.current);
        quietTimerRef.current = null;
      }
      if (maxWaitTimerRef.current) {
        clearTimeout(maxWaitTimerRef.current);
        maxWaitTimerRef.current = null;
      }
      const landed = landedRef.current;
      if (landed.length === 0) return;
      landed.sort((a, b) => a.index - b.index);
      const waiting = [];
      landed.forEach((entry) => {
        if (entry.index < nextCommitIndexRef.current) return;
        if (entry.index > nextCommitIndexRef.current) {
          // an earlier card is still in the air: after it
          waiting.push(entry);
          return;
        }
        nextCommitIndexRef.current = entry.index + 1;
        callbacksRef.current.onSwiped?.(entry.index, entry.direction, entry.meta);
      });
      landedRef.current = waiting;
      if (waiting.length > 0) {
        maxWaitTimerRef.current = setTimeout(flushLandings, LANDING_MAX_WAIT_MS);
      }
    }, []);
    if (flushRef) flushRef.current = flushLandings;

    // Tells React now if nothing is moving, otherwise when it stops.
    const settleLandings = useCallback(() => {
      if (quietTimerRef.current) {
        clearTimeout(quietTimerRef.current);
        quietTimerRef.current = null;
      }
      const landed = landedRef.current.length;
      if (landed === 0) return;
      // Nothing left to touch (the session's last card has gone): now.
      if (activeIndexRef.current > maxIndexRef.current) {
        flushLandings();
        return;
      }
      // A card still flying: its landing comes back here.
      if (flightsRef.current > 0) return;
      const flipLeft = flipEndsAtRef.current - Date.now();
      if (flipLeft > 0) {
        quietTimerRef.current = setTimeout(settleLandings, flipLeft);
        return;
      }
      flushLandings();
    }, [flushLandings]);

    useEffect(() => () => {
      if (quietTimerRef.current) clearTimeout(quietTimerRef.current);
      if (maxWaitTimerRef.current) clearTimeout(maxWaitTimerRef.current);
    }, []);

    useLayoutEffect(() => {
      maxIndex.value = maxIndexValue;
      const previous = lastCurrentIndexRef.current;
      lastCurrentIndexRef.current = currentIndex;

      if (currentIndex < previous) {
        // React went back (undo, a new start): it is the truth, and every
        // layer starts clean. The new top card's content then comes in.
        landedRef.current = [];
        flightsRef.current = 0;
        activeIndexRef.current = currentIndex;
        nextCommitIndexRef.current = currentIndex;
        runOnUI(() => {
          'worklet';
          for (let k = 0; k < POOL_SIZE; k += 1) {
            const slot = slots[k];
            cancelAnimation(slot.translateX);
            cancelAnimation(slot.flipProgress);
            cancelAnimation(slot.entranceProgress);
            cancelAnimation(slot.entranceOpacity);
            slot.translateX.value = 0;
            slot.isAnimating.value = 0;
            slot.flipProgress.value = 0;
            slot.entranceProgress.value = 0;
            slot.entranceOpacity.value = 0;
          }
          uiActiveIndex.value = currentIndex;
          if (activeSwipeX) activeSwipeX.value = 0;
        })();
        return;
      }

      // Going forward the UI thread is at React's index or ahead of it.
      if (activeIndexRef.current < currentIndex) {
        activeIndexRef.current = currentIndex;
        uiActiveIndex.value = currentIndex;
      }
      if (nextCommitIndexRef.current < currentIndex) nextCommitIndexRef.current = currentIndex;
    }, [activeSwipeX, currentIndex, maxIndex, maxIndexValue, slots, uiActiveIndex]);

    // A card was let go and is flying off. Refs only: nothing renders here.
    const handleFlightStart = useCallback((index, direction, programmatic) => {
      activeIndexRef.current = index + 1;
      flightsRef.current += 1;
      const meta = programmatic ? pendingMetaRef.current.get(index) ?? null : null;
      pendingMetaRef.current.delete(index);
      flightMetaRef.current.set(index, meta);
      callbacksRef.current.onSwipeStart?.(index, direction, meta);
      // The card under the new top one shows as soon as that one moves: it
      // must be built now if it is still waiting for a quiet moment.
      const under = buildNowRefs.current[slotOf(index + 2)];
      if (under && under.cardIndex === index + 2 && !under.built) under.buildNow();
      // The new top card is the last one drawn: React has to catch up now.
      if (landedRef.current.length > 0 && landedRef.current.length + flightsRef.current >= POOL_SIZE - 1) {
        flushLandings();
      }
    }, [flushLandings]);

    // The card is out of sight.
    const handleFlightEnd = useCallback((index, direction, finished) => {
      flightsRef.current = Math.max(0, flightsRef.current - 1);
      const meta = flightMetaRef.current.get(index) ?? null;
      flightMetaRef.current.delete(index);
      if (!finished) {
        // Cut short: nothing was swiped, go back to what React shows.
        if (flightsRef.current === 0 && landedRef.current.length === 0) {
          activeIndexRef.current = currentIndexRef.current;
          uiActiveIndex.value = currentIndexRef.current;
        }
        callbacksRef.current.onSwipeCancelled?.(index, true);
        settleLandings();
        return;
      }
      landedRef.current.push({ index, direction, meta });
      if (!maxWaitTimerRef.current) {
        maxWaitTimerRef.current = setTimeout(flushLandings, LANDING_MAX_WAIT_MS);
      }
      settleLandings();
    }, [flushLandings, settleLandings, uiActiveIndex]);

    // A drag that was not far or fast enough sprang back.
    const handleSwipeCancelled = useCallback((index) => {
      callbacksRef.current.onSwipeCancelled?.(index, false);
    }, []);

    // JS is notified once per flip; no React state is involved in the flip.
    const handleCardFlip = useCallback((index, flipped) => {
      flipEndsAtRef.current = Date.now() + FLIP_TIMING.duration + 40;
      if (index !== activeIndexRef.current) return;
      callbacksRef.current.onCardFlip?.(index, flipped);
    }, []);

    // How far a card has to move to be out of sight (turned as it is by
    // then), and the distance its flight is timed for.
    const outOfSight = Math.max(windowWidth, cardWidth) / 2 + cardWidth * 0.68 + 12;
    const flightDistance = Math.max(cardWidth + 220, outOfSight);

    // Sends the card off the screen and lets the one under it take over.
    const startFlyOut = useCallback((index, direction, programmatic) => {
      'worklet';
      const slot = slots[slotOf(index)];
      cancelAnimation(slot.translateX);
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

      // The card moves exactly as on a flight of flightDistance lasting
      // swipeAnimationDuration (ease in-out), but the flight ends when the
      // card is out of sight: the rest of it could not be seen anyway, and
      // the deck is free that much sooner.
      const from = slot.translateX.value * direction;
      const target = Math.max(outOfSight, from + 1);
      const fraction = from >= outOfSight
        ? 0.02
        : Math.min(1, Math.max(0.02, (outOfSight - from) / (flightDistance - from)));
      const timeFraction = fraction >= 0.5
        ? 1 - Math.sqrt((1 - fraction) / 2)
        : Math.sqrt(fraction / 2);
      const flightEasing = (t) => {
        'worklet';
        const u = t * timeFraction;
        const moved = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
        return Math.min(1, moved / fraction);
      };
      slot.translateX.value = withTiming(
        target * direction,
        { duration: Math.max(60, swipeAnimationDuration * timeFraction), easing: flightEasing },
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
    }, [activeSwipeX, flightDistance, handleFlightEnd, handleFlightStart, maxIndex, outOfSight, slots, swipeAnimationDuration, swipeOwner, uiActiveIndex]);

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
        .onBegin(() => {
          'worklet';
          panBeganAt.value = Date.now();
        })
        .onStart((event) => {
          'worklet';
          const index = uiActiveIndex.value;
          if (index > maxIndex.value) {
            panIndex.value = -1;
            return;
          }
          const slot = slots[slotOf(index)];
          if (slot.isAnimating.value) {
            panIndex.value = -1;
            return;
          }
          panIndex.value = index;
          // From here on the counters follow this card, not one still flying.
          swipeOwner.value = index;
          // The card goes on from where it is: no jump by the distance the
          // finger moved before the drag took hold, and a card caught while
          // springing back is simply held again.
          cancelAnimation(slot.translateX);
          panBaseX.value = slot.translateX.value - event.translationX;
        })
        .onUpdate((event) => {
          'worklet';
          const index = panIndex.value;
          if (index < 0) return;
          const slot = slots[slotOf(index)];
          if (slot.isAnimating.value) return;
          const x = panBaseX.value + event.translationX;
          slot.translateX.value = x;
          if (activeSwipeX) activeSwipeX.value = x;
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
          const farEnough = absX >= swipeThreshold;
          const fastEnough =
            Math.abs(velocityX) >= velocityThreshold &&
            Math.abs(velocityX) > Math.abs(velocityY);

          if (farEnough || fastEnough) {
            // a flick goes the way it was flicked
            const direction = farEnough ? (x >= 0 ? 1 : -1) : (velocityX >= 0 ? 1 : -1);
            startFlyOut(index, direction, false);
            return;
          }

          slot.translateX.value = withSpring(
            0,
            SPRING_BACK,
            (finished) => {
              'worklet';
              // not finished: the card was caught again or sent off
              if (!finished) return;
              if (activeSwipeX && swipeOwner.value === index) activeSwipeX.value = 0;
              runOnJS(handleSwipeCancelled)(index);
            }
          );
          if (activeSwipeX) {
            activeSwipeX.value = withSpring(0, SPRING_BACK);
          }
          // A tap whose finger slipped: it still flips the card.
          if (absX < TAP_SLIP_PX && Date.now() - panBeganAt.value < TAP_SLIP_MS) {
            flipTopCard();
          }
        });
    }, [activeSwipeX, disabled, flipTopCard, handleSwipeCancelled, maxIndex, panBaseX, panBeganAt, panIndex, slots, startFlyOut, swipeOwner, swipeThreshold, uiActiveIndex, velocityThreshold]);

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
      flushLandings,
      // ms until the flip that is playing ends (0: none)
      flipTimeLeft: () => Math.max(0, flipEndsAtRef.current - Date.now()),
      reset: () => {
        landedRef.current = [];
        flightsRef.current = 0;
        activeIndexRef.current = currentIndexRef.current;
        nextCommitIndexRef.current = currentIndexRef.current;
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
    }), [activeSwipeX, flipTopCard, flushLandings, slots, startImperativeSwipe, uiActiveIndex]);

    return (
      <View style={[styles.deck, { width: cardWidth, height: cardHeight }, style]}>
        {/* The deck's touch surface, under the cards: the cards let touches
            through (only their action buttons take them), so everything else
            lands here and goes to the card on top. */}
        <GestureDetector gesture={composedGesture}>
          <View collapsable={false} style={styles.touchSurface} />
        </GestureDetector>

        {POOL_SLOTS.map((slotNumber) => {
          const cardIndex = indexForSlot(slotNumber, currentIndex);
          const isActive = cardIndex === currentIndex;

          return (
            <SwipeCardLayer
              key={slotNumber}
              card={cards?.[cardIndex] ?? null}
              cardIndex={cardIndex}
              isActive={isActive}
              deep={cardIndex - currentIndex > PAINTED_UNDER_TOP}
              buildLater={cardIndex - currentIndex > BUILT_UNDER_TOP}
              slot={slots[slotNumber]}
              uiActiveIndex={uiActiveIndex}
              cardWidth={cardWidth}
              cardHeight={cardHeight}
              renderCard={renderCard}
              renderCardActions={renderCardActions}
              maxRotation={maxRotation}
              skipEntrance={isFirstRenderRef.current && isActive}
              whenQuiet={whenQuiet}
              buildNowRefs={buildNowRefs}
              slotNumber={slotNumber}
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
            windowWidth={windowWidth}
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
      // Same compositor elevation for every card, so the cards cannot
      // visually float relative to each other.
      elevation: 10,
    },
    cardSurface: {
      width: '100%',
      height: '100%',
    },
    touchSurface: {
      ...StyleSheet.absoluteFill,
      zIndex: 0,
    },});
  
  