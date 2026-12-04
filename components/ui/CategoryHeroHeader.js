import { ICONS } from '../../theme/icons';

// The hero look of the Home deck lists (Hazır / Çalıştığım / Topluluk) on
// CategoryDeckListScreen: icon, gradient, accent and the one-line description.
export function getCategoryConfig(category, t) {
  const configs = {
    inProgressDecks: {
      icon: ICONS.inProgressDecks,
      // Canlı turuncu-kırmızı: enerji ve ilerleme hissi (belirgin gradyant)
      gradient: ['#ffa726', '#ff6b35'],
      accentColor: '#ff6b35',
      description: t('home.inProgressDecksDescription', 'Çalıştığınız destelerle bilginizi pekiştirin'),
    },
    defaultDecks: {
      icon: ICONS.readyDecks,
      gradient: ['#667eea', '#764ba2'], // Sakin mor-mavi - güvenilir
      accentColor: '#f093fb',
      description: t('home.defaultDecksDescription', 'Hazır destelerle hızlıca öğrenmeye başlayın'),
    },
    communityDecks: {
      icon: ICONS.community,
      gradient: ['#f093fb', '#f5576c'], // Sosyal pembe-kırmızı - sıcak ve davetkar
      accentColor: '#ff6b9d',
      description: t('home.communityDecksDescription', 'Topluluk destelerini keşfedin ve paylaşın'),
    },
  };

  return configs[category] || {
    icon: ICONS.deck,
    gradient: ['#38f9d7', '#43e97b'],
    accentColor: '#6f8ead',
    description: t('home.allDecksDescription', 'Tüm desteleri keşfedin'),
  };
}
