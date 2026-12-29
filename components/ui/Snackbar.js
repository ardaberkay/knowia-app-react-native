import { useState, useCallback, createContext, useContext, useRef, useMemo } from 'react';
import { StyleSheet, Animated, View } from 'react-native';
import { Text } from './AppText';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/theme';
import PhosphorIcon from './PhosphorIcon';
import { ICONS } from '../../theme/icons';
import { triggerHaptic } from '../../lib/hapticManager';
import { fontSizes, fonts, lineHeights } from '../../theme/typography';

const SnackbarContext = createContext(null);

const HIDDEN_Y = -300;

/**
 * Snackbar Provider: top toast as wide as its text (up to the page margins),
 * in the colour of its type with a white icon; swipe up to dismiss.
 * Drawn as the last child of the provider (absolute, top layer of the RN root);
 * no third-party portal needed.
 */
export const SnackbarProvider = ({ children }) => {
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [type, setType] = useState('default'); // 'success', 'error', 'default'
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const translateY = useRef(new Animated.Value(HIDDEN_Y)).current;
  const timeoutRef = useRef(null);

  const hideSnackbar = useCallback(() => {
    // Timer'ı temizle
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    // Önce yukarı doğru (ekran dışına) yumuşakça kaydır
    Animated.timing(translateY, {
      toValue: HIDDEN_Y,
      duration: 250,
      useNativeDriver: true,
    }).start(() => {
      // Animasyon tamamen bittikten sonra DOM'dan kaldır (Titremeyi önler)
      setVisible(false);
    });
  }, [translateY]);

  const showSnackbar = useCallback((text, snackbarType = 'default') => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    
    if (snackbarType === 'success') {
      triggerHaptic('success');
    } else if (snackbarType === 'error') {
      triggerHaptic('error');
    } else {
      triggerHaptic('light');
    }
    
    setMessage(text);
    setType(snackbarType);
    
    // 1. Önce elementi DOM'a ekle (Şu an translateY -300'de, yani ekranın üstünde gizli)
    setVisible(true); 

    // 2. Hemen ardından ekranın içine doğru (0 noktasına) kaydırarak indir
    Animated.timing(translateY, {
      toValue: 0,
      duration: 250,
      useNativeDriver: true,
    }).start();

    // 3. 3 saniye sonra kapanma fonksiyonunu tetikle
    timeoutRef.current = setTimeout(() => {
      hideSnackbar();
    }, 3000);
  }, [translateY, hideSnackbar]);

  // Swipe up to dismiss; below the threshold it springs back.
  const panGesture = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .activeOffsetY([-5, 5])
    .failOffsetX([-20, 20])
    .onUpdate((e) => {
      if (e.translationY < 0) translateY.setValue(e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY < -50 || e.velocityY < -500) {
        hideSnackbar();
      } else {
        Animated.spring(translateY, {
          toValue: 0,
          useNativeDriver: true,
          tension: 50,
          friction: 7,
        }).start();
      }
    }), [translateY, hideSnackbar]);

  const look = {
    success: { color: colors.success, icon: ICONS.valid },
    error: { color: colors.error, icon: ICONS.failed },
  }[type] || { color: '#3A3A3A', icon: ICONS.info };

  return (
    <SnackbarContext.Provider value={showSnackbar}>
      {children}
      <View style={styles.wrapper} pointerEvents="box-none">
          {visible && (
            <GestureDetector gesture={panGesture}>
              <Animated.View
                style={[
                  styles.snackbarContainer,
                  {
                    transform: [{ translateY }],
                  },
                ]}
              >
                <View style={[styles.snackbarContent, { backgroundColor: look.color, marginTop: insets.top + 8 }]}>
                  <PhosphorIcon icon={look.icon} weight="fill" size={26} color="#FFFFFF" />
                  <Text style={styles.message}>{message}</Text>
                </View>
              </Animated.View>
            </GestureDetector>
          )}
        </View>
    </SnackbarContext.Provider>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-start',
    alignItems: 'center',
    pointerEvents: 'box-none',
    zIndex: 9999,
  },
  snackbarContainer: {
    width: '100%',
    alignItems: 'center',
  },
  snackbarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    marginHorizontal: 16,
    paddingVertical: 11,
    paddingLeft: 14,
    paddingRight: 20,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.38,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  message: {
    flexShrink: 1,
    fontSize: fontSizes.body,
    lineHeight: lineHeights.body,
    fontFamily: fonts.semibold,
    color: '#FFFFFF',
  },
});

/**
 * Hook to use snackbar
 */
export const useSnackbar = () => {
  const context = useContext(SnackbarContext);
  if (!context) {
    throw new Error('useSnackbar must be used within SnackbarProvider');
  }
  return context;
};

/**
 * Helper fonksiyonlar (hook kullanarak). Stable across renders (showSnackbar
 * itself is), so screens can list them as hook dependencies without
 * re-creating their callbacks on every render.
 */
export const useSnackbarHelpers = () => {
  const showSnackbar = useSnackbar();
  return useMemo(() => ({
    showSuccess: (message) => showSnackbar(message, 'success'),
    showError: (message) => showSnackbar(message, 'error'),
    showInfo: (message) => showSnackbar(message, 'default'),
    showSnackbar,
  }), [showSnackbar]);
};
