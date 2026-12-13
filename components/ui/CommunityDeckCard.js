import React, { useState, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { triggerHaptic } from '../../lib/hapticManager';
import { useTranslation } from 'react-i18next';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { getCategoryColors } from '../../theme/colors';
import { getCategoryIcon, ICONS } from '../../theme/icons';
import PhosphorIcon from './PhosphorIcon';

// 1234 → "1,2B" (TR) / "1.2K": matches Library "Destelerim" countsPill.
const compactCount = (value, lang) => {
    const n = Number(value) || 0;
    if (n < 1000) return String(n);
    const short = (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '');
    return lang?.startsWith('tr') ? `${short.replace('.', ',')}B` : `${short}K`;
};

/**
 * Wide deck card (community decks). Top row: creator on the left, clean
 * background-free cards | chapters counts on the right. Bottom row: category
 * tile on the left with the title block vertically centred beside it, and the
 * favourite heart pinned to the bottom-right corner (matching DeckUi / DeckList).
 * `cornerAction` ({ icon, onPress, label }) puts another button there instead
 * of the heart (Widget settings: remove from the widget).
 */
const CommunityDeckCard = ({
    deck,
    colors,
    onPress,
    onToggleFavorite,
    isFavorite = false,
    cornerAction = null,
}) => {
    const { t, i18n } = useTranslation();
    const [localFavorite, setLocalFavorite] = useState(isFavorite);
    useEffect(() => {
        setLocalFavorite(isFavorite);
    }, [isFavorite]);

    const handleFavoritePress = () => {
        triggerHaptic('medium');
        setLocalFavorite(!localFavorite);
        onToggleFavorite?.(deck.id);
    };

    const gradientColors = getCategoryColors(colors, deck.categories?.sort_order);
    const categoryIcon = getCategoryIcon(deck.categories?.sort_order);
    const username = deck.is_admin_created ? 'Knowia' : deck.profiles?.username || t('common.user', 'Kullanıcı');

    return (
        <TouchableOpacity
            onPress={() => onPress(deck)}
            activeOpacity={0.85}
            style={[styles.touchableWrapper, { backgroundColor: gradientColors[0] }]}
        >
            <LinearGradient
                colors={gradientColors}
                start={{ x: 0, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={styles.cardGradient}
            >
                {/* top row: creator on the left, clean background-free cards | chapters on the right */}
                <View style={styles.topRow}>
                    <View style={styles.userRow}>
                        <Image
                            source={
                                deck.is_admin_created
                                    ? require('../../assets/images/app_icon.png')
                                    : deck.profiles?.image_url
                                        ? { uri: deck.profiles.image_url }
                                        : require('../../assets/images/avatar_default.webp')
                            }
                            style={styles.userAvatar}
                        />
                        <Text style={styles.usernameText} numberOfLines={1} ellipsizeMode="tail">
                            {username}
                        </Text>
                    </View>

                    <View style={styles.countsRow}>
                        <View style={styles.countsItem}>
                            <PhosphorIcon icon={ICONS.stack} size={12} color="rgba(255, 255, 255, 0.76)" />
                            <Text style={styles.countsText} numberOfLines={1}>
                                {compactCount(deck.card_count, i18n.language)}
                            </Text>
                        </View>
                        <View style={styles.countsDivider} />
                        <View style={styles.countsItem}>
                            <PhosphorIcon icon={ICONS.chapter} size={12} color="rgba(255, 255, 255, 0.76)" />
                            <Text style={styles.countsText} numberOfLines={1}>
                                {compactCount(deck.chapter_count, i18n.language)}
                            </Text>
                        </View>
                    </View>
                </View>

                {/* bottom row: category tile + vertically centred title */}
                <View style={styles.bottomRow}>
                    <View style={styles.iconBadgeContainer}>
                        <PhosphorIcon icon={categoryIcon} size={28} color="rgba(255, 255, 255, 0.94)" />
                    </View>

                    <View style={styles.titleArea}>
                        <Text
                            style={styles.deckTitle}
                            numberOfLines={deck.to_name ? 1 : 2}
                            ellipsizeMode="tail"
                        >
                            {deck.name}
                        </Text>
                        {deck.to_name ? (
                            <Text style={styles.deckSubtitle} numberOfLines={1} ellipsizeMode="tail">
                                {deck.to_name}
                            </Text>
                        ) : null}
                    </View>
                </View>

                {/* heart (or cornerAction): pinned to bottom-right, matching DeckUi & DeckList */}
                {cornerAction ? (
                    <TouchableOpacity
                        style={[styles.favoriteButton, { backgroundColor: colors.iconBackground }]}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        onPress={() => {
                            triggerHaptic('light');
                            cornerAction.onPress(deck);
                        }}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={cornerAction.label}
                    >
                        <PhosphorIcon icon={cornerAction.icon} size={18} color={colors.headText} />
                    </TouchableOpacity>
                ) : (
                <TouchableOpacity
                    style={[styles.favoriteButton, { backgroundColor: colors.iconBackground }]}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    onPress={handleFavoritePress}
                    activeOpacity={0.7}
                >
                    <PhosphorIcon
                        icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff}
                        size={18}
                        color={localFavorite ? '#F98A21' : colors.headText}
                    />
                </TouchableOpacity>
                )}
            </LinearGradient>
        </TouchableOpacity>
    );
};

const styles = StyleSheet.create({
    touchableWrapper: {
        // Solid rounded base (same radius as the gradient) so iOS computes the
        // shadow from the bounds, not from the gradient's pixels.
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
    userRow: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 2,
    },
    userAvatar: {
        width: 26,
        height: 26,
        borderRadius: 13,
        marginRight: 5,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.35)',
    },
    usernameText: {
        flexShrink: 1,
        fontFamily: fonts.medium,
        fontSize: fontSizes.caption,
        color: 'rgba(255, 255, 255, 0.78)',
    },
    // Quiet background-free cards | chapters counts
    countsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    countsItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    countsText: {
        color: 'rgba(255, 255, 255, 0.78)',
        fontFamily: fonts.semibold,
        fontSize: fontSizes.caption,
    },
    countsDivider: {
        width: 1,
        height: 10,
        backgroundColor: 'rgba(255, 255, 255, 0.25)',
    },
    bottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: 36, // room for the bottom-right heart
    },
    iconBadgeContainer: {
        width: 52,
        height: 52,
        borderRadius: 14,
        backgroundColor: 'rgba(255, 255, 255, 0.14)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    titleArea: {
        flex: 1,
        marginLeft: 12,
        justifyContent: 'center',
    },
    deckTitle: {
        fontSize: fontSizes.body,
        fontFamily: fonts.bold,
        color: '#FFFFFF',
        lineHeight: 20,
    },
    deckSubtitle: {
        fontSize: fontSizes.footnote,
        fontFamily: fonts.medium,
        color: 'rgba(255, 255, 255, 0.74)',
        lineHeight: 17,
        marginTop: 2,
    },
    // bottom-right corner matching DeckUi & DeckList
    favoriteButton: {
        position: 'absolute',
        bottom: 10,
        right: 12,
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
    },
});

export default React.memo(CommunityDeckCard);
