// 🔥 1. ADIM: Native Splash'i kilitliyoruz.
import * as SplashScreen from 'expo-splash-screen';
SplashScreen.preventAutoHideAsync().catch(() => {});

import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, DefaultTheme, DarkTheme, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ProfileProvider } from './contexts/ProfileContext';
import { ThemeProvider, useTheme } from './theme/theme';
import { SnackbarProvider, useSnackbarHelpers } from './components/ui/Snackbar';
import AppNavigator, { whenTabsShown } from './navigation/AppNavigator';
import { useEffect, useCallback, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Alert, AppState, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import i18n from './lib/i18n';
import { supabase } from './lib/supabase';
import { removeLegacyCache } from './services/CacheService';
import * as Notifications from 'expo-notifications';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { queryClient, persistOptions } from './lib/queryClient';
import { getDeckById } from './services/DeckService';
import { startWidgetUpdates, refreshWidgets } from './services/WidgetService';
import { parseShareLink, setPendingShareLink, consumePendingShareLink } from './lib/shareLinks';
import * as Sentry from '@sentry/react-native';
import { captureConsoleIntegration } from '@sentry/core';

// Crash and error reports. Errors logged with console.error in catch blocks
// are sent too. Nothing that identifies the user: no user id, no IP
// (sendDefaultPii off), and request breadcrumbs lose their query string
// because Supabase filters carry user ids. Without a DSN in .env it stays off.
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  environment: __DEV__ ? 'development' : 'production',
  sendDefaultPii: false,
  integrations: [captureConsoleIntegration({ levels: ['error'] })],
  beforeBreadcrumb(breadcrumb) {
    const url = breadcrumb.data?.url;
    if ((breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') && typeof url === 'string') {
      const queryStart = url.indexOf('?');
      if (queryStart !== -1) breadcrumb.data.url = url.slice(0, queryStart);
    }
    return breadcrumb;
  },
});

// Splash ayarlarını sabitliyoruz (fade efekti ile yumuşak geçiş)
SplashScreen.setOptions({
  fade: true,
  duration: 250,
});

// Since SDK 58 a push received while the app is open is shown by default.
// The only push we send is the "come back and study" nudge, which is pointless
// while the user is already in the app, so keep foreground pushes silent.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

// The OS font-size cap lives in components/ui/AppText (Text.defaultProps is
// ignored for function components under React 19).

export const navigationRef = createNavigationContainerRef();

// Tapped study reminder (K19): a "cards due" / "deck half done" reminder
// opens that deck, the others (streak, goal, come back) open Home.
async function openStudyReminder(data) {
  if (!navigationRef.isReady()) return;
  if (data?.deckId) {
    try {
      const deck = await getDeckById(data.deckId);
      if (deck) {
        navigationRef.navigate('DeckDetail', { deck });
        return;
      }
    } catch {
      // deck deleted or no longer visible: fall back to Home
    }
  }
  navigationRef.navigate('MainTabs', { screen: 'Home' });
}

// Forced update. The lowest version allowed to run is one row in Supabase
// (app_settings, readable without signing in). An older app gets an alert it
// can't dismiss: its only button opens the store, and it comes back whenever
// the app returns to the foreground. Offline, or no row yet → no check.
const STORE_URL = Platform.OS === 'ios'
  ? 'https://apps.apple.com/app/id6761316889'
  : 'market://details?id=com.arda.knowia';
const PLAY_WEB_URL = 'https://play.google.com/store/apps/details?id=com.arda.knowia';
const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

// The card widget's tap only opens the app, where the user left it
// (services/WidgetService.js): no screen to navigate to.
const isWidgetOpenLink = (url) => typeof url === 'string' && /^knowia:\/\/open\/?$/i.test(url.trim());
// The widget's "pick decks" / "all learned" tap (knowia://widget-settings):
// opened by MainAppRunner over the tabs, not by the `linking` config.
const isWidgetSettingsLink = (url) => typeof url === 'string' && /^knowia:\/\/widget-settings\/?$/i.test(url.trim());

function isOlderVersion(current, minimum) {
  const a = String(current).split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(minimum).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

async function fetchUpdateRequired() {
  const current = Constants.expoConfig?.version;
  if (!current) return false;
  const column = Platform.OS === 'ios' ? 'ios_min_version' : 'android_min_version';
  const { data, error } = await supabase.from('app_settings').select(column).maybeSingle();
  if (error || !data?.[column]) return false;
  return isOlderVersion(current, data[column]);
}

let updateAlertOpen = false;
function showUpdateAlert() {
  if (updateAlertOpen) return;
  updateAlertOpen = true;
  Alert.alert(
    i18n.t('forceUpdate.title'),
    i18n.t('forceUpdate.message'),
    [{
      text: i18n.t('forceUpdate.button'),
      onPress: () => {
        updateAlertOpen = false;
        Linking.openURL(STORE_URL).catch(() => {
          if (Platform.OS === 'android') Linking.openURL(PLAY_WEB_URL).catch(() => {});
        });
        // Ask again: it is waiting when the user comes back from the store,
        // and it stays up if the store didn't open at all.
        setTimeout(showUpdateAlert, 600);
      },
    }],
    { cancelable: false },
  );
}

function useForcedUpdateCheck(enabled) {
  useEffect(() => {
    if (!enabled) return undefined;
    let required = false;
    let lastCheckAt = 0;
    const check = async () => {
      if (required) {
        showUpdateAlert();
        return;
      }
      if (Date.now() - lastCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
      lastCheckAt = Date.now();
      try {
        required = await fetchUpdateRequired();
      } catch {
        return;
      }
      if (required) showUpdateAlert();
    };
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => subscription.remove();
  }, [enabled]);
}

function MainAppRunner({ colors, isDarkMode, linking, navigationTheme }) {
  const { loading: isAuthLoading, session, isRecoveryMode } = useAuth();
  const { showError } = useSnackbarHelpers();
  const [navReady, setNavReady] = useState(false);
  useForcedUpdateCheck(navReady);

  // Shared deck/card links (`https://www.knowia.online/deck/:id[?card=:cardId]`,
  // `knowia://deck/:id`) are handled here instead of React Navigation's
  // `linking` config so:
  //   1. MainTabs stays underneath DeckDetail on cold start (back works).
  //   2. Signed-out / onboarding users keep their target until login finishes.
  //   3. Cold-start duplicate events (getInitialURL + 'url') only fire once.
  const canOpenShareLinkRef = useRef(false);
  canOpenShareLinkRef.current = Boolean(navReady && session && !isRecoveryMode);
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;
  const lastShareUrlRef = useRef({ url: null, at: 0, fromInitial: false });

  const openShareTarget = useCallback((target) => {
    if (!target) return;
    if (target.invalid) {
      if (canOpenShareLinkRef.current) {
        showErrorRef.current(i18n.t('share.deckUnavailable', 'Bu deste artık mevcut değil veya erişilemiyor.'));
      }
      return;
    }
    if (canOpenShareLinkRef.current && navigationRef.isReady()) {
      navigationRef.navigate('DeckDetail', {
        id: target.deckId,
        card: target.cardId || null,
        linkKey: Date.now(),
      });
      return;
    }
    setPendingShareLink(target);
  }, []);

  // Widget page from the widget: once the tab bar is on screen (on a cold
  // start Home shows first and the page slides in over it), so back works and
  // the tab bar is laid out right.
  const openWidgetPage = useCallback(() => {
    whenTabsShown().then((shownAt) => {
      setTimeout(() => {
        if (canOpenShareLinkRef.current && navigationRef.isReady()) {
          navigationRef.navigate('WidgetSettings');
        }
      }, Math.max(0, shownAt + 400 - Date.now()));
    });
  }, []);

  useEffect(() => {
    const handleIncomingUrl = (url, fromInitial = false) => {
      const target = parseShareLink(url);
      const widgetPage = !target && isWidgetSettingsLink(url);
      if (!target && !widgetPage) return;
      const now = Date.now();
      const last = lastShareUrlRef.current;
      // Cold start may deliver the same URL once via getInitialURL and once via 'url' (in either order).
      if (last.url === url && last.fromInitial !== fromInitial && now - last.at < 3000) {
        lastShareUrlRef.current = { url: null, at: 0, fromInitial: false };
        return;
      }
      lastShareUrlRef.current = { url, at: now, fromInitial };
      if (widgetPage) openWidgetPage();
      else openShareTarget(target);
    };

    let cancelled = false;
    const sub = Linking.addEventListener('url', ({ url }) => handleIncomingUrl(url, false));
    Linking.getInitialURL()
      .then((url) => {
        if (!cancelled && url) handleIncomingUrl(url, true);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [openShareTarget, openWidgetPage]);

  // Once the authenticated stack is mounted and ready, hand off any deck/card
  // link that arrived before login/onboarding finished or during cold boot.
  useEffect(() => {
    if (!navReady || !session || isRecoveryMode) return undefined;
    let cancelled = false;
    let rafId = null;
    consumePendingShareLink().then((target) => {
      if (cancelled || !target) return;
      rafId = requestAnimationFrame(() => {
        if (!cancelled && navigationRef.isReady()) {
          navigationRef.navigate('DeckDetail', {
            id: target.deckId,
            card: target.cardId || null,
            linkKey: Date.now(),
          });
        }
      });
    });
    return () => {
      cancelled = true;
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, [navReady, session, isRecoveryMode]);

  // The reminder that opened (or was tapped in) the app, once the navigator
  // is ready and the user is signed in. Cleared after use, so a reload
  // doesn't open it again.
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledResponseRef = useRef(null);
  useEffect(() => {
    if (!navReady || !session || isRecoveryMode || !lastResponse) return;
    const request = lastResponse.notification?.request;
    if (!request || handledResponseRef.current === request.identifier) return;
    handledResponseRef.current = request.identifier;
    const data = request.content?.data;
    if (data?.kind === 'study_reminder') openStudyReminder(data);
    Notifications.clearLastNotificationResponseAsync?.().catch(() => {});
  }, [navReady, session, isRecoveryMode, lastResponse]);

  // Widgets: rebuilt when the user leaves the app, and when the signed-in
  // user changes (a signed-out widget asks to pick decks).
  const widgetUserId = session?.user?.id ?? null;
  const widgetUserRef = useRef(undefined);
  useEffect(() => {
    if (isAuthLoading) return;
    if (widgetUserRef.current === undefined) {
      widgetUserRef.current = widgetUserId;
      startWidgetUpdates();
      return;
    }
    if (widgetUserRef.current !== widgetUserId) {
      widgetUserRef.current = widgetUserId;
      refreshWidgets({ force: true });
    }
  }, [isAuthLoading, widgetUserId]);
  // All fonts (Inter, Phosphor regular / fill / bold) are embedded at build
  // time (expo-font plugin, app.config.js): nothing to load at runtime.
  const isReady = !isAuthLoading;

  // 🔥 2. ADIM: Asıl sihir burada. 
  // Uygulama navigasyonu hazır olduğunda tetiklenir.
  const onNavReady = useCallback(() => {
    setNavReady(true);
    if (isReady) {

      setTimeout(async () => {
        await SplashScreen.hideAsync();
      }, 150); 
    }
  }, [isReady]);

  if (!isReady) return null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavigationContainer
        ref={navigationRef}
        theme={navigationTheme}
        linking={linking}
        onReady={onNavReady} 
      >
        <AppNavigator />
        <StatusBar style={isDarkMode ? "light" : "dark"} />
      </NavigationContainer>
    </View>
  );
}

function AppContent() {
  const { colors, isDarkMode } = useTheme();

  // Inter and Phosphor are embedded at build time (expo-font plugin in
  // app.config.js, files in assets/), so there is nothing to load at runtime.

  useEffect(() => {
    WebBrowser.maybeCompleteAuthSession();
    removeLegacyCache();
  }, []);

  // Auth deep links (PKCE code exchange, password reset) are handled in
  // contexts/AuthContext.js; links carrying raw tokens are no longer accepted.

  // Theme renklerini zorla değiştirmedik, kendi temanın renklerini paslıyoruz.
  const navigationTheme = {
    ...(isDarkMode ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDarkMode ? DarkTheme.colors : DefaultTheme.colors),
      ...colors,
    },
  };

  const linking = useMemo(() => ({
    prefixes: ['knowia://', 'https://www.knowia.online', 'https://knowia.online', Linking.createURL('/')],
    async getInitialURL() {
      const url = await Linking.getInitialURL();
      // Deck/card share links are handled by MainAppRunner (supports pending
      // auth handoff and keeps MainTabs underneath on cold launch).
      if (url && parseShareLink(url)) return null;
      if (isWidgetOpenLink(url) || isWidgetSettingsLink(url)) return null;
      return url;
    },
    subscribe(listener) {
      const sub = Linking.addEventListener('url', ({ url }) => {
        if (url && parseShareLink(url)) return;
        if (isWidgetOpenLink(url) || isWidgetSettingsLink(url)) return;
        listener(url);
      });
      return () => sub.remove();
    },
    config: {
      // A link that opens the app on a cold start puts its screen on top of
      // MainTabs, so back works.
      initialRouteName: 'MainTabs',
      screens: {
        MainTabs: {
          screens: {
            Home: 'home',
            Create: 'create',
            Library: 'library',
            Profile: 'profile',
          },
        },
        SwipeDeck: 'swipe/:deckId',
        Login: 'login',
        Register: 'register',
      },
    },
  }), []);

  return (
    <View style={styles.appContainer}>
      <AuthProvider>
        <ProfileProvider>
          <SnackbarProvider>
            <MainAppRunner
              colors={colors}
              isDarkMode={isDarkMode}
              linking={linking}
              navigationTheme={navigationTheme}
            />
          </SnackbarProvider>
        </ProfileProvider>
      </AuthProvider>
    </View>
  );
}

function App() {
  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
        <SafeAreaProvider initialWindowMetrics={initialWindowMetrics}>
          <ThemeProvider>
            <AppContent />
          </ThemeProvider>
        </SafeAreaProvider>
      </PersistQueryClientProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(App);

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
  },
  appContainer: {
    flex: 1,
  },
});