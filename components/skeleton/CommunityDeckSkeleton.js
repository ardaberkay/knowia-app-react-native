import { useEffect, useRef } from 'react';
import { View, StyleSheet, Animated, Easing, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../theme/theme';


export default function CommunityDeckSkeleton() {
  const { width: SCREEN_WIDTH } = useWindowDimensions();
    const { isDarkMode } = useTheme();
    const shimmerAnim = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const animation = Animated.loop(
            Animated.timing(shimmerAnim, {
                toValue: 1,
                duration: 1200, // Standart skeleton hızı (1.2 saniye)
                easing: Easing.linear,
                useNativeDriver: true,
            })
        );
        animation.start();
        return () => animation.stop();
    }, [shimmerAnim]);

    const translateX = shimmerAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-SCREEN_WIDTH, SCREEN_WIDTH],
    });

    const bgColor = isDarkMode ? '#1E1E1E' : '#EAEAEA';
    const lineColor = isDarkMode ? '#2A2A2A' : '#DCDCDC';

    const shimmerColors = isDarkMode
        ? ['transparent', 'rgba(255, 255, 255, 0.06)', 'transparent']
        : ['transparent', 'rgba(255, 255, 255, 0.4)', 'transparent'];

    // Taşıyıcı kutu: İçindeki shimmer efektini kesin olarak sınırlar
    const ShimmerBox = ({ style, borderRadius = 0 }) => (
        <View style={[style, { backgroundColor: lineColor, borderRadius, overflow: 'hidden' }]}>
            <Animated.View
                style={[
                    StyleSheet.absoluteFill,
                    {
                        transform: [{ translateX }],
                    },
                ]}
            >
                <LinearGradient
                    colors={shimmerColors}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{ flex: 1, width: SCREEN_WIDTH }}
                />
            </Animated.View>
        </View>
    );

    return (
        <View style={[styles.touchableWrapper, { backgroundColor: bgColor }]}>
            <View style={[styles.cardGradient, { backgroundColor: bgColor }]}>
                {/* Üst Satır: Yazar (sol) + Yalın Sayılar (sağ) */}
                <View style={styles.topRow}>
                    <View style={styles.userBlock}>
                        <ShimmerBox
                            style={styles.userAvatar}
                            borderRadius={99}
                        />
                        <ShimmerBox
                            style={styles.usernameSkeleton}
                            borderRadius={6}
                        />
                    </View>

                    <ShimmerBox
                        style={styles.countsSkeleton}
                        borderRadius={6}
                    />
                </View>

                {/* Alt Satır: Kategori İkonu + Ortalı Başlık + Sağ Alt Favori */}
                <View style={styles.bottomRow}>
                    <ShimmerBox
                        style={styles.iconBadgeContainer}
                        borderRadius={14}
                    />
                    <View style={styles.titleBlock}>
                        <ShimmerBox
                            style={styles.titleSkeleton}
                            borderRadius={6}
                        />
                        <ShimmerBox
                            style={styles.subtitleSkeleton}
                            borderRadius={5}
                        />
                    </View>
                </View>

                <ShimmerBox
                    style={styles.favoriteButtonSkeleton}
                    borderRadius={14}
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    touchableWrapper: {
        borderRadius: 20,
        marginHorizontal: 8,
        marginBottom: 10,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.12,
        shadowRadius: 6,
        elevation: 3,
    },

    cardGradient: {
        justifyContent: 'space-between',
        borderRadius: 20,
        paddingHorizontal: 12,
        paddingVertical: 10,
        height: 112,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.15)',
    },

    topRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: 26,
        gap: 10,
    },

    userBlock: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        paddingLeft: 2,
    },

    userAvatar: {
        width: 26,
        height: 26,
        marginRight: 5,
    },

    usernameSkeleton: {
        width: 84,
        height: 12,
    },

    countsSkeleton: {
        width: 72,
        height: 14,
    },

    bottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: 36,
    },

    iconBadgeContainer: {
        width: 52,
        height: 52,
    },

    titleBlock: {
        flex: 1,
        marginLeft: 12,
        justifyContent: 'center',
        gap: 6,
    },

    titleSkeleton: {
        width: '78%',
        height: 15,
    },

    subtitleSkeleton: {
        width: '50%',
        height: 12,
    },

    favoriteButtonSkeleton: {
        position: 'absolute',
        bottom: 10,
        right: 12,
        width: 28,
        height: 28,
    },
});