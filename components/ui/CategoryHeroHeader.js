import { ICONS } from '../../theme/icons';

// The hero look of the Home deck lists (Hazır / Çalıştığım / Topluluk) on
// CategoryDeckListScreen: icon, gradient and the one-line description.
// Two close hues per list; the screen mirrors them (a, b, b, a) so the deeper
// hue runs through the middle under the title. Çalıştığım = Home hero orange.
export function getCategoryConfig(category, t) {
  const configs = {
    inProgressDecks: {
      icon: ICONS.inProgressDecks,
      gradient: ['#F99A2C', '#EE6A32'],
      description: t('home.inProgressDecksDescription', 'Çalıştığınız destelerle bilginizi pekiştirin'),
    },
    defaultDecks: {
      icon: ICONS.readyDecks,
      gradient: ['#5B6AD0', '#6A45AA'],
      description: t('home.defaultDecksDescription', 'Hazır destelerle hızlıca öğrenmeye başlayın'),
    },
    communityDecks: {
      icon: ICONS.community,
      gradient: ['#0A999D', '#038268'],
      description: t('home.communityDecksDescription', 'Topluluk destelerini keşfedin ve paylaşın'),
    },
  };

  return configs[category] || {
    icon: ICONS.deck,
    gradient: ['#F99A2C', '#EE6A32'],
    description: t('home.allDecksDescription', 'Tüm desteleri keşfedin'),
  };
}
