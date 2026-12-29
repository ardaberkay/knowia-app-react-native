import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Dimensions, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Image } from '../ui/AppImage';
import { Text } from '../ui/AppText';
import PhosphorIcon from '../ui/PhosphorIcon';
import CardListItem from '../lists/CardList';
import { MascotCard, mascotCardStyles } from '../layout/SwipeCompletionView';
import { ICONS } from '../../theme/icons';
import { STUDY_CORNER_LIGHT, getCategoryColors } from '../../theme/colors';
import { fontSizes, fonts, lineHeights, typography } from '../../theme/typography';
import { useTheme } from '../../theme/theme';
import { triggerHaptic } from '../../lib/hapticManager';
import { CSV_LIMITS } from '../../lib/limits';

/*
 * The pages of the CSV sheet (CsvUploadModal holds the file, the pictures and
 * the import):
 *   CsvIntro      how the table looks, before a file is chosen
 *   CsvImageHelp  how a row gets a picture
 *   CsvFile       the chosen file, its errors and the pictures to match
 *   CsvMatcher    one picture name at a time: tap its photo
 *   CsvImport     while the cards are added, and how it went
 */

const SOFT = 'rgba(255, 255, 255, 0.09)';
const SOFT_LINE = 'rgba(255, 255, 255, 0.28)';
const DIVIDER = 'rgba(255, 255, 255, 0.14)';
const GRID_GAP = 8;
// The example shows language learning, so its cards have that category's colour.
const EXAMPLE_CATEGORY = 1;
// The same in every language, so one file works everywhere (the reader takes the Turkish names too).
const COLUMNS = ['question', 'answer', 'example', 'note', 'image'];
const COLUMN_FLEX = [1.2, 1.05, 1.05, 1.1, 1.05];
const MUSHROOM = require('../../assets/images/guide_mushroom.webp');
const FEATHER = require('../../assets/images/guide_feather.webp');
const LEAF = require('../../assets/images/guide_leaf.webp');

/** Column names, and the example rows under them in the person's language. */
export const useCsvExample = () => {
  const { t } = useTranslation();
  const mushroom = t('howToCreateCard.exAnswer', 'mantar');
  const feather = t('csv.feather', 'tüy');
  const rows = [
    { question: t('howToCreateCard.exQuestion', 'mushroom'), answer: mushroom, image: mushroom, picture: MUSHROOM },
    { question: t('csv.leafQuestion', 'leaf'), answer: t('csv.leaf', 'yaprak'), note: t('csv.autumn', 'sonbahar') },
    { question: t('csv.featherQuestion', 'feather'), answer: feather, image: feather, picture: FEATHER },
  ];
  return { columns: COLUMNS, rows };
};

/** A piece of a spreadsheet: header row, then the cells. */
function Sheet({ columns, rows, flex, style }) {
  return (
    <View style={[styles.sheet, style]}>
      {[columns, ...rows].map((cells, row) => (
        <View key={row} style={[styles.sheetRow, row === 0 ? styles.sheetHead : styles.sheetLine]}>
          {cells.map((cell, index) => (
            <View key={index} style={[styles.cell, { flex: flex?.[index] ?? 1 }, index > 0 && styles.cellLine]}>
              <Text style={[styles.cellText, row === 0 && styles.cellHead]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{cell || ''}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const SmallButton = ({ label, onPress, disabled, colors }) => (
  <Pressable
    onPress={onPress}
    disabled={disabled}
    hitSlop={6}
    accessibilityRole="button"
    style={({ pressed }) => [styles.smallButton, (pressed || disabled) && styles.pressed]}
  >
    <Text style={[styles.smallButtonText, { color: colors.text }]} numberOfLines={1}>{label}</Text>
  </Pressable>
);

export function CsvIntro({ onImageHelp }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { columns, rows } = useCsvExample();
  const notes = [
    t('csv.needed', 'question ve answer dolu olmalı, diğerleri boş kalabilir.'),
    t('csv.excel', "Excel ya da Google E-Tablolar'dan CSV olarak kaydet."),
    t('csv.limits', { cards: CSV_LIMITS.maxCards, images: CSV_LIMITS.maxImages, defaultValue: 'Tek seferde {{cards}} kart ve {{images}} görsel.' }),
  ];

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
      <Text style={[styles.lead, { color: colors.muted }]}>{t('csv.rowIsCard', 'Her satır bir kart olur.')}</Text>
      <Sheet columns={columns} flex={COLUMN_FLEX} rows={rows.map((row) => [row.question, row.answer, '', row.note, row.image])} />

      <View style={styles.examples}>
        {rows.map((row) => (
          <LinearGradient key={row.question} colors={getCategoryColors(colors, EXAMPLE_CATEGORY)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.example}>
            <LinearGradient colors={STUDY_CORNER_LIGHT} locations={[0, 0.6]} start={{ x: 0, y: 0 }} end={{ x: 0.9, y: 0.7 }} style={StyleSheet.absoluteFill} />
            {row.picture ? <Image source={row.picture} style={styles.examplePicture} contentFit="cover" /> : null}
            <Text style={styles.exampleQuestion} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{row.question}</Text>
            <View style={styles.exampleLine} />
            <Text style={styles.exampleAnswer} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{row.answer}</Text>
          </LinearGradient>
        ))}
      </View>

      <View style={styles.notes}>
        {notes.map((note) => (
          <View key={note} style={styles.note}>
            <View style={[styles.noteDot, { backgroundColor: colors.muted }]} />
            <Text style={[styles.noteText, { color: colors.muted }]}>{note}</Text>
          </View>
        ))}
      </View>

      <Pressable onPress={onImageHelp} accessibilityRole="button" style={({ pressed }) => [styles.helpRow, pressed && styles.pressed]}>
        <PhosphorIcon icon={ICONS.image} size={20} color={colors.text} />
        <Text style={[styles.helpText, { color: colors.text }]} numberOfLines={2}>{t('csv.imageHelp', 'Görsel nasıl eklenir?')}</Text>
        <PhosphorIcon icon={ICONS.chevronRight} size={16} color={colors.muted} />
      </Pressable>
    </ScrollView>
  );
}

export function CsvImageHelp() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { columns, rows } = useCsvExample();
  const ways = [
    { title: t('csv.nameTitle', 'Bir isim yaz'), text: t('csv.nameText', 'Sana hatırlatacak herhangi bir isim olur. Dosyayı yükleyince fotoğrafını sen seçersin.'), cell: rows[0].image, picture: MUSHROOM },
    { title: t('csv.linkTitle', 'Ya da linkini yaz'), text: t('csv.linkText', 'Fotoğrafı biz indirip karta ekleriz.'), cell: 'https://…/leaf.png', picture: LEAF },
  ];
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
      {ways.map((way, index) => (
        <View key={way.title} style={index > 0 && [styles.wayDivided, { borderTopColor: DIVIDER }]}>
          <Text style={[typography.styles.title3, { color: colors.text }]}>{way.title}</Text>
          <Text style={[styles.wayText, { color: colors.muted }]}>{way.text}</Text>
          <View style={styles.wayRow}>
            <Sheet columns={[columns[4]]} rows={[[way.cell]]} style={styles.waySheet} />
            <PhosphorIcon icon={ICONS.arrowRight} size={20} color={colors.muted} />
            <Image source={way.picture} style={styles.wayPicture} contentFit="cover" />
          </View>
        </View>
      ))}
      <Text style={[styles.svgNote, { color: colors.muted }]}>{t('addCard.svgNote', 'Not: SVG formatı desteklenmemektedir.')}</Text>
    </ScrollView>
  );
}

/**
 * preview: { fileName, allValidCards, errors, cardsWithSvg, hasLocalImageFiles }
 * matches: image name → picked photo; contexts: image name → { question, count }
 */
export function CsvFile({ preview, imageIds, matches, contexts, pickedCount, matchedCount, locked, onChangeFile, onPickImages, onOpenRow }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cards = preview.allValidCards.length;
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: DIVIDER };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
      <View style={styles.fileRow}>
        <PhosphorIcon icon={ICONS.csvFile} size={30} color={colors.text} />
        <View style={styles.flex}>
          <Text style={[typography.styles.headline, { color: colors.text }]} numberOfLines={1}>{preview.fileName}</Text>
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
            {cards
              ? t('csv.ready', { cards: t('profile.activity.goalCount', { count: cards, defaultValue: `${cards} kart` }), defaultValue: '{{cards}} hazır' })
              : t('addCard.noValidCards', 'Geçerli kart yok.')}
          </Text>
        </View>
        <SmallButton label={t('addCard.changeImage', 'Değiştir')} onPress={onChangeFile} disabled={locked} colors={colors} />
      </View>

      {preview.errors.length > 0 || preview.cardsWithSvg.length > 0 ? (
        <View style={[styles.block, divider]}>
          {preview.cardsWithSvg.length > 0 ? (
            <View style={styles.warning}>
              <PhosphorIcon icon={ICONS.info} size={18} color={WARNING} />
              <Text style={[styles.warningText, { color: colors.text }]}>
                {t('addCard.svgNotSupported', { count: preview.cardsWithSvg.length, defaultValue: '{{count}} kartta SVG görseli bulundu. SVG formatı desteklenmiyor, bu kartlar görselsiz eklenecek.' })}
              </Text>
            </View>
          ) : null}
          {preview.errors.length > 0 ? (
            <View style={styles.warning}>
              <PhosphorIcon icon={ICONS.info} size={18} color={WARNING} />
              <View style={styles.flex}>
                <Text style={[styles.warningTitle, { color: colors.text }]}>{t('addCard.errors', 'Hatalar (ilk 5):')}</Text>
                {preview.errors.map((error, index) => (
                  <Text key={index} style={[styles.sub, { color: colors.muted }]}>
                    {error.row != null ? `${t('addCard.rowLabel', { row: error.row, defaultValue: 'Satır {{row}}' })}: ` : ''}
                    {error.message}
                  </Text>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {preview.hasLocalImageFiles ? (
        <View style={[styles.block, divider]}>
          <View style={styles.fileRow}>
            <View style={styles.flex}>
              <Text style={[typography.styles.headline, { color: colors.text }]} numberOfLines={1}>{t('csv.images', 'Görseller')}</Text>
              <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
                {pickedCount > 0
                  ? `${t('addCard.imagesSelectedCount', { count: pickedCount, defaultValue: '{{count}} görsel seçildi' })}, ${matchedCount}/${imageIds.length}`
                  : t('addCard.noImagesSelected', 'Henüz görsel seçilmedi')}
              </Text>
            </View>
            {pickedCount > 0 ? <SmallButton label={t('addCard.changeImage', 'Değiştir')} onPress={onPickImages} disabled={locked} colors={colors} /> : null}
          </View>

          <View style={styles.matchRows}>
            {imageIds.map((imageId, index) => {
              const match = matches[imageId];
              const context = contexts[imageId];
              return (
                <Pressable
                  key={imageId}
                  onPress={() => onOpenRow(index)}
                  disabled={locked}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.matchRow, index > 0 && divider, pressed && styles.pressed]}
                >
                  <View style={[styles.number, { backgroundColor: match ? `${colors.success}26` : SOFT }]}>
                    {match
                      ? <PhosphorIcon icon={ICONS.check} size={14} color={colors.success} />
                      : <Text style={[styles.numberText, { color: colors.text }]}>{index + 1}</Text>}
                  </View>
                  <View style={styles.flex}>
                    <Text style={[typography.styles.headline, { color: colors.text }]} numberOfLines={1}>
                      {context?.question || imageId}
                      {context?.count > 1 ? <Text style={[styles.sub, { color: colors.muted }]}>{`  +${context.count - 1}`}</Text> : null}
                    </Text>
                    <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>{imageId}</Text>
                  </View>
                  {match ? (
                    <Image source={{ uri: match.uri }} style={styles.thumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.thumb, styles.emptyThumb]}>
                      <PhosphorIcon icon={ICONS.add} size={18} color={colors.text} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

/** onPick(photo, its index), onClear() for the open row, onGo(row index) */
export function CsvMatcher({ index, imageIds, matches, contexts, images, onPick, onClear, onGo }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [gridWidth, setGridWidth] = useState(() => Math.max(0, Dimensions.get('window').width - 40));
  const pillsRef = useRef(null);
  const imageId = imageIds[index];
  const context = contexts[imageId];
  const match = matches[imageId];
  const several = imageIds.length > 1;
  const tile = Math.floor((gridWidth - GRID_GAP * 2) / 3);

  // The open row's number stays in sight while going from one to the next.
  useEffect(() => {
    pillsRef.current?.scrollTo({ x: Math.max(0, index * 52 - 96), animated: true });
  }, [index]);

  // photo → numbers of the rows it is already used in
  const usedIn = {};
  imageIds.forEach((id, row) => {
    const uri = matches[id]?.uri;
    if (uri) (usedIn[uri] ||= []).push(row + 1);
  });

  const go = (next) => {
    triggerHaptic('selection');
    onGo((next + imageIds.length) % imageIds.length);
  };
  const roundButton = (icon, next) => (
    <Pressable onPress={() => go(next)} hitSlop={6} accessibilityRole="button" style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
      <PhosphorIcon icon={icon} size={18} color={colors.text} />
    </Pressable>
  );

  return (
    <View style={[styles.flex, { backgroundColor: 'transparent' }]}>
      <View style={styles.current}>
        {match ? (
          <View>
            <Image source={{ uri: match.uri }} style={styles.currentPicture} contentFit="cover" />
            <Pressable onPress={onClear} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common.clear', 'Temizle')} style={styles.currentClear}>
              <PhosphorIcon icon={ICONS.close} size={11} color="#fff" />
            </Pressable>
          </View>
        ) : (
          <View style={[styles.currentPicture, styles.emptyThumb]}>
            <PhosphorIcon icon={ICONS.image} size={22} color={colors.muted} />
          </View>
        )}
        <View style={styles.flex}>
          <Text style={[typography.styles.title3, { color: colors.text }]} numberOfLines={2}>{context?.question || imageId}</Text>
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
            {t('csv.inFile', { name: imageId, defaultValue: 'Dosyada: {{name}}', interpolation: { escapeValue: false } })}
          </Text>
        </View>
        {several ? (
          <View style={styles.rounds}>
            {roundButton(ICONS.back, index - 1)}
            {roundButton(ICONS.arrowRight, index + 1)}
          </View>
        ) : null}
      </View>

      {several ? (
        <ScrollView ref={pillsRef} horizontal showsHorizontalScrollIndicator={false} style={styles.pills} contentContainerStyle={styles.pillsContent}>
          {imageIds.map((id, row) => {
            const active = row === index;
            const matched = Boolean(matches[id]);
            const color = active ? '#1C1C1C' : matched ? colors.success : colors.text;
            return (
              <Pressable
                key={id}
                onPress={() => go(row)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.pill, { backgroundColor: active ? '#fff' : matched ? `${colors.success}26` : SOFT }]}
              >
                {matched ? <PhosphorIcon icon={ICONS.check} size={12} color={color} /> : null}
                <Text style={[styles.pillText, { color }]}>{row + 1}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.grid}
        showsVerticalScrollIndicator={false}
        onLayout={(e) => {
          const { width } = e.nativeEvent.layout;
          if (width > 0) setGridWidth(width);
        }}
      >
        {images.map((image, imageIndex) => {
          const chosen = match?.uri === image.uri;
          const others = (usedIn[image.uri] || []).filter((row) => row !== index + 1);
          const badge = chosen || others.length > 0;
          return (
            <Pressable
              key={`${image.uri}_${imageIndex}`}
              onPress={() => onPick(image, imageIndex)}
              accessibilityRole="button"
              accessibilityState={{ selected: chosen }}
              style={({ pressed }) => [styles.tile, { width: tile, height: tile }, pressed && styles.pressed]}
            >
              <Image source={{ uri: image.uri }} style={[styles.tilePicture, others.length > 0 && !chosen && styles.tileUsed]} contentFit="cover" />
              {chosen ? <View style={styles.tileChosen} /> : null}
              {badge ? (
                <View style={styles.tileBadge}>
                  <PhosphorIcon icon={ICONS.check} size={12} color="#fff" />
                  {others.length > 0 && !chosen ? (
                    <Text style={styles.tileBadgeText}>{others.length <= 2 ? others.join(', ') : `${others[0]}+${others.length - 1}`}</Text>
                  ) : null}
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const WARNING = '#F0A93B';
const FAILED = '#F2696B';
const DETAIL_LINES = 3;

/** "25 cards" in the person's language with a large number: "15/25 cards", "+25 cards". */
function LargeCount({ value, count, text }) {
  const [before, after] = text.split(String(count));
  return (
    <Text style={mascotCardStyles.number} numberOfLines={1}>
      {before ? <Text style={mascotCardStyles.unit}>{before}</Text> : null}
      {value}
      {after ? <Text style={mascotCardStyles.unit}>{after}</Text> : null}
    </Text>
  );
}

function ImportTrack({ ratio }) {
  const width = useSharedValue(ratio);
  useEffect(() => {
    // a new step starts from the left again, without running backwards
    width.value = ratio < width.value ? ratio : withTiming(ratio, { duration: 300 });
  }, [ratio, width]);
  const fill = useAnimatedStyle(() => ({ width: `${width.value * 100}%` }));
  return (
    <View
      style={mascotCardStyles.track}
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(ratio * 100) }}
    >
      <Reanimated.View style={[styles.importFill, fill]} />
    </View>
  );
}

function ImportStep({ state, label, colors }) {
  return (
    <View style={styles.step}>
      <View style={styles.stepIcon}>
        {state === 'done' ? <PhosphorIcon icon={ICONS.valid} size={24} color={colors.success} /> : null}
        {state === 'running' ? <ActivityIndicator size="small" color={colors.buttonColor} /> : null}
        {state === 'waiting' ? <View style={styles.stepWaiting} /> : null}
      </View>
      <Text style={[styles.stepText, { color: state === 'waiting' ? colors.muted : colors.text }]} numberOfLines={2}>{label}</Text>
    </View>
  );
}

// A link is shown by its file name, everything else as it stands in the file.
const pictureName = (key) => {
  if (!/^https?:/i.test(key)) return key;
  const last = key.split(/[?#]/)[0].split('/').filter(Boolean).pop() || key;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/**
 * One page from the first picture to the result: the hedgehog over the deck's
 * card with the count, below it the steps, then the first added cards or what
 * went wrong.
 *
 * progress: { phase: 'images' | 'cards', done, total, images } while it runs
 * result: { total, inserted, deckTotal, added: [{ question, answer, picture }],
 *   failed: [question], skipped: [{ row, message }], withoutImage,
 *   imageFailures: [{ key, reason }] } when it is over
 */
export function CsvImport({ deck, progress, result }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const cardsText = (count) => t('profile.activity.goalCount', { count, defaultValue: `${count} kart` });

  const header = (title, pose, content) => (
    <>
      <Text style={[mascotCardStyles.title, styles.importTitle, { color: colors.text }]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} accessibilityRole="header">
        {title}
      </Text>
      <MascotCard pose={pose} categorySortOrder={deck?.categories?.sort_order} colors={colors}>
        <Text style={mascotCardStyles.deck} numberOfLines={1}>{deck?.name}</Text>
        {content}
      </MascotCard>
    </>
  );

  if (!result) {
    const { phase, done, total, images } = progress;
    const ratio = total > 0 ? done / total : 0;
    const onImages = phase === 'images';
    return (
      <>
        <ScrollView style={styles.flex} contentContainerStyle={styles.importContent} showsVerticalScrollIndicator={false}>
          {header(t('csv.coming', 'Kartların geliyor'), 'wave', (
            <>
              <View style={[mascotCardStyles.numbers, styles.importNumbers]}>
                <LargeCount
                  value={`${done}/${total}`}
                  count={total}
                  text={onImages ? t('csv.imageCount', { count: total, defaultValue: `${total} görsel` }) : cardsText(total)}
                />
                <Text style={mascotCardStyles.side}>{t('deckDetail.percent', { pct: Math.round(ratio * 100), defaultValue: '%{{pct}}' })}</Text>
              </View>
              <ImportTrack ratio={ratio} />
            </>
          ))}
          {images > 0 ? (
            <View style={styles.steps}>
              <ImportStep
                state={onImages ? 'running' : 'done'}
                label={onImages ? t('addCard.importingImages', 'Görseller hazırlanıyor') : t('csv.imagesReady', 'Görseller hazır')}
                colors={colors}
              />
              <ImportStep state={onImages ? 'waiting' : 'running'} label={t('addCard.importingCards', 'Kartlar ekleniyor')} colors={colors} />
            </View>
          ) : null}
        </ScrollView>
        <Text style={[styles.keepOpen, { color: colors.muted }]}>{t('addCard.importKeepOpen', 'Bitene kadar bu ekranı kapatma.')}</Text>
      </>
    );
  }

  const { total, inserted, deckTotal, added, failed, skipped, withoutImage, imageFailures } = result;
  const problems = [
    failed.length > 0 && {
      key: 'failed',
      icon: ICONS.failed,
      color: FAILED,
      title: inserted > 0
        ? t('addCard.resultFailed', { count: failed.length, defaultValue: `${failed.length} kart eklenemedi` })
        : t('csv.checkConnection', 'İnternet bağlantını kontrol et.'),
      lines: inserted > 0 ? failed : [],
      lineLimit: 1,
    },
    skipped.length > 0 && {
      key: 'skipped',
      icon: ICONS.skipped,
      color: WARNING,
      title: t('addCard.resultSkipped', { count: skipped.length, defaultValue: `${skipped.length} satır atlandı` }),
      lines: skipped.map(({ row, message }) => (row != null ? `${t('addCard.rowLabel', { row, defaultValue: 'Satır {{row}}' })}: ${message}` : message)),
    },
    withoutImage > 0 && {
      key: 'withoutImage',
      icon: ICONS.image,
      color: WARNING,
      title: t('addCard.resultWithoutImage', { count: withoutImage, defaultValue: `${withoutImage} kart görselsiz eklendi` }),
      lines: imageFailures.map(({ key, reason }) => `${pictureName(key)}: ${{
        svg: t('addCard.imageFailSvg', 'SVG desteklenmiyor'),
        download: t('addCard.imageFailDownload', 'İndirilemedi'),
        tooLarge: t('addCard.imageFailTooLarge', "2 MB'tan büyük"),
        unmatched: t('addCard.imageFailUnmatched', 'Eşleşen fotoğraf yok'),
      }[reason] || t('addCard.imageFailUpload', 'Yüklenemedi')}`),
    },
  ].filter(Boolean);

  const title = inserted === 0
    ? t('addCard.resultFatal', 'Kartlar eklenemedi')
    : problems.length === 0
      ? t('csv.allAdded', 'Hepsi eklendi!')
      : t('addCard.resultAdded', { count: inserted, defaultValue: `${inserted} kart eklendi` });

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.importContent} showsVerticalScrollIndicator={false}>
      {header(title, problems.length === 0 ? 'cheer' : 'think', (
        <View style={[mascotCardStyles.numbers, styles.importNumbers]}>
          {inserted === 0
            ? <LargeCount value={`0/${total}`} count={total} text={cardsText(total)} />
            : <LargeCount value={`+${inserted}`} count={inserted} text={cardsText(inserted)} />}
          {deckTotal > 0 ? (
            <Text style={mascotCardStyles.side}>
              {t('csv.inDeck', { cards: cardsText(deckTotal), defaultValue: 'Destede {{cards}}' })}
            </Text>
          ) : null}
        </View>
      ))}

      {problems.length > 0 ? (
        <View style={styles.problems}>
          {problems.map((problem, index) => (
            <View key={problem.key} style={[styles.problem, index > 0 && styles.problemDivided]}>
              <PhosphorIcon icon={problem.icon} size={22} color={problem.color} />
              <View style={styles.flex}>
                <Text style={[styles.problemTitle, { color: colors.text }]}>{problem.title}</Text>
                {problem.lines.slice(0, DETAIL_LINES).map((line, row) => (
                  <Text key={row} style={[styles.sub, { color: colors.muted }]} numberOfLines={problem.lineLimit ?? 2}>{line}</Text>
                ))}
                {problem.lines.length > DETAIL_LINES ? (
                  <Text style={[styles.sub, { color: colors.muted }]}>{`+${problem.lines.length - DETAIL_LINES}`}</Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.added}>
          <Text style={[typography.styles.title3, { color: colors.text }]}>{t('csv.addedCards', 'Eklenen kartlar')}</Text>
          {added.map((card, index) => (
            <CardListItem key={index} question={card.question} answer={card.answer} picture={card.picture} />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  pageContent: { paddingBottom: 20 },
  lead: { fontSize: fontSizes.subhead, fontFamily: fonts.regular, marginBottom: 12 },
  sub: { fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular, marginTop: 2 },

  sheet: { borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff' },
  sheetRow: { flexDirection: 'row' },
  sheetHead: { backgroundColor: '#E8EEF1' },
  sheetLine: { borderTopWidth: 1, borderTopColor: '#DCE1E5' },
  cell: { height: 36, justifyContent: 'center', paddingHorizontal: 5 },
  cellLine: { borderLeftWidth: 1, borderLeftColor: '#DCE1E5' },
  cellText: { fontSize: fontSizes.caption, fontFamily: fonts.regular, color: '#1C1C1C' },
  cellHead: { fontFamily: fonts.bold },

  examples: { flexDirection: 'row', gap: 10, marginTop: 14 },
  example: { flex: 1, height: 142, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', padding: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  examplePicture: { alignSelf: 'stretch', height: 48, borderRadius: 8, marginBottom: 7 },
  exampleQuestion: { color: '#fff', textAlign: 'center', fontSize: fontSizes.subhead, fontFamily: fonts.semibold },
  exampleLine: { width: '76%', height: 1, marginVertical: 8, backgroundColor: 'rgba(255, 255, 255, 0.24)' },
  exampleAnswer: { color: '#fff', textAlign: 'center', fontSize: fontSizes.subhead, fontFamily: fonts.medium },

  notes: { marginTop: 18, gap: 8 },
  note: { flexDirection: 'row', gap: 10 },
  noteDot: { width: 5, height: 5, borderRadius: 3, marginTop: 7 },
  noteText: { flex: 1, fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  helpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, marginTop: 18, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, backgroundColor: SOFT },
  helpText: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },

  wayDivided: { marginTop: 24, paddingTop: 22, borderTopWidth: StyleSheet.hairlineWidth },
  wayText: { marginTop: 4, fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  wayRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 14 },
  waySheet: { width: 168 },
  wayPicture: { width: 84, height: 84, borderRadius: 16 },
  svgNote: { marginTop: 26, fontSize: fontSizes.footnote, lineHeight: lineHeights.footnote, fontFamily: fonts.regular },

  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  smallButton: { height: 38, maxWidth: 140, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 19, backgroundColor: SOFT },
  smallButtonText: { fontSize: fontSizes.subhead, fontFamily: fonts.semibold },
  block: { marginTop: 18, paddingTop: 18, gap: 14 },
  warning: { flexDirection: 'row', gap: 10 },
  warningTitle: { fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.semibold },
  warningText: { flex: 1, fontSize: fontSizes.subhead, lineHeight: lineHeights.subhead, fontFamily: fonts.regular },
  matchRows: { marginTop: -6 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  number: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  numberText: { fontSize: fontSizes.subhead, fontFamily: fonts.bold },
  thumb: { width: 48, height: 48, borderRadius: 12 },
  emptyThumb: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: SOFT_LINE },

  current: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64 },
  currentPicture: { width: 64, height: 64, borderRadius: 14 },
  currentClear: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3A3A3C' },
  rounds: { flexDirection: 'row', gap: 10 },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: SOFT },
  pills: { flexGrow: 0, marginTop: 14 },
  pillsContent: { gap: 8 },
  pill: { minWidth: 44, height: 34, paddingHorizontal: 13, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  pillText: { fontSize: fontSizes.subhead, fontFamily: fonts.bold },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP, paddingTop: 14, paddingBottom: 24 },
  tile: { borderRadius: 14, overflow: 'hidden' },
  tilePicture: { width: '100%', height: '100%' },
  tileUsed: { opacity: 0.42 },
  tileChosen: { ...StyleSheet.absoluteFill, borderRadius: 14, borderWidth: 3, borderColor: '#fff' },
  tileBadge: { position: 'absolute', top: 7, right: 7, height: 24, minWidth: 24, paddingHorizontal: 7, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: 'rgba(0, 0, 0, 0.72)' },
  tileBadgeText: { color: '#fff', fontSize: fontSizes.caption, fontFamily: fonts.bold },

  importContent: { flexGrow: 1, paddingTop: 12, paddingBottom: 20 },
  importTitle: { minHeight: lineHeights.largeTitle },
  // the text beside the number goes under it when both don't fit
  importNumbers: { marginTop: 0, flexWrap: 'wrap', columnGap: 16, rowGap: 0 },
  importFill: { height: '100%', borderRadius: 5, backgroundColor: '#fff' },
  steps: { marginTop: 24, gap: 16 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepIcon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  stepWaiting: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: SOFT_LINE },
  stepText: { flex: 1, fontSize: fontSizes.body, fontFamily: fonts.semibold },
  keepOpen: { paddingTop: 12, textAlign: 'center', fontSize: fontSizes.subhead, fontFamily: fonts.regular },
  problems: { marginTop: 10 },
  problem: { flexDirection: 'row', gap: 14, paddingVertical: 14 },
  problemDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: DIVIDER },
  problemTitle: { fontSize: fontSizes.body, lineHeight: lineHeights.body, fontFamily: fonts.semibold },
  added: { marginTop: 24, gap: 12 },
});
