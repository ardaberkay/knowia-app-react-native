import { createContext, useState, useContext, useEffect, useCallback, useRef } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { supabase } from '../lib/supabase';
import { useTheme } from '../theme/theme';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Alert, AppState } from 'react-native';
import * as Linking from 'expo-linking';
import { updateLastActiveAt } from '../services/ProfileService';
import i18n from '../lib/i18n';
import { clearAllCaches } from '../services/CacheService';
import { releasePushToken } from '../services/NotificationService';

const OAUTH_REDIRECT = 'knowia://auth/callback';
const RESET_REDIRECT = 'knowia://auth/reset';

// knowia://auth/(callback|reset)?code=…  →  { kind, code } | null
function parseAuthLink(url) {
  const m = /^knowia:\/\/auth\/(callback|reset)\/?\?([^#]*)/.exec(url || '');
  if (!m) return null;
  const code = new URLSearchParams(m[2]).get('code');
  return code ? { kind: m[1], code } : null;
}

// Context oluştur
const AuthContext = createContext({});

// Provider component
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const { colors } = useTheme();
  const currentUserIdRef = useRef(null);
  const oauthInProgressRef = useRef(false);

  const touchLastActive = useCallback(async (userId) => {
    if (!userId) return;
    try {
      await updateLastActiveAt(userId);
    } catch (err) {
      console.error('last_active_at update failed:', err?.message || err);
    }
  }, []);

  useEffect(() => {
    // 1. MEVCUT OTURUMU KONTROL ET
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      const currentUserId = session?.user?.id || null;
      currentUserIdRef.current = currentUserId;
      if (currentUserId) {
        touchLastActive(currentUserId);
      }
      setLoading(false);
    }).catch(err => {
      console.error('Session check hatası:', err);
      setLoading(false);
    });

    // 2. OTURUM DEĞİŞİKLİKLERİNİ DİNLE
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const currentUserId = session?.user?.id || null;
      // Signed out, or a different account signed in: drop every cached list
      // so nothing of the previous user is shown (B6).
      const previousUserId = currentUserIdRef.current;
      if (_event === 'SIGNED_OUT' || (previousUserId && currentUserId && previousUserId !== currentUserId)) {
        clearAllCaches();
      }
      setSession(session);
      currentUserIdRef.current = currentUserId;
      if ((_event === 'SIGNED_IN' || _event === 'TOKEN_REFRESHED') && currentUserId) {
        touchLastActive(currentUserId);
      }
    });

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && currentUserIdRef.current) {
        touchLastActive(currentUserIdRef.current);
      }
    });

    // 3. Auth links (PKCE). Only knowia://auth/callback?code=… (sign-up
    // confirmation, OAuth) and knowia://auth/reset?code=… (password reset) are
    // accepted. Links carrying access/refresh tokens are ignored: a code can only
    // be exchanged with the verifier this device stored, so a forged link can't
    // log anyone in.
    // A cold start delivers the same link twice (getInitialURL and the 'url'
    // event). A code works only once, so the second exchange would fail and
    // throw the user out of the reset screen: each code is handled once.
    const handledCodes = new Set();
    const handleDeepLink = async ({ url }) => {
      const link = parseAuthLink(url);
      if (!link) return;
      if (link.kind === 'callback' && oauthInProgressRef.current) return; // signInWithGoogle exchanges it
      if (handledCodes.has(link.code)) return;
      handledCodes.add(link.code);
      const isRecovery = link.kind === 'reset';
      if (isRecovery) setIsRecoveryMode(true);
      const { error } = await supabase.auth.exchangeCodeForSession(link.code);
      if (error) {
        if (__DEV__) console.warn('Auth link exchange failed:', error.message);
        if (isRecovery) {
          setIsRecoveryMode(false);
          Alert.alert(
            i18n.t('resetPassword.error', 'Hata'),
            i18n.t('resetPassword.tokenNotFound', 'Şifre sıfırlama linki geçersiz veya süresi dolmuş. Lütfen yeni bir link talep edin.'),
          );
        }
      }
    };

    // Uygulama açık veya arkaplandayken gelen linkleri dinle
    const linkingSubscription = Linking.addEventListener('url', handleDeepLink);

    // Uygulama kapalıyken linkle açıldıysa dinle
    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink({ url });
    });

    // TEMİZLİK KISMI
    return () => {
      subscription.unsubscribe();
      linkingSubscription.remove();
      appStateSubscription.remove();
    };
  }, [touchLastActive]);

  // Login fonksiyonu (last_active_at: the SIGNED_IN event above writes it)
  const login = async (email, password) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      return { error: null };
    } catch (error) {
      return { error };
    }
  };

  // Register fonksiyonu
  const register = async (email, password) => {
    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: OAUTH_REDIRECT
        }
      });
      if (error) throw error;
      return { error: null };
    } catch (error) {
      return { error };
    }
  };


  // Logout fonksiyonu
  const logout = async () => {
    try {
      // First, while still signed in: this phone stops getting this
      // account's study reminders.
      await releasePushToken();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      return { error: null };
    } catch (error) {
      return { error };
    }
  };

  // Google ile giriş fonksiyonu. A failure comes back as { error }; the
  // sign-in screen shows the message (one alert, not two).
  const signInWithGoogle = async () => {
    oauthInProgressRef.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: OAUTH_REDIRECT,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
            ios_client_id: '158481249201-f230dgm3cd55ru0qmcujglh9lgeadie8.apps.googleusercontent.com'
          },
        },
      });

      if (error) throw error;

      if (data?.url) {
        const result = await WebBrowser.openAuthSessionAsync(data.url, OAUTH_REDIRECT, {
          toolbarColor: colors.buttonColor,
        });

        if (result.type === 'success' && result.url) {
          const link = parseAuthLink(result.url);
          if (!link) {
            Alert.alert(i18n.t('login.connectionError', 'Bağlantı Hatası'), i18n.t('login.googleNoData', 'Google bilgileri göndermedi.'));
          } else {
            const { error: sessionError } = await supabase.auth.exchangeCodeForSession(link.code);
            if (sessionError) {
              console.error('OAuth session exchange failed:', sessionError.message);
              Alert.alert(i18n.t('login.loginFailed', 'Giriş Başarısız'), i18n.t('login.error_generic'));
            }
          }
        }
      }
      return { error: null };
    } catch (error) {
      return { error };
    } finally {
      oauthInProgressRef.current = false;
    }
  };

  // Apple: the system sheet (Face ID / Touch ID), then its identity token to
  // Supabase. Closing the sheet comes back as ERR_REQUEST_CANCELED.
  const signInWithApple = async () => {
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
      });
      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { error };
    }
  };
  // Şifre sıfırlama email'i gönderme fonksiyonu
  const resetPasswordForEmail = async (email) => {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: RESET_REDIRECT,
      });
      if (error) throw error;
      return { error: null };
    } catch (error) {
      return { error };
    }
  };

  const value = {
    session,
    loading,
    login,
    register,
    logout,
    signInWithGoogle,
    signInWithApple,
    resetPasswordForEmail,
    isRecoveryMode,
    setIsRecoveryMode,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

// Custom hook
export function useAuth() {
  return useContext(AuthContext);
} 