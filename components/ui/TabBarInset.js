import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { NavigationContext, useRoute } from "@react-navigation/native";
import {
  useHeaderHeight,
  getDefaultHeaderHeight,
} from "@react-navigation/elements";
import { SafeAreaView } from "react-native-screens/experimental";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spacing } from "../../theme/layout";

// The native tab bar (iOS UITabBar / Android BottomNavigationView) floats over
// the tab screens, but it doesn't report its height to JS. react-native-screens'
// native SafeAreaView does know it: inside a tab screen its bottom inset is the
// tab bar plus the home indicator / Android nav bar. withTabBarInset puts an
// empty one at the bottom of each tab screen, measures it and shares the value.
// null = not measured yet, undefined = not inside a tab screen.
const TabBarInsetContext = createContext(undefined);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  probe: { position: "absolute", left: 0, right: 0, bottom: 0, flex: 0 },
});

export function withTabBarInset(Screen) {
  function TabScreen(props) {
    const [inset, setInset] = useState(null);
    return (
      <TabBarInsetContext.Provider value={inset}>
        <View style={styles.fill}>
          <Screen {...props} />
          <SafeAreaView
            edges={{ bottom: true }}
            pointerEvents="none"
            style={styles.probe}
            onLayout={(e) => setInset(e.nativeEvent.layout.height)}
          />
        </View>
      </TabBarInsetContext.Provider>
    );
  }
  TabScreen.displayName = `withTabBarInset(${Screen.displayName || Screen.name || "Screen"})`;
  return TabScreen;
}

// Bottom padding for a scrollable list/page so its last item can scroll clear
// of what sits at the bottom: the native tab bar on tab screens, otherwise the
// home indicator / Android nav bar. `extra` adds room for anything else
// floating there, e.g. a FAB.
// automaticInsets: the list uses contentInsetAdjustmentBehavior="automatic"
// (under a see-through header, SCROLL_EDGE_HEADER), which on iOS already adds
// the bottom safe area; it is left out here so it isn't counted twice.
// iOS UITabBar height above the home indicator. Floor for the measured value:
// on device the probe came back without the tab bar (content ended up behind
// it), so tab screens never get less than this plus the system inset.
const IOS_TAB_BAR_HEIGHT = 49;
const ANDROID_TAB_BAR_HEIGHT = 80; // Material 3 bottom navigation
const TAB_EXTRA = 12;

export function useListBottomInset(
  extra = 0,
  { automaticInsets = false } = {},
) {
  const tabInset = useContext(TabBarInsetContext);
  const insets = useSafeAreaInsets();
  const inTabs = tabInset !== undefined;
  const tabFloor =
    insets.bottom +
    (Platform.OS === "ios" ? IOS_TAB_BAR_HEIGHT : ANDROID_TAB_BAR_HEIGHT);
  const bottom = inTabs
    ? Math.max(tabInset ?? insets.bottom, tabFloor)
    : insets.bottom;
  const systemAdded =
    !inTabs && automaticInsets && Platform.OS === "ios" ? insets.bottom : 0;
  return (
    Math.max(0, bottom - systemAdded) +
    spacing.xl +
    extra +
    (inTabs ? TAB_EXTRA : 0)
  );
}

// Header height that is right on the first frame. useHeaderHeight starts from
// a standard estimate and gets the real (measured) height a moment later; on
// iOS 26 the real bar is a little taller, so content laid out from it jumped
// down when it arrived. The first real measurement is remembered here (any
// screen using this hook records it, e.g. DeckDetail) and later screens start
// from it, so nothing moves. It is also kept on disk, so after a restart the
// first such screen starts right too.
const HEADER_HEIGHT_STORAGE_KEY = "header_height_v1";
let knownHeader = null; // { key, height }; key: the device setup it belongs to
AsyncStorage.getItem(HEADER_HEIGHT_STORAGE_KEY)
  .then((saved) => {
    if (saved && !knownHeader) knownHeader = JSON.parse(saved);
  })
  .catch(() => {});

export function useStableHeaderHeight() {
  const measured = useHeaderHeight();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const estimate = getDefaultHeaderHeight({ width, height }, false, insets.top);
  const isReal = Boolean(measured) && Math.abs(measured - estimate) > 0.5;
  const key = `${Platform.OS}${Platform.Version}_${width}x${height}_${insets.top}`;

  useEffect(() => {
    if (!isReal) return;
    if (knownHeader?.key === key && knownHeader.height === measured) return;
    knownHeader = { key, height: measured };
    AsyncStorage.setItem(
      HEADER_HEIGHT_STORAGE_KEY,
      JSON.stringify(knownHeader),
    ).catch(() => {});
  }, [isReal, key, measured]);

  if (isReal) return measured;
  if (knownHeader?.key === key) return knownHeader.height;
  return measured || estimate;
}

function resolveScrollable(target) {
  const node = typeof target === "function" ? target() : target?.current;
  if (!node) return null;
  if (
    "scrollToTop" in node ||
    "scrollTo" in node ||
    "scrollToOffset" in node ||
    "scrollResponderScrollTo" in node
  ) {
    return node;
  }
  if (typeof node.getScrollResponder === "function") {
    return node.getScrollResponder();
  }
  if (typeof node.getNode === "function") {
    return node.getNode();
  }
  return node;
}

// Scrolls a tab screen's active ScrollView/FlatList to the top when the user
// taps its already-focused tab bar item. Needed because @react-navigation/native's
// useScrollToTop ignores native bottom tab events (origin === 'native'), and
// react-native-screens' built-in scrollToTop heuristic misses ScrollViews that
// aren't the first child (e.g. behind a backdrop/glow or inside a PagerView).
export function useTabScrollToTop(target) {
  const navigation = useContext(NavigationContext);
  const route = useRoute();
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    if (!navigation) return undefined;
    const tabNavigations = [];
    let current = navigation;
    while (current) {
      if (current.getState?.()?.type === "tab") {
        tabNavigations.push(current);
      }
      current = current.getParent?.();
    }
    if (tabNavigations.length === 0) return undefined;

    const unsubscribers = tabNavigations.map((tab) =>
      tab.addListener("tabPress", (e) => {
        const isFocused = navigation.isFocused();
        const isFirst =
          tabNavigations.includes(navigation) ||
          navigation.getState?.()?.routes?.[0]?.key === route.key;
        if (!isFocused || !isFirst) return;

        requestAnimationFrame(() => {
          if (e.defaultPrevented) return;
          const scrollable = resolveScrollable(targetRef.current);
          if (!scrollable) return;
          if (typeof scrollable.scrollToTop === "function") {
            scrollable.scrollToTop();
          } else if (typeof scrollable.scrollTo === "function") {
            scrollable.scrollTo({ y: 0, animated: true });
          } else if (typeof scrollable.scrollToOffset === "function") {
            scrollable.scrollToOffset({ offset: 0, animated: true });
          } else if (typeof scrollable.scrollResponderScrollTo === "function") {
            scrollable.scrollResponderScrollTo({ y: 0, animated: true });
          }
        });
      }),
    );

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [navigation, route.key]);
}
