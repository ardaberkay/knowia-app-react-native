import { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Platform, Image as RNImage } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { useTranslation } from 'react-i18next';
import { Image } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import { useTheme } from '../../theme/theme';
import { getCategoryColors } from '../../theme/colors';
import { getCategoryIcon } from '../../theme/icons';
import { typography, fontSizes, fonts, lineHeights } from '../../theme/typography';

const KNOWIA_MARK = require('../../assets/widget/mark.png');

const POSTER_WIDTH = 360;
const LONG_QUESTION = 60;
const IMAGE_LOAD_TIMEOUT_MS = 2500;

/**
 * Mounted on demand while exporting a flashcard as a PNG image.
 *
 * Kept offscreen at full opacity (`left: -9999`, `collapsable={false}`) so
 * Android/iOS GPU capture never yields a blank frame. Once laid out (and the
 * optional card photo has loaded or timed out), captures at device pixel ratio,
 * opens the OS share sheet, deletes the temporary file, and calls `onDone`.
 */
export default function ShareCardPoster({ card, deck, onDone, onError }) {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const posterRef = useRef(null);
  const startedRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const hasRemoteImage = Boolean(card?.image);
  const [layoutReady, setLayoutReady] = useState(false);
  const [imageReady, setImageReady] = useState(!hasRemoteImage);

  // Never stall capture if a remote card photo is slow or offline.
  useEffect(() => {
    if (!hasRemoteImage || imageReady) return undefined;
    const timer = setTimeout(() => setImageReady(true), IMAGE_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [hasRemoteImage, imageReady]);

  useEffect(() => {
    if (!layoutReady || !imageReady || startedRef.current) return undefined;

    let cancelled = false;
    let raf1 = null;
    let raf2 = null;

    const run = async () => {
      if (cancelled || startedRef.current) return;
      startedRef.current = true;
      let capturedUri = null;
      try {
        if (!posterRef.current) throw new Error('Poster view unavailable');
        const available = await Sharing.isAvailableAsync();
        if (!available) throw new Error('Sharing unavailable');

        capturedUri = await captureRef(posterRef, {
          format: 'png',
          quality: 1,
          result: 'tmpfile',
          // On iOS, CALayer.render(in:) captures offscreen views reliably (drawViewHierarchyInRect can blank out).
          ...(Platform.OS === 'ios' ? { useRenderInContext: true } : null),
        });

        if (cancelled) return;
        const shareUri = capturedUri.startsWith('file://') ? capturedUri : `file://${capturedUri}`;
        await Sharing.shareAsync(shareUri, {
          mimeType: 'image/png',
          UTI: 'public.png',
          dialogTitle: t('share.shareImage', 'Görsel olarak paylaş'),
        });
      } catch (err) {
        if (!cancelled) onErrorRef.current?.(err);
      } finally {
        if (capturedUri) {
          try {
            releaseCapture(capturedUri);
          } catch {
            // ignore cleanup errors
          }
        }
        if (!cancelled) onDoneRef.current?.();
      }
    };

    // Wait two frames so gradients, fonts and images finish painting before snapshot.
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!cancelled) run();
      });
    });

    return () => {
      cancelled = true;
      if (raf1 != null) cancelAnimationFrame(raf1);
      if (raf2 != null) cancelAnimationFrame(raf2);
    };
  }, [layoutReady, imageReady, t]);

  if (!card) return null;

  const sortOrder = deck?.categories?.sort_order;
  const categoryColors = getCategoryColors(colors, sortOrder);
  const accent = categoryColors[0];
  const categoryName = sortOrder != null
    ? t(`categories.${sortOrder}`, deck?.categories?.name || '')
    : deck?.categories?.name;
  const deckTitle = deck?.name && deck?.to_name ? `${deck.name} → ${deck.to_name}` : deck?.name;
  const label = (text) => String(text || '').toLocaleUpperCase(i18n.language);
  const question = card.question || t('cardDetail.unnamed', 'İsimsiz Kart');
  const answer = card.answer || t('cardDetail.noAnswer', 'Cevap yok');

  return (
    <View style={styles.offscreenHost} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
      <View
        ref={posterRef}
        collapsable={false}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 0 && height > 0) setLayoutReady(true);
        }}
        style={[styles.canvas, { backgroundColor: colors.background, borderColor: colors.cardBorder }]}
      >
        {categoryName || deckTitle ? (
          <View style={styles.metaRow}>
            {categoryName ? (
              <View style={[styles.categoryChip, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
                <PhosphorIcon icon={getCategoryIcon(sortOrder)} size={13} color={accent} />
                <Text style={[styles.categoryChipText, { color: colors.text }]} numberOfLines={1}>
                  {categoryName}
                </Text>
              </View>
            ) : null}
            {deckTitle ? (
              <Text style={[typography.styles.footnote, styles.deckTitle, { color: colors.muted }]} numberOfLines={1}>
                {deckTitle}
              </Text>
            ) : null}
          </View>
        ) : null}

        <LinearGradient
          colors={categoryColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.questionHero}
        >
          <Text style={styles.heroLabel}>{label(t('cardDetail.question', 'Soru'))}</Text>
          <Text
            numberOfLines={8}
            style={[
              question.length > LONG_QUESTION ? typography.styles.title2 : typography.styles.title1,
              styles.questionText,
              { lineHeight: question.length > LONG_QUESTION ? lineHeights.title2 : lineHeights.title1 },
            ]}
          >
            {question}
          </Text>
          {hasRemoteImage ? (
            <View style={styles.imageBox}>
              <Image
                source={{ uri: card.image }}
                style={styles.image}
                contentFit="contain"
                onLoadEnd={() => setImageReady(true)}
                onError={() => setImageReady(true)}
              />
            </View>
          ) : null}
        </LinearGradient>

        <View style={[styles.answerSurface, { backgroundColor: colors.cardBackground, borderColor: colors.cardBorder }]}>
          <Text style={[styles.sectionLabel, { color: colors.muted }]}>
            {label(t('cardDetail.answer', 'Cevap'))}
          </Text>
          <Text numberOfLines={8} style={[typography.styles.title3, styles.answerText, { color: colors.text }]}>
            {answer}
          </Text>
        </View>

        {card.example ? (
          <View style={styles.exampleSection}>
            <View style={[styles.exampleLine, { backgroundColor: accent }]} />
            <View style={styles.exampleBody}>
              <Text style={[styles.sectionLabel, { color: colors.muted }]}>
                {label(t('cardDetail.example', 'Örnek'))}
              </Text>
              <Text numberOfLines={4} style={[typography.styles.body, styles.exampleText, { color: colors.text }]}>
                {card.example}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={[styles.footer, { borderTopColor: colors.cardBorder }]}>
          <View style={styles.brandRow}>
            <RNImage source={KNOWIA_MARK} style={styles.brandMark} resizeMode="contain" />
            <Text style={[styles.brandName, { color: colors.text }]}>Knowia</Text>
          </View>
          <Text style={[styles.brandUrl, { color: colors.muted }]}>knowia.online</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  offscreenHost: {
    position: 'absolute',
    left: -9999,
    top: 0,
    width: POSTER_WIDTH,
  },
  canvas: {
    width: POSTER_WIDTH,
    borderRadius: 28,
    borderWidth: 1,
    padding: 20,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  categoryChipText: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.semibold,
  },
  deckTitle: {
    flex: 1,
    textAlign: 'right',
  },
  questionHero: {
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 18,
    marginBottom: 14,
  },
  heroLabel: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.semibold,
    letterSpacing: 1.2,
    color: 'rgba(255, 255, 255, 0.8)',
    marginBottom: 8,
  },
  questionText: {
    color: '#FFFFFF',
  },
  imageBox: {
    width: '100%',
    height: 168,
    borderRadius: 12,
    overflow: 'hidden',
    marginTop: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  answerSurface: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: fontSizes.micro,
    fontFamily: fonts.semibold,
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  answerText: {
    lineHeight: lineHeights.title3,
  },
  exampleSection: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  exampleLine: {
    width: 3,
    borderRadius: 2,
    marginRight: 10,
  },
  exampleBody: {
    flex: 1,
  },
  exampleText: {
    lineHeight: lineHeights.body,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    width: 22,
    height: 22,
    borderRadius: 6,
  },
  brandName: {
    fontSize: fontSizes.body,
    fontFamily: fonts.bold,
    letterSpacing: -0.2,
  },
  brandUrl: {
    fontSize: fontSizes.caption,
    fontFamily: fonts.medium,
  },
});
