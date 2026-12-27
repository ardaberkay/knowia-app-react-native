import { useState, useRef, useEffect, useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { Text } from '../ui/AppText';
import { useTheme } from '../../theme/theme';
import { BottomSheetModal, BottomSheetView } from '@expo/ui/community/bottom-sheet';
import { typography, fontSizes, fonts } from '../../theme/typography';
import { useTranslation } from 'react-i18next';
import * as FileSystem from 'expo-file-system/legacy';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import * as ImagePicker from 'expo-image-picker';
import { Buffer } from 'buffer';
import { uploadCardImage, removeUnusedCardImages, resizeToWebp, readFileBuffer } from '../../services/StorageService';
import { importCards } from '../../services/CardService';
import { CARD_LIMITS, CSV_LIMITS } from '../../lib/limits';
import { useAuth } from '../../contexts/AuthContext';
import { useSnackbarHelpers } from '../ui/Snackbar';
import { triggerHaptic } from '../../lib/hapticManager';
import PhosphorIcon from '../ui/PhosphorIcon';
import CreateButton from '../tools/CreateButton';
import { CsvFile, CsvImageHelp, CsvIntro, CsvMatcher, useCsvExample } from './CsvUploadParts';
import { ICONS } from '../../theme/icons';

export default function CsvUploadModal({
  isVisible,
  onClose,
  onImported, // "Tamam" after cards were added: the parent goes back to the deck
  deck
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session } = useAuth();
  const userId = session?.user?.id;
  const { showSuccess, showError } = useSnackbarHelpers();
  
  const [csvPreview, setCsvPreview] = useState(null);
  const [csvLoading, setCsvLoading] = useState(false);
  const [selectedImages, setSelectedImages] = useState([]);
  const [imageIds, setImageIds] = useState([]);
  const [imageIdMap, setImageIdMap] = useState({});
  const [activeMatchIndex, setActiveMatchIndex] = useState(null);
  const [imageHelpOpen, setImageHelpOpen] = useState(false);
  const example = useCsvExample();
  // While importing: { phase: 'images' | 'cards', done, total }. After: the result.
  const [importProgress, setImportProgress] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const importingRef = useRef(false);
  const isImporting = importProgress != null;

  // Native sheet: SwiftUI sheet on iOS, Material ModalBottomSheet on Android.
  const sheetRef = useRef(null);
  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;
  useEffect(() => {
    if (isVisible) {
      sheetRef.current?.present();
    } else {
      sheetRef.current?.dismiss();
    }
  }, [isVisible]);
  // Swipe/backdrop dismiss tells the parent; skipped when the parent closed it.
  const handleSheetDismiss = () => {
    if (visibleRef.current) handleClose();
  };


  const normalizeTurkishChars = (str) => {
    if (!str) return '';
    let normalized = str
      .replace(/ğ/g, 'g').replace(/Ğ/g, 'G').replace(/ü/g, 'u').replace(/Ü/g, 'U')
      .replace(/ş/g, 's').replace(/Ş/g, 'S').replace(/ı/g, 'i').replace(/İ/g, 'I')
      .replace(/ö/g, 'o').replace(/Ö/g, 'O').replace(/ç/g, 'c').replace(/Ç/g, 'C');
    normalized = normalized.replace(/[^\x00-\x7F]/g, 'o');
    return normalized;
  };


  const decodeWindows1254 = (buffer) => {
    const win1254Map = { 0xD0: 'Ğ', 0xDD: 'İ', 0xDE: 'Ş', 0xF0: 'ğ', 0xFD: 'ı', 0xFE: 'ş' };
    let result = '';
    for (let i = 0; i < buffer.length; i++) {
      const byte = buffer[i];
      if (win1254Map[byte] !== undefined) { result += win1254Map[byte]; }
      else { result += String.fromCharCode(byte); }
    }
    return result;
  };

  const VALID_FIELDS = {
    'question': ['soru', 'question', 'q', 'sorular', 'soru metni', 'Soru', 'S', 'SORU', 'Question'],
    'answer': ['cevap', 'answer', 'a', 'cevaplar', 'cevap metni', 'Cevap', 'C', 'CEVAP', 'Answer'],
    'example': ['örnek', 'ornek', 'example', 'e', 'örnekler', 'ornekler', 'örnek cümle', 'ornek cumle', 'Örnek', 'Ornek', 'Ö', 'O', 'ÖRNEK', 'ORNEK', 'Example'],
    'note': ['not', 'note', 'n', 'notlar', 'açıklama', 'aciklama', 'Not', 'N', 'NOT', 'Note'],
    'image': ['görsel', 'gorsel', 'grsel', 'image', 'img', 'resim', 'picture', 'pic', 'Görsel', 'Gorsel', 'G', 'GÖRSEL', 'GORSEL', 'Image']
  };

  const processHeaders = (headers) => {
    const columnMap = {};
    const ignoredColumns = [];
    headers.forEach((header, index) => {
      const cleanHeader = header.trim().toLowerCase();
      const normalizedHeader = normalizeTurkishChars(cleanHeader);
      let matchedField = null;

      Object.keys(VALID_FIELDS).forEach(field => {
        const fieldValues = VALID_FIELDS[field].map(v => v.toLowerCase());
        const normalizedFieldValues = VALID_FIELDS[field].map(v => normalizeTurkishChars(v.toLowerCase()));

        if (fieldValues.includes(cleanHeader)) { matchedField = field; return; }
        if (normalizedFieldValues.includes(normalizedHeader)) { matchedField = field; return; }
        if (fieldValues.some(v => normalizeTurkishChars(v) === normalizedHeader)) { matchedField = field; return; }
      });

      if (!matchedField) {
        const veryNormalized = normalizedHeader.replace(/[^a-z0-9]/g, '');
        if (veryNormalized === 'grsel' || veryNormalized === 'gorsel' || veryNormalized.startsWith('gorsel') || veryNormalized.startsWith('grsel')) {
          matchedField = 'image';
        }
      }

      if (matchedField) {
        columnMap[matchedField] = index;
      } else {
        ignoredColumns.push({ column: header, index: index + 1, reason: t('common.unDefinedField', 'Tanımlanmamış alan') });
      }
    });
    return { columnMap, ignoredColumns };
  };

  const validateCard = (card, rowNumber) => {
    const errors = [];
    const tooLong = (field, type, key, fallback) => {
      if (card[field] && card[field].trim().length > CARD_LIMITS[field]) {
        errors.push({ type, row: rowNumber, message: t(key, fallback) });
      }
    };
    tooLong('question', 'QUESTION_TOO_LONG', 'addCard.questionTooLong', `Soru en fazla ${CARD_LIMITS.question} karakter olabilir`);
    tooLong('answer', 'ANSWER_TOO_LONG', 'addCard.answerTooLong', `Cevap en fazla ${CARD_LIMITS.answer} karakter olabilir`);
    tooLong('example', 'EXAMPLE_TOO_LONG', 'addCard.exampleTooLong', `Örnek en fazla ${CARD_LIMITS.example} karakter olabilir`);
    tooLong('note', 'NOTE_TOO_LONG', 'addCard.noteTooLong', `Not en fazla ${CARD_LIMITS.note} karakter olabilir`);
    if (!card.question || card.question.trim() === '') {
      errors.push({ type: 'EMPTY_QUESTION', row: rowNumber, message: t("addCard.emptyQuestion", "Soru alanı boş olamaz") });
    }
    if (!card.answer || card.answer.trim() === '') {
      errors.push({ type: 'EMPTY_ANSWER', row: rowNumber, message: t("addCard.emptyAnswer", "Cevap alanı boş olamaz") });
    }
    return { isValid: errors.length === 0, errors: errors };
  };

  // Separator from the header line: Excel saves with ";" in Turkish, German,
  // French… and with "," in English; tab is accepted too.
  const detectDelimiter = (text) => {
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
      else if (!inQuotes && counts[ch] !== undefined) counts[ch]++;
    }
    if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
    if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
    return ',';
  };

  // Whole-text CSV parser: a quoted cell may contain the separator, "" and
  // line breaks (a line break inside a cell no longer splits the row).
  const parseCsvRows = (text, delimiter) => {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(cell); cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map((cells) => cells.map((v) => v.trim()));
  };

  const parseCSV = (csvContent) => {
    const text = String(csvContent || '').replace(/^\uFEFF/, '');
    const rows = parseCsvRows(text, detectDelimiter(text)).filter((cells) => cells.some((v) => v !== ''));
    if (rows.length < 2) return { validCards: [], errors: [], ignoredColumns: [], totalRows: Math.max(rows.length - 1, 0) };

    const headers = rows[0].map(h => h.toLowerCase());
    const { columnMap, ignoredColumns } = processHeaders(headers);

    if (columnMap.question === undefined || columnMap.answer === undefined) {
      return {
        validCards: [],
        errors: [{ type: 'MISSING_REQUIRED_HEADERS', message: t('common.missingRequiredHeaders', 'question ve answer sütunları gerekli') }],
        ignoredColumns: ignoredColumns,
        totalRows: rows.length - 1
      };
    }

    const validCards = [];
    const errors = [];
    for (let i = 1; i < rows.length; i++) {
      const values = rows[i];
      const card = {};
      Object.keys(columnMap).forEach(field => {
        card[field] = values[columnMap[field]] || '';
      });
      const validation = validateCard(card, i + 1);
      if (validation.isValid) { validCards.push(card); }
      else { errors.push(...validation.errors); }
    }
    return { validCards, errors, ignoredColumns, totalRows: rows.length - 1 };
  };

  const handleDownloadTemplate = async () => {
    // The table the sheet shows, as a file (the BOM lets Excel read the letters right).
    const rows = example.rows.map((row) => [row.question, row.answer, '', row.note || '', row.image || '']);
    const csvContent = `\uFEFF${[example.columns, ...rows].map((cells) => cells.join(',')).join('\n')}`;
    const fileUri = FileSystem.documentDirectory + 'example_cards.csv';
    try {
      await FileSystem.writeAsStringAsync(fileUri, csvContent, { encoding: 'utf8' });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri);
      } else {
        showError(t('addCard.errorUpload', 'Paylaşım desteklenmiyor'));
      }
    } catch (e) {
      console.error('CSV template share failed:', e?.message || e);
      showError(t('addCard.errorUpload', 'Paylaşım desteklenmiyor'));
    }
  };


  const getImageType = (imageValue) => {
    if (!imageValue || typeof imageValue !== 'string' || imageValue.trim() === '') return null;
    const trimmed = imageValue.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
      if (supabaseUrl && trimmed.includes(supabaseUrl)) { return 'supabase_url'; }
      return 'external_url';
    }
    if (trimmed.startsWith('file://')) { return 'local_file'; }
    return 'file_name';
  };

  const isSvgUrl = (url) => {
    if (!url) return false;
    return url.toLowerCase().endsWith('.svg') || url.toLowerCase().includes('.svg?');
  };

  // One key per distinct image (file name, web link or Supabase link): an
  // image used by several cards is processed and uploaded once.
  const imageKeyOf = (card) => (typeof card?.image === 'string' && card.image.trim()) || null;
  // Images this import has to upload (Supabase links are reused as they are).
  const needsUpload = (key) => {
    const type = getImageType(key);
    return type === 'file_name' || type === 'local_file' || (type === 'external_url' && !isSvgUrl(key));
  };

  // A local image → resized real WebP → uploaded; returns its public URL.
  const uploadImageFile = async (uri) => {
    if (!userId) throw new Error('no user');
    return uploadCardImage(deck.id, userId, await readFileBuffer(await resizeToWebp(uri)));
  };

  // → { url } or { error: 'svg' | 'download' | 'tooLarge' | 'unmatched' | 'upload' }
  const prepareImage = async (key) => {
    const type = getImageType(key);
    if (type === 'supabase_url') return { url: key };
    if (type === 'external_url') {
      if (isSvgUrl(key)) return { error: 'svg' };
      const tmp = `${FileSystem.cacheDirectory}csv_img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`;
      try {
        const res = await FileSystem.downloadAsync(key, tmp);
        if (!res?.uri || (res.status && res.status >= 400)) return { error: 'download' };
        const info = await FileSystem.getInfoAsync(res.uri);
        if (info?.size && info.size > CSV_LIMITS.maxUrlImageBytes) return { error: 'tooLarge' };
        try { return { url: await uploadImageFile(res.uri) }; }
        catch { return { error: 'upload' }; }
      } catch {
        return { error: 'download' };
      } finally {
        FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
      }
    }
    // file name in the CSV → the picked photo the user matched to it
    const picked = imageIdMap[key];
    if (!picked) return { error: 'unmatched' };
    try { return { url: await uploadImageFile(picked.uri) }; }
    catch { return { error: 'upload' }; }
  };

  // Runs worker over items with at most `limit` at the same time (memory and
  // storage rate limits: not every image at once).
  const runPool = async (items, limit, worker) => {
    let next = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        await worker(items[index], index);
      }
    });
    await Promise.all(runners);
  };

  // Best-effort stem normalizer for automatic filename matching (e.g. "Kitap.png" -> "kitap")
  const normalizeFileStem = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    const base = raw.split('/').pop()?.split('\\').pop() || '';
    const stem = base.replace(/\.[^.]+$/, '').trim().toLowerCase();
    return normalizeTurkishChars(stem);
  };

  // First card question + usage count for each distinct CSV image key.
  const imageContextById = useMemo(() => {
    const map = {};
    const cards = csvPreview?.allValidCards || [];
    for (const card of cards) {
      const key = (typeof card?.image === 'string' && card.image.trim()) || null;
      if (!key) continue;
      if (!map[key]) {
        map[key] = { question: (card.question || '').trim(), count: 1 };
      } else {
        map[key].count += 1;
      }
    }
    return map;
  }, [csvPreview]);

  const matchedCount = useMemo(
    () => imageIds.filter((id) => Boolean(imageIdMap[id])).length,
    [imageIds, imageIdMap]
  );

  const handlePickImages = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: CSV_LIMITS.maxImages,
        quality: 1,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const assetsWithOriginalNames = result.assets.map((img) => {
          const originalFileName = img.name || img.fileName || img.uri?.split('/').pop() || img.uri?.split('\\').pop() || '';
          return { ...img, originalFileName };
        });

        // Silent best-effort auto-match when picked photos carry matching filenames.
        const stemBuckets = {};
        assetsWithOriginalNames.forEach((img, idx) => {
          const stem = normalizeFileStem(img.fileName || img.name || '');
          if (!stem) return;
          if (!stemBuckets[stem]) stemBuckets[stem] = [];
          stemBuckets[stem].push({ img, idx });
        });
        const autoMap = {};
        imageIds.forEach((imageId) => {
          const stem = normalizeFileStem(imageId);
          if (stem && stemBuckets[stem]?.length === 1) {
            const { img, idx } = stemBuckets[stem][0];
            autoMap[imageId] = { ...img, selectionIndex: idx + 1 };
          }
        });

        setSelectedImages(assetsWithOriginalNames);
        setImageIdMap(autoMap);
        showSuccess(t('addCard.imagesSelectedCount', { count: result.assets.length, defaultValue: '{{count}} görsel seçildi' }));

        // Open the visual matcher directly on the first unmatched row so the user can tap-match immediately.
        const firstUnmatched = imageIds.findIndex((id) => !autoMap[id]);
        if (firstUnmatched !== -1) {
          setActiveMatchIndex(firstUnmatched);
        }
      }
    } catch {
      showError(t('common.imageNotSelected', 'Fotoğraf seçilemedi.'));
    }
  };

  const readPickedCsvAsString = async (sourceUri) => {
    const b64Enc = FileSystem.EncodingType?.Base64 ?? 'base64';

    const readAsBase64 = async (uri) => {
      return await FileSystem.readAsStringAsync(uri, { encoding: b64Enc });
    };

    let base64;
    try {
      base64 = await readAsBase64(sourceUri);
    } catch {
      const tempUri = `${FileSystem.cacheDirectory}csv_import_${Date.now()}.csv`;
      try {
        await FileSystem.copyAsync({ from: sourceUri, to: tempUri });
        base64 = await readAsBase64(tempUri);
      } finally {
        FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
      }
    }

    const fileBuffer = Buffer.from(base64, 'base64');

    if (fileBuffer[0] === 0xEF && fileBuffer[1] === 0xBB && fileBuffer[2] === 0xBF) {
      return fileBuffer.slice(3).toString('utf8');
    }

    const utf8Text = fileBuffer.toString('utf8');
    if (utf8Text.includes('\uFFFD') || utf8Text.includes('\u0000')) {
      return decodeWindows1254(fileBuffer);
    }

    return utf8Text;
  };

  const handlePickCSV = async () => {
    try {
      setCsvLoading(true);
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const file = result.assets[0];
        if (!file.name.toLowerCase().endsWith('.csv')) {
          showError(t('common.pleaseSelectCSV', 'Lütfen bir CSV dosyası seçin.'));
          setCsvLoading(false);
          return;
        }
        if (file.size && file.size > CSV_LIMITS.maxFileBytes) {
          showError(t('addCard.csvTooLarge', 'CSV dosyası en fazla 5 MB olabilir.'));
          return;
        }
        const csvContent = await readPickedCsvAsString(file.uri);

        const { validCards, errors, ignoredColumns, totalRows } = parseCSV(csvContent);
        if (validCards.length > CSV_LIMITS.maxCards) {
          showError(t('addCard.csvTooManyCards', { count: CSV_LIMITS.maxCards, defaultValue: `Bir CSV'de en fazla ${CSV_LIMITS.maxCards} kart olabilir.` }));
          return;
        }
        const uploadKeys = new Set(validCards.map(imageKeyOf).filter((key) => key && needsUpload(key)));
        if (uploadKeys.size > CSV_LIMITS.maxImages) {
          showError(t('addCard.csvTooManyImages', { count: CSV_LIMITS.maxImages, defaultValue: `Bir CSV'de en fazla ${CSV_LIMITS.maxImages} farklı görsel olabilir.` }));
          return;
        }
        const hasImageColumn = validCards.some(card => card.image && typeof card.image === 'string' && card.image.trim() !== '');
        const hasLocalImageFiles = hasImageColumn && validCards.some(card => {
          if (!card.image || typeof card.image !== 'string') return false;
          const imageType = getImageType(card.image);
          return imageType === 'file_name' || imageType === 'local_file';
        });

        const uniqueImageIds = Array.from(
          new Set(validCards.map(card => card.image).filter(img => img && typeof img === 'string' && img.trim() !== '').map(img => img.trim()))
        ).filter(imgId => {
          const imageType = getImageType(imgId);
          return imageType === 'file_name' || imageType === 'local_file';
        });

        const cardsWithSvg = validCards.filter(card => {
          if (!card.image || typeof card.image !== 'string') return false;
          return isSvgUrl(card.image.trim());
        });


        setCsvPreview({
          fileName: file.name,
          totalRows: totalRows,
          validCards: validCards.slice(0, 3),
          errors: errors.slice(0, 5),
          allValidCards: validCards,
          allErrors: errors,
          ignoredColumns: ignoredColumns,
          hasImageColumn: hasImageColumn,
          hasLocalImageFiles: hasLocalImageFiles,
          cardsWithSvg: cardsWithSvg
        });

        setImageIds(uniqueImageIds);
        setImageIdMap({});
        setActiveMatchIndex(null);

        if (cardsWithSvg.length > 0) {
          showError(t('addCard.svgNotSupported', { count: cardsWithSvg.length, defaultValue: '{{count}} kartta SVG görseli bulundu. SVG formatı desteklenmiyor, bu kartlar görselsiz eklenecek.' }));
        }
        if (hasLocalImageFiles) { setSelectedImages([]); }
      }
    } catch (error) {
      showError(t('common.csvReadError', 'CSV dosyası okunamadı: ') + error.message);
    } finally {
      setCsvLoading(false);
    }
  };

  const handleImportCards = async () => {
    if (importingRef.current) return;
    if (!csvPreview.allValidCards.length) {
      showError(t('addCard.noValidCards', 'Geçerli kart yok.'));
      return;
    }
    if (csvPreview.hasLocalImageFiles && selectedImages.length === 0) {
      showError(t('addCard.selectImagesFirst', 'Lütfen önce görselleri seçin.'));
      return;
    }
    if (imageIds.length > 0) {
      const unmatchedIds = imageIds.filter(id => !imageIdMap[id]);
      if (unmatchedIds.length > 0) {
        showError(t('addCard.unmatchedImages', { count: unmatchedIds.length, defaultValue: '{{count}} görsel eşleştirilmemiş. Lütfen tüm görselleri eşleştirin.' }));
        return;
      }
    }

    importingRef.current = true;
    const cards = csvPreview.allValidCards;
    const keys = [...new Set(cards.map(imageKeyOf).filter(Boolean))];
    const urlByKey = {};
    const uploaded = [];       // uploaded by this import, removed again if unused
    const imageFailures = [];  // { key, reason }
    try {
      // 1) every distinct image once, a few at a time
      let doneImages = 0;
      setImportProgress({ phase: 'images', done: 0, total: keys.length });
      await runPool(keys, CSV_LIMITS.imageConcurrency, async (key) => {
        const res = await prepareImage(key);
        if (res.url) {
          urlByKey[key] = res.url;
          if (getImageType(key) !== 'supabase_url') uploaded.push(res.url);
        } else {
          imageFailures.push({ key, reason: res.error });
        }
        doneImages += 1;
        setImportProgress({ phase: 'images', done: doneImages, total: keys.length });
      });

      // 2) cards in batches
      const rows = cards.map((card) => ({
        question: card.question?.trim() || '',
        answer: card.answer?.trim() || '',
        example: card.example?.trim() || null,
        note: card.note?.trim() || null,
        image: urlByKey[imageKeyOf(card)] || null,
      }));
      setImportProgress({ phase: 'cards', done: 0, total: rows.length });
      const { inserted, failedRows } = await importCards(deck.id, rows, {
        batchSize: CSV_LIMITS.insertBatchSize,
        onProgress: (done) => setImportProgress({ phase: 'cards', done, total: rows.length }),
      });

      // images no card uses (failed batches) don't stay in storage
      if (failedRows.length && uploaded.length) await removeUnusedCardImages(uploaded);

      setImportResult({
        inserted,
        failed: failedRows.length,
        skipped: csvPreview.allErrors.length,
        withoutImage: rows.filter((row, i) => imageKeyOf(cards[i]) && !row.image).length,
        imageFailures,
      });
    } catch (e) {
      if (__DEV__) console.warn('CSV import failed:', e?.message || e);
      if (uploaded.length) await removeUnusedCardImages(uploaded);
      setImportResult({
        inserted: 0,
        failed: cards.length,
        skipped: csvPreview.allErrors.length,
        withoutImage: 0,
        imageFailures,
        fatal: true,
      });
    } finally {
      importingRef.current = false;
      setImportProgress(null);
    }
  };

  const handlePickGridImage = (img, idx) => {
    if (activeMatchIndex == null) return;
    const activeId = imageIds[activeMatchIndex];
    if (!activeId) return;

    const nextMap = { ...imageIdMap, [activeId]: { ...img, selectionIndex: idx + 1 } };
    setImageIdMap(nextMap);

    // Auto-advance to the next unmatched row (forward first, then wrap around).
    let nextIdx = -1;
    for (let offset = 1; offset <= imageIds.length; offset++) {
      const candidate = (activeMatchIndex + offset) % imageIds.length;
      if (!nextMap[imageIds[candidate]]) {
        nextIdx = candidate;
        break;
      }
    }

    if (nextIdx !== -1) {
      triggerHaptic('selection');
      setActiveMatchIndex(nextIdx);
    } else {
      triggerHaptic('success');
      setActiveMatchIndex(null);
    }
  };

  const handleClearActiveMatch = () => {
    if (activeMatchIndex == null) return;
    const activeId = imageIds[activeMatchIndex];
    if (!activeId || !imageIdMap[activeId]) return;
    triggerHaptic('light');
    setImageIdMap((prev) => {
      const next = { ...prev };
      delete next[activeId];
      return next;
    });
  };

  const handleClose = () => {
    if (importingRef.current) return; // the import keeps running: stay open
    setImportResult(null);
    setCsvPreview(null);
    setSelectedImages([]);
    setImageIds([]);
    setImageIdMap({});
    setActiveMatchIndex(null);
    setImageHelpOpen(false);
    onClose();
  };

  const handleResultDone = () => {
    const added = (importResult?.inserted || 0) > 0;
    handleClose();
    if (added) onImported?.();
  };

  const imageFailureText = (reason) => ({
    svg: t('addCard.imageFailSvg', 'SVG desteklenmiyor'),
    download: t('addCard.imageFailDownload', 'İndirilemedi'),
    tooLarge: t('addCard.imageFailTooLarge', "2 MB'tan büyük"),
    unmatched: t('addCard.imageFailUnmatched', 'Eşleşen fotoğraf yok'),
    upload: t('addCard.imageFailUpload', 'Yüklenemedi'),
  }[reason] || t('addCard.imageFailUpload', 'Yüklenemedi'));

  const progressLabel = importProgress
    ? (importProgress.phase === 'images'
      ? t('addCard.importingImages', { done: importProgress.done, total: importProgress.total, defaultValue: `Görseller hazırlanıyor ${importProgress.done}/${importProgress.total}` })
      : t('addCard.importingCards', { done: importProgress.done, total: importProgress.total, defaultValue: `Kartlar ekleniyor ${importProgress.done}/${importProgress.total}` }))
    : '';
  const progressRatio = importProgress && importProgress.total > 0 ? importProgress.done / importProgress.total : 0;

  const renderResult = () => {
    const res = importResult;
    const ok = !res.fatal && res.failed === 0;
    const rows = [
      res.failed > 0 && { key: 'failed', color: '#F2696B', text: t('addCard.resultFailed', { count: res.failed, defaultValue: `${res.failed} kart eklenemedi` }) },
      res.skipped > 0 && { key: 'skipped', color: '#F0A93B', text: t('addCard.resultSkipped', { count: res.skipped, defaultValue: `${res.skipped} satır hatalı olduğu için atlandı` }) },
      res.withoutImage > 0 && { key: 'noimg', color: '#F0A93B', text: t('addCard.resultWithoutImage', { count: res.withoutImage, defaultValue: `${res.withoutImage} kart görselsiz eklendi` }) },
    ].filter(Boolean);
    return (
      <View style={styles.resultWrap}>
        <PhosphorIcon icon={ok ? ICONS.valid : ICONS.info} size={56} color={ok ? colors.success : '#F0A93B'} />
        <Text style={[styles.resultCount, { color: colors.text }]}>{res.inserted}</Text>
        <Text style={[styles.resultTitle, { color: colors.text }]}>
          {res.fatal
            ? t('addCard.resultFatal', 'İçe aktarma tamamlanamadı')
            : t('addCard.resultAdded', 'kart desteye eklendi')}
        </Text>
        {rows.length > 0 && (
          <View style={styles.resultList}>
            {rows.map((row) => (
              <View key={row.key} style={styles.resultRow}>
                <View style={[styles.resultDot, { backgroundColor: row.color }]} />
                <Text style={[styles.resultRowText, { color: colors.text }]}>{row.text}</Text>
              </View>
            ))}
            {res.imageFailures.slice(0, 5).map((f) => (
              <Text key={f.key} style={[styles.resultFailText, { color: colors.muted }]} numberOfLines={1}>
                {f.key} · {imageFailureText(f.reason)}
              </Text>
            ))}
            {res.imageFailures.length > 5 && (
              <Text style={[styles.resultFailText, { color: colors.muted }]}>
                {t('addCard.resultMoreImages', { count: res.imageFailures.length - 5, defaultValue: `+${res.imageFailures.length - 5} görsel daha` })}
              </Text>
            )}
          </View>
        )}
        <CreateButton text={t('common.done', 'Tamam')} onPress={handleResultDone} style={styles.resultDone} />
      </View>
    );
  };


  const isMatcherOpen = !importResult && activeMatchIndex != null && Boolean(imageIds[activeMatchIndex]) && selectedImages.length > 0;

  // Rows still without a photo hold the import back.
  const needsImages = Boolean(csvPreview?.hasLocalImageFiles) && selectedImages.length === 0;
  const unmatched = imageIds.length - matchedCount;

  const openRow = (index) => {
    if (!selectedImages.length) {
      handlePickImages();
      return;
    }
    triggerHaptic('selection');
    setActiveMatchIndex(index);
  };

  const back = isMatcherOpen ? () => setActiveMatchIndex(null) : imageHelpOpen ? () => setImageHelpOpen(false) : null;
  const title = isMatcherOpen
    ? t('addCard.matchImages', 'Eşleştir')
    : imageHelpOpen
      ? t('csv.imageHelp', 'Görsel nasıl eklenir?')
      : t('addCard.csvUpload', 'CSV ile yükle');

  const renderPage = () => {
    if (isMatcherOpen) {
      return (
        <CsvMatcher
          index={activeMatchIndex}
          imageIds={imageIds}
          matches={imageIdMap}
          contexts={imageContextById}
          images={selectedImages}
          onPick={handlePickGridImage}
          onClear={handleClearActiveMatch}
          onGo={setActiveMatchIndex}
        />
      );
    }
    if (imageHelpOpen) return <CsvImageHelp />;
    if (!csvPreview) return <CsvIntro onImageHelp={() => setImageHelpOpen(true)} />;
    return (
      <CsvFile
        preview={csvPreview}
        imageIds={imageIds}
        matches={imageIdMap}
        contexts={imageContextById}
        pickedCount={selectedImages.length}
        matchedCount={matchedCount}
        locked={isImporting || csvLoading}
        onChangeFile={handlePickCSV}
        onPickImages={handlePickImages}
        onOpenRow={openRow}
      />
    );
  };

  const renderFooter = () => {
    if (isMatcherOpen) return null;
    if (imageHelpOpen) {
      return (
        <View style={styles.footer}>
          <CreateButton text={t('csv.gotIt', 'Anladım')} onPress={() => setImageHelpOpen(false)} />
        </View>
      );
    }
    const pickFile = (
      <CreateButton
        text={csvLoading ? t('addCard.loading', 'Yükleniyor...') : t('csv.pickFile', 'Dosya seç')}
        onPress={handlePickCSV}
        disabled={csvLoading}
        style={styles.mainButton}
      />
    );
    if (!csvPreview) {
      return (
        <View style={styles.footer}>
          <TouchableOpacity onPress={handleDownloadTemplate} accessibilityRole="button" style={styles.sampleButton}>
            <PhosphorIcon icon={ICONS.download} size={19} color={colors.text} />
            <Text style={[styles.sampleText, { color: colors.text }]} numberOfLines={1}>{t('csv.sampleFile', 'Örnek dosya')}</Text>
          </TouchableOpacity>
          {pickFile}
        </View>
      );
    }
    if (isImporting) {
      return (
        <View style={styles.progressWrap}>
          <View style={styles.progressHeader}>
            <Text style={[styles.progressLabel, { color: colors.text }]}>{progressLabel}</Text>
            <Text style={[styles.progressPercent, { color: colors.muted }]}>{Math.round(progressRatio * 100)}%</Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.max(4, progressRatio * 100)}%`, backgroundColor: colors.buttonColor }]} />
          </View>
          <Text style={[styles.progressHint, { color: colors.muted }]}>
            {t('addCard.importKeepOpen', 'Bitene kadar bu ekranı kapatma.')}
          </Text>
        </View>
      );
    }
    const count = csvPreview.allValidCards.length;
    if (!count) return <View style={styles.footer}>{pickFile}</View>;
    if (needsImages) {
      return (
        <View style={styles.footer}>
          <CreateButton text={t('addCard.pickImages', 'Görselleri Seç')} onPress={handlePickImages} />
        </View>
      );
    }
    return (
      <>
        {unmatched > 0 ? (
          <Text style={[styles.footerHint, { color: colors.muted }]}>{t('csv.matchFirst', 'Önce tüm görselleri eşleştir.')}</Text>
        ) : null}
        <View style={styles.footer}>
          <CreateButton
            text={t('csv.add', { cards: t('profile.activity.goalCount', { count, defaultValue: `${count} kart` }), defaultValue: '{{cards}}ı ekle' })}
            onPress={handleImportCards}
            disabled={csvLoading || unmatched > 0}
            style={(csvLoading || unmatched > 0) && styles.disabled}
          />
        </View>
      </>
    );
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      onDismiss={handleSheetDismiss}
      enablePanDownToClose={!isImporting && !isMatcherOpen}
      backgroundStyle={Platform.OS === 'android' ? { backgroundColor: colors.background } : undefined /* iOS: system Liquid Glass */}
      snapPoints={['100%']}
    >
      <BottomSheetView style={styles.sheetContent}>
        <View style={styles.headerRow}>
          {back ? (
            <TouchableOpacity
              onPress={back}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t('swipeDeck.tutorial.back', 'Geri')}
              style={styles.headerButton}
            >
              <PhosphorIcon icon={ICONS.back} size={18} color={colors.text} />
            </TouchableOpacity>
          ) : null}
          <Text style={[typography.styles.title2, styles.headerTitle, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{title}</Text>
          {isMatcherOpen ? (
            <Text style={[styles.headerCount, { color: colors.muted }]}>{`${matchedCount}/${imageIds.length}`}</Text>
          ) : (
            <TouchableOpacity
              onPress={handleClose}
              disabled={isImporting}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t('cardDetail.close', 'Kapat')}
              style={[styles.headerButton, isImporting && styles.disabled]}
            >
              <PhosphorIcon icon={ICONS.close} size={18} color={colors.text} />
            </TouchableOpacity>
          )}
        </View>

        {importResult ? renderResult() : (
          <>
            {renderPage()}
            {renderFooter()}
          </>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheetContent: { flex: 1, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 36, marginBottom: 16 },
  headerTitle: { flex: 1 },
  headerCount: { fontSize: fontSizes.body, fontFamily: fonts.medium },
  headerButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(150, 150, 150, 0.14)' },
  disabled: { opacity: 0.4 },

  footer: { flexDirection: 'row', gap: 10, paddingTop: 12 },
  footerHint: { paddingTop: 12, textAlign: 'center', fontSize: fontSizes.subhead, fontFamily: fonts.regular },
  mainButton: { flex: 1.25 },
  sampleButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 99, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.3)' },
  sampleText: { flexShrink: 1, fontSize: fontSizes.body, fontFamily: fonts.medium },

  progressWrap: { paddingTop: 14, gap: 10 },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  progressLabel: { fontSize: fontSizes.body, fontFamily: fonts.semibold },
  progressPercent: { fontSize: fontSizes.footnote, fontFamily: fonts.medium },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: 'rgba(255, 255, 255, 0.14)' },
  progressFill: { height: '100%', borderRadius: 4 },
  progressHint: { fontSize: fontSizes.footnote, fontFamily: fonts.regular },

  resultWrap: { flex: 1, alignItems: 'center', paddingTop: 32 },
  resultCount: { marginTop: 14, fontSize: fontSizes.display, fontFamily: fonts.bold, lineHeight: 46 },
  resultTitle: { fontSize: fontSizes.bodyLarge, fontFamily: fonts.medium, marginTop: 2, marginBottom: 24, textAlign: 'center' },
  resultList: { alignSelf: 'stretch', gap: 10 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  resultDot: { width: 8, height: 8, borderRadius: 4 },
  resultRowText: { flex: 1, fontSize: fontSizes.subhead, fontFamily: fonts.medium },
  resultFailText: { fontSize: fontSizes.footnote, fontFamily: fonts.regular, marginLeft: 18 },
  resultDone: { flex: 0, alignSelf: 'stretch', marginTop: 'auto' },
});
