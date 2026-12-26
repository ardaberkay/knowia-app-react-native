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

    // Same shape as CommunityDeckCard: photo rising above the card, name next
    // to it, title + subtitle, bottom strip with counts and languages.
    return (
        <View style={styles.wrapper}>
            <View style={[styles.card, { backgroundColor: bgColor }]}>
                <View style={styles.body}>
                    <ShimmerBox style={styles.usernameSkeleton} borderRadius={6} />
                    <View style={styles.titleBlock}>
                        <ShimmerBox style={styles.titleSkeleton} borderRadius={6} />
                        <ShimmerBox style={styles.subtitleSkeleton} borderRadius={5} />
                    </View>
                </View>
                <ShimmerBox style={styles.favoriteButtonSkeleton} borderRadius={999} />
                <View style={[styles.strip, { borderTopColor: lineColor }]}>
                    <ShimmerBox style={styles.metricSkeletonShort} borderRadius={4} />
                    <View style={[styles.separatorDot, { backgroundColor: lineColor }]} />
                    <ShimmerBox style={styles.metricSkeletonLong} borderRadius={4} />
                    <View style={{ flex: 1 }} />
                    <ShimmerBox style={styles.languageSkeleton} borderRadius={7} />
                </View>
            </View>
            <View style={[styles.avatarRing, { borderColor: isDarkMode ? '#1C1C1C' : '#FFFDF9' }]}>
                <ShimmerBox style={styles.avatar} borderRadius={99} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    wrapper: {
        paddingTop: 16,
        marginHorizontal: 8,
        marginBottom: 6,
    },
    card: {
        height: 120,
        borderRadius: 22,
        overflow: 'hidden',
    },
    body: {
        flex: 1,
        paddingTop: 11,
        paddingLeft: 15,
        paddingRight: 14,
    },
    usernameSkeleton: {
        width: 80,
        height: 12,
        marginLeft: 50,
    },
    titleBlock: {
        flex: 1,
        justifyContent: 'center',
        gap: 8,
    },
    titleSkeleton: {
        width: '70%',
        height: 16,
    },
    subtitleSkeleton: {
        width: '45%',
        height: 12,
    },
    favoriteButtonSkeleton: {
        position: 'absolute',
        top: 7,
        right: 7,
        width: 30,
        height: 30,
    },
    strip: {
        height: 36,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 15,
        paddingRight: 13,
        borderTopWidth: 1,
    },
    metricSkeletonShort: {
        width: 45,
        height: 12,
    },
    metricSkeletonLong: {
        width: 55,
        height: 12,
    },
    languageSkeleton: {
        width: 56,
        height: 20,
    },
    separatorDot: {
        width: 4,
        height: 4,
        borderRadius: 2,
        marginHorizontal: 8,
    },
    avatarRing: {
        position: 'absolute',
        top: 1.5,
        left: 15.5,
        width: 43,
        height: 43,
        borderRadius: 21.5,
        borderWidth: 1.5,
        overflow: 'hidden',
    },
    avatar: {
        flex: 1,
    },
});
