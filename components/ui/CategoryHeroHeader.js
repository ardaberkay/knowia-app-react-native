import { ICONS } from '../../theme/icons';

// The hero look of the Home deck lists (Hazır / Çalıştığım / Topluluk) on
// CategoryDeckListScreen: icon, gradient and the one-line description.
// Gradients run one way (top-left -> bottom-right), the deeper end first so
// the white title sits on it. Çalıştığım = Home hero orange; Hazır violet and
// Topluluk emerald stay apart from the orange and from the category card colours.
export function getCategoryConfig(category, t) {
  const configs = {
    inProgressDecks: {
      icon: ICONS.inProgressDecks,
      gradient: ['#FF6B35', '#F98A21'],
      description: t('home.inProgressDecksDescription', 'Çalıştığınız destelerle bilginizi pekiştirin'),
    },
    defaultDecks: {
      icon: ICONS.readyDecks,
      gradient: ['#4B2A9E', '#7C4DDB'],
      description: t('home.defaultDecksDescription', 'Hazır destelerle hızlıca öğrenmeye başlayın'),
    },
    communityDecks: {
      icon: ICONS.community,
      gradient: ['#0D7563', '#14A38B'],
      description: t('home.communityDecksDescription', 'Topluluk destelerini keşfedin ve paylaşın'),
    },
  };

  return configs[category] || {
    icon: ICONS.deck,
    gradient: ['#FF6B35', '#F98A21'],
    description: t('home.allDecksDescription', 'Tüm desteleri keşfedin'),
  };
}
