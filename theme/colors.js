export const lightColors = {
    background: '#FFFDF9',
    buttonColor: '#F98A21',
    homeCardBackground: '#F4F1EA',
    secondary: '#2F80ED',
    text: '#1C1C1C',
    subtext: '#4A4A4A',
    border: '#D9D9D9',
    buttonBorder: '#F98A21',
    success: '#27AE60',
    error: '#EB5757',
    muted: '#8C8C8C',
    // 'Tümü' arrows and other quiet links: visible on cards and the page, not loud
    linkMuted: '#8E8E93',
    optional: '#F2C94C',
    buttonText: '#FFFFFF',
    tabBarBackground: '#FFFDF9',
    deckGradient: ['#A8C5F0', '#D6E4FA'],
    appbar: '#FFFDF9',
    title: '#000000',
    libraryTab: '#fff8f0',
    blurView: 'rgba(255,255,255,0.85)',
    blurViewShadow: '#F98A21',
    cards: '#ffffff',
    orWhite: '#F98A21',
    actionButton: '#fff8f0',
    inProgressBar: '#d9d9d9',
    headText: '#F0F0F0',
    divider: '#F98A21',
    inputBorder: 'rgba(0, 0, 0, 0.08)',
    inputBackground: 'rgba(0, 0, 0, 0.03)',
    // Kart renkleri
    cardBackground: '#F4F1EA',
    cardBackgroundTransparent: 'rgba(244, 241, 234, 0.85)',
    cardQuestionText: '#1C1C1C',
    cardAnswerText: '#4A4A4A',
    cardDivider: '#F98A21',
    cardButtonBackground: '#ffffff',
    progressBar: '#ffe0c3',
    foldedCorner: '#f9b97a',
    progressBarSwipe: '#ffe0c3',
    cardBorder: '#EEEEEE',
    pillBorder: '#dddddd',
    shadowColor: "#000",
    shadowOpacity: 0.08,   // Hafif gölge
    shadowRadius: 8,       // Gölge yumuşaklığı
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
    // Yüzen tab bar için özel renkler
    floatingTabBarShadow: 'rgba(0,0,0,0.15)',
    floatingTabBarBorder: 'rgba(217, 217, 217, 0.3)',
    floatingTabBarBackground: '#F5F5F5', // Daha koyu gri ton
    iconBackground: 'rgba(0,0,0,0.05)',
    // Kategori bazlı renkler (Supabase sort_order ile eşleşen)
    categoryColors: {
        1: ['#6F8EAD', '#3F5E78'], // Dil
        2: ['#577DA3', '#3E7C8A'], // Bilim
        3: ['#A691B8', '#7B5F90'], // Matematik
        4: ['#A88D6B', '#7A5F3A'], // Tarih
        5: ['#8CAE6C', '#5F7F1F'], // Coğrafya
        6: ['#D27790', '#B34E61'], // Sanat ve Edebiyat
        7: ['#C2A140', '#98782B'], // Zihin ve Gelişim
        8: ['#7AA3A3', '#4F7C7C'], // Genel Kültür
    },
};

export const darkColors = {
    background: '#1C1C1C',
    buttonColor: '#F98A21',
    homeCardBackground: '#32323280',
    secondary: '#2F80ED', 
    text: '#FFFFFF',
    subtext: '#E0E0E0',
    border: '#7A7A7A',
    buttonBorder: '#DDDDDD',
    success: '#27AE60',
    error: '#EB5757',
    optional: '#F2C94C',
    muted: '#BDBDBD',
    // 'Tümü' arrows and other quiet links: visible on cards and the page, not loud
    linkMuted: '#8E8E93',
    orWhite: '#FFFFFF',
    buttonText: '#FFFFFF',
    tabBarBackground: '#1C1C1C',
    deckGradient: ['#2A3C57', '#1F2D42'],
    appbar: '#1C1C1C',
    title: '#FFFFFF',
    libraryTab: '#2C2C2C',
    blurView: 'rgba(0,0,0,0.4)',
    blurViewShadow: 'rgba(0,0,0,0.1)',
    cards: '#1E1E1E',
    orWhite: '#FFFFFF',
    actionButton: '#FEFEFE',
    inProgressBar: '#dddddd',
    headText: '#F0F0F0',
    divider: '#F98A21',
    inputBorder: 'rgba(255, 255, 255, 0.1)',
    inputBackground: 'rgba(255, 255, 255, 0.03)',
    // Kart renkleri
    cardBackground: '#2C2C2C',
    cardBackgroundTransparent: 'rgba(44, 44, 44, 0.75)',
    cardQuestionText: '#FFFFFF',
    cardAnswerText: '#E0E0E0',
    cardDivider: '#F98A21',
    cardButtonBackground: '#2C2C2C',
    progressBar: '#4A4A4A',
    foldedCorner: '#F98A21',
    progressBarSwipe: '#FFFFFF',
    pillBorder: '#333333',
    cardBorder: '#333333',
    shadowColor: "#000",
    shadowOpacity: 0.3,    // Light Mode'a göre biraz daha belirgin
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
    // Yüzen tab bar için özel renkler
    floatingTabBarShadow: 'rgba(0,0,0,0.25)',
    floatingTabBarBorder: 'rgba(122, 122, 122, 0.3)',
    floatingTabBarBackground: '#222222', // Dark mode için daha koyu ton
    iconBackground: 'rgba(255, 255, 255, 0.1)',
    // Kategori bazlı renkler (Supabase sort_order ile eşleşen)
    categoryColors: {
        1: ['#6F8EAD', '#3F5E78'], // Dil
        2: ['#6B82C4', '#4A5E9B'], // Bilim
        3: ['#A691B8', '#7B5F90'], // Matematik
        4: ['#A88D6B', '#7A5F3A'], // Tarih
        5: ['#8CAE6C', '#5F7F1F'], // Coğrafya
        6: ['#D27790', '#B34E61'], // Sanat ve Edebiyat
        7: ['#C2A140', '#98782B'], // Zihin ve Gelişim
        8: ['#7AA3A3', '#4F7C7C'], // Genel Kültür
    },

};

// --- Category colors, one place for every screen ---
// Keys are categories.sort_order from Supabase. Category icons live in
// theme/icons.js.

const DEFAULT_CATEGORY_COLORS = ['#6F8EAD', '#3F5E78'];

/** Gradient pair of a category, from the active theme's colors. */
export const getCategoryColors = (colors, sortOrder) =>
    colors?.categoryColors?.[sortOrder] || DEFAULT_CATEGORY_COLORS;

// --- Deck card surface: soft top-left light and the bottom strip ---
/** Soft white light from a deck card's top-left corner (a LinearGradient overlay). */
/** The large tilted category icon on coloured cards and the deck hero: one
 *  strength everywhere, so it shows the category without competing with titles. */
export const CATEGORY_DECOR_COLOR = 'rgba(255, 255, 255, 0.12)';
export const CARD_CORNER_LIGHT = ['rgba(255, 255, 255, 0.16)', 'rgba(255, 255, 255, 0)'];
/** A quieter light for the big study cards (quiz question, swipe cards). */
export const STUDY_CORNER_LIGHT = ['rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0)'];

const hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// Soft shadow under titles on coloured deck cards, so white text stays
// readable on the lighter category colours.
export const CARD_TITLE_SHADOW = {
    textShadowColor: 'rgba(0, 0, 0, 0.25)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
};

const frosted = (rgb, alpha) => {
    const [r, g, b] = rgb.map((v) => Math.round(v + (255 - v) * 0.18));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
const STRIP_FALLBACK = ['rgba(255, 255, 255, 0.26)', 'rgba(255, 255, 255, 0.26)'];
/**
 * Bottom strip of a deck card: the card colour under it, lightened and
 * nearly opaque (only a faint glimpse of the icon shows through), like
 * frosted glass without blur. `leftAt` = how far along the card gradient
 * (0..1) the strip's left end sits; its right end is at the end colour.
 */
export const cardStripColors = (gradient, leftAt) => {
    const a = hexToRgb(gradient?.[0]);
    const b = hexToRgb(gradient?.[gradient.length - 1]);
    if (!a || !b) return STRIP_FALLBACK;
    const left = a.map((v, i) => v + (b[i] - v) * leftAt);
    return [frosted(left, 0.94), frosted(b, 0.94)];
};

/**
 * The strip's left colour as it looks over the card, fully opaque (the 6%
 * of card colour mixed in). For small shapes that need a solid background
 * such as the Discover ribbon; null if the gradient isn't hex.
 */
export const cardStripSolidColor = (gradient, leftAt) => {
    const a = hexToRgb(gradient?.[0]);
    const b = hexToRgb(gradient?.[gradient.length - 1]);
    if (!a || !b) return null;
    const card = a.map((v, i) => v + (b[i] - v) * leftAt);
    const [r, g, bl] = card.map((v) => Math.round((v + (255 - v) * 0.18) * 0.94 + v * 0.06));
    return `rgb(${r}, ${g}, ${bl})`;
};

// --- Card study status colors (progress bars, chapter rows, stats) ---
export const STATUS_COLORS = { learned: '#27AE60', learning: '#F98A21', new: '#4DA3FF' };
// Bar segments: a light-to-base gradient of each status colour.
export const STATUS_GRADIENTS = {
    learned: ['#3DD68C', '#27AE60'],
    learning: ['#FFB25E', '#F98A21'],
    new: ['#86C8FF', '#4DA3FF'],
};
