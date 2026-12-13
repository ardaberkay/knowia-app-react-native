import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Image } from './AppImage';
import { Text } from './AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { triggerHaptic } from '../../lib/hapticManager';
import { useTranslation } from 'react-i18next';
import { fontSizes, fonts } from '../../theme/typography';
import { getCategoryColors } from '../../theme/colors';
import { getCategoryIcon, ICONS } from '../../theme/icons';
import { getLanguages, languageCode } from '../../services/LanguageService';
import PhosphorIcon from './PhosphorIcon';

// 1234 → "1,2B" (TR) / "1.2K": matches Library "Destelerim" countsPill.
const compactCount = (value, lang) => {
    const n = Number(value) || 0;
    if (n < 1000) return String(n);
    const short = (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '');
    return lang?.startsWith('tr') ? `${short.replace('.', ',')}B` : `${short}K`;
};

// Strip colour: the card colour under it, lightened, nearly opaque (only a
// faint glimpse of the icon shows through), like frosted glass without blur.
const hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const frosted = (rgb, alpha) => {
    const [r, g, b] = rgb.map((v) => Math.round(v + (255 - v) * 0.22));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
const STRIP_FALLBACK = ['rgba(255, 255, 255, 0.26)', 'rgba(255, 255, 255, 0.26)'];
const stripColors = (gradient) => {
    const a = hexToRgb(gradient[0]);
    const b = hexToRgb(gradient[gradient.length - 1]);
    if (!a || !b) return STRIP_FALLBACK;
    // the card gradient runs corner to corner of a wide card, so under the
    // strip's left end it is still near the start colour (~10% along)
    const left = a.map((v, i) => v + (b[i] - v) * 0.1);
    return [frosted(left, 0.94), frosted(b, 0.94)];
};

const CARD_HEIGHT = 120;
const STRIP_HEIGHT = 36;
const AVATAR_SIZE = 46;
const AVATAR_OVERHANG = 16; // how far the creator photo rises above the card
const WHITE = '#FFFFFF';
const ORANGE = '#F98A21';
const CORNER_LIGHT = ['rgba(255, 255, 255, 0.28)', 'rgba(255, 255, 255, 0)'];

// Initial circles for creators without a photo; the colour follows the name.
const INITIAL_COLORS = ['#F98A21', '#6B82C4', '#8CAE6C', '#DE8FA5', '#7AA3A3', '#A691B8', '#D2B45E', '#6F8EAD'];
const initialColor = (name = '') => {
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) | 0;
    return INITIAL_COLORS[Math.abs(hash) % INITIAL_COLORS.length];
};

// language id -> "EN"; loaded once for all cards (getLanguages is cached).
let languageCodes = null;
let languageCodesPromise = null;
const loadLanguageCodes = () => {
    if (!languageCodesPromise) {
        languageCodesPromise = getLanguages()
            .then((list) => {
                languageCodes = new Map(list.map((l) => [l.id, languageCode(l)]));
                return languageCodes;
            })
            .catch(() => {
                languageCodesPromise = null;
                return null;
            });
    }
    return languageCodesPromise;
};
const useLanguageCodes = () => {
    const [codes, setCodes] = useState(languageCodes);
    useEffect(() => {
        if (codes) return undefined;
        let alive = true;
        loadLanguageCodes().then((map) => {
            if (alive && map) setCodes(map);
        });
        return () => {
            alive = false;
        };
    }, [codes]);
    return codes;
};

// "EN → TR": front language first when the rows say which side they are.
const SIDE_ORDER = { front: 0, back: 1 };
const deckLanguageCodes = (deck, codes) => {
    if (!codes) return [];
    const rows = [...(deck.decks_languages || [])].sort(
        (a, b) => (SIDE_ORDER[a.side] ?? 0.5) - (SIDE_ORDER[b.side] ?? 0.5)
    );
    const out = [];
    rows.forEach((row) => {
        const code = codes.get(row.language_id);
        if (code && !out.includes(code)) out.push(code);
    });
    return out.slice(0, 2);
};

/**
 * Wide deck card (community decks). Category gradient with a soft light in
 * the top-left corner and the category icon large and tilted at the right.
 * The creator photo rises above the card's top edge, the name sits next to
 * it. Title and subtitle in the middle; a nearly opaque strip at the bottom
 * holds card + chapter counts and the deck's languages. The heart is pinned
 * to the top-right corner. `cornerAction` ({ icon, onPress, label }) puts
 * another button there instead of the heart (Widget settings: remove from
 * the widget).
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
    const codes = useLanguageCodes();

    const handleFavoritePress = () => {
        triggerHaptic('medium');
        setLocalFavorite(!localFavorite);
        onToggleFavorite?.(deck.id);
    };

    const gradientColors = getCategoryColors(colors, deck.categories?.sort_order);
    const categoryIcon = getCategoryIcon(deck.categories?.sort_order);
    const isOfficial = !!deck.is_admin_created;
    const username = isOfficial ? 'Knowia' : deck.profiles?.username || t('common.user', 'Kullanıcı');
    const subtitle = deck.to_name || deck.description || '';
    const languages = useMemo(() => deckLanguageCodes(deck, codes), [deck, codes]);

    let avatar;
    if (isOfficial) {
        avatar = <Image source={require('../../assets/images/app_icon.png')} style={styles.avatarImage} />;
    } else if (deck.profiles?.image_url) {
        avatar = <Image source={{ uri: deck.profiles.image_url }} style={styles.avatarImage} />;
    } else {
        avatar = (
            <View style={[styles.avatarImage, styles.avatarInitial, { backgroundColor: initialColor(username) }]}>
                <Text style={styles.avatarInitialText}>{username.trim()[0] || '?'}</Text>
            </View>
        );
    }

    return (
        <TouchableOpacity onPress={() => onPress(deck)} activeOpacity={0.85} style={styles.wrapper}>
            {/* solid rounded base so iOS draws the shadow from the bounds */}
            <View style={[styles.card, { backgroundColor: gradientColors[1] }]}>
                <View style={styles.cardClip}>
                    <LinearGradient
                        colors={gradientColors}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={StyleSheet.absoluteFill}
                    />
                    {/* soft light in the top-left corner (a second native gradient: cheaper than SVG in long lists) */}
                    <LinearGradient
                        colors={CORNER_LIGHT}
                        locations={[0, 0.6]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 0.3, y: 1 }}
                        style={StyleSheet.absoluteFill}
                        pointerEvents="none"
                    />
                    {/* category icon, large and tilted */}
                    <PhosphorIcon icon={categoryIcon} size={140} color="rgba(255, 255, 255, 0.2)" style={styles.bigIcon} />

                    <View style={styles.body}>
                        <View style={styles.creatorRow}>
                            <Text style={styles.username} numberOfLines={1} ellipsizeMode="tail">
                                {username}
                            </Text>
                            {isOfficial ? (
                                <View style={styles.officialBadge}>
                                    <Text style={styles.officialText}>{t('common.official', 'Resmi')}</Text>
                                </View>
                            ) : null}
                        </View>
                        <View style={styles.titleArea}>
                            <Text style={[styles.title, { color: colors.headText }]} numberOfLines={1} ellipsizeMode="tail">
                                {deck.name}
                            </Text>
                            {subtitle ? (
                                <Text style={styles.subtitle} numberOfLines={1} ellipsizeMode="tail">
                                    {subtitle}
                                </Text>
                            ) : null}
                        </View>
                    </View>

                    {/* bottom strip: counts left, languages right */}
                    <LinearGradient
                        colors={stripColors(gradientColors)}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.strip}
                    >
                        <PhosphorIcon icon={ICONS.stack} size={13} color={WHITE} style={styles.stripIcon} />
                        <Text style={styles.stripText} numberOfLines={1}>
                            {compactCount(deck.card_count, i18n.language)}
                        </Text>
                        <View style={styles.stripDot} />
                        <PhosphorIcon icon={ICONS.chapter} size={13} color={WHITE} style={styles.stripIcon} />
                        <Text style={styles.stripText} numberOfLines={1}>
                            {compactCount(deck.chapter_count, i18n.language)}
                        </Text>
                        <View style={styles.spacer} />
                        {languages.length ? (
                            <View style={styles.languageBadge}>
                                <PhosphorIcon icon={ICONS.language} size={12} color={WHITE} style={styles.stripIcon} />
                                <Text style={styles.languageText} numberOfLines={1}>
                                    {languages.join(' → ')}
                                </Text>
                            </View>
                        ) : null}
                    </LinearGradient>
                </View>

                {/* heart (or cornerAction): pinned to the corner, outside the layout */}
                {cornerAction ? (
                    <TouchableOpacity
                        style={styles.cornerButton}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        onPress={() => {
                            triggerHaptic('light');
                            cornerAction.onPress(deck);
                        }}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={cornerAction.label}
                    >
                        <PhosphorIcon icon={cornerAction.icon} size={16} color={WHITE} />
                    </TouchableOpacity>
                ) : (
                    <TouchableOpacity
                        style={styles.cornerButton}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        onPress={handleFavoritePress}
                        activeOpacity={0.7}
                    >
                        <PhosphorIcon
                            icon={localFavorite ? ICONS.favorite : ICONS.favoriteOff}
                            size={17}
                            color={localFavorite ? ORANGE : WHITE}
                        />
                    </TouchableOpacity>
                )}
            </View>

            {/* creator photo, rising above the card; the ring is the page colour */}
            <View style={[styles.avatarRing, { borderColor: colors.background, backgroundColor: colors.background }]}>
                {avatar}
            </View>
        </TouchableOpacity>
    );
};

const styles = StyleSheet.create({
    wrapper: {
        paddingTop: AVATAR_OVERHANG,
        marginHorizontal: 8,
        marginBottom: 6,
    },
    card: {
        height: CARD_HEIGHT,
        borderRadius: 22,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.28,
        shadowRadius: 10,
        elevation: 5,
    },
    cardClip: {
        flex: 1,
        borderRadius: 22,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
    },
    bigIcon: {
        position: 'absolute',
        right: -20,
        top: -10,
        transform: [{ rotate: '-10deg' }],
    },
    body: {
        flex: 1,
        paddingTop: 7,
        paddingLeft: 15,
        paddingRight: 14,
    },
    creatorRow: {
        height: 20,
        marginLeft: AVATAR_SIZE + 4,
        marginRight: 34, // room for the corner button
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    // same as the vertical deck cards' username: 12 semibold
    username: {
        flexShrink: 1,
        fontFamily: fonts.semibold,
        fontSize: fontSizes.caption,
        color: 'rgba(255, 255, 255, 0.8)',
    },
    officialBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        backgroundColor: ORANGE,
    },
    officialText: {
        fontFamily: fonts.bold,
        fontSize: 9,
        letterSpacing: 0.4,
        color: WHITE,
        textTransform: 'uppercase', // AppText upper-cases with the app language (İ)
    },
    titleArea: {
        flex: 1,
        justifyContent: 'center',
        paddingBottom: 4, // a little higher: same visual gap above (photo) and below (strip)
    },
    // same as the vertical deck cards' title: 15 semibold
    title: {
        fontFamily: fonts.semibold,
        fontSize: fontSizes.body,
        lineHeight: 20,
    },
    subtitle: {
        fontFamily: fonts.medium,
        fontSize: fontSizes.subhead,
        lineHeight: 19,
        color: 'rgba(255, 255, 255, 0.78)',
    },
    strip: {
        height: STRIP_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 15,
        paddingRight: 13,
        borderTopWidth: 1,
        borderTopColor: 'rgba(255, 255, 255, 0.32)',
    },
    stripIcon: {
        marginRight: 4,
    },
    stripText: {
        fontFamily: fonts.semibold,
        fontSize: fontSizes.caption,
        color: WHITE,
    },
    stripDot: {
        width: 3,
        height: 3,
        borderRadius: 2,
        backgroundColor: 'rgba(255, 255, 255, 0.7)',
        marginHorizontal: 8,
    },
    spacer: {
        flex: 1,
    },
    languageBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 20,
        paddingHorizontal: 7,
        borderRadius: 7,
        backgroundColor: 'rgba(255, 255, 255, 0.22)',
    },
    languageText: {
        fontFamily: fonts.bold,
        fontSize: fontSizes.micro,
        color: WHITE,
    },
    cornerButton: {
        position: 'absolute',
        top: 7,
        right: 7,
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: 'rgba(255, 255, 255, 0.18)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.26)',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
    },
    avatarRing: {
        position: 'absolute',
        top: 0,
        left: 14,
        width: AVATAR_SIZE,
        height: AVATAR_SIZE,
        borderRadius: AVATAR_SIZE / 2,
        borderWidth: 3,
        overflow: 'hidden',
        zIndex: 20,
        elevation: 6, // above the card's shadow on Android
    },
    // thin light edge inside the ring, like the vertical deck cards' avatar
    avatarImage: {
        width: '100%',
        height: '100%',
        borderRadius: AVATAR_SIZE / 2,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.4)',
    },
    avatarInitial: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarInitialText: {
        fontFamily: fonts.bold,
        fontSize: fontSizes.bodyLarge,
        color: WHITE,
        textTransform: 'uppercase',
    },
});

export default React.memo(CommunityDeckCard);
