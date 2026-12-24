// Icons of native menu items (MenuView actions' `image`), in one place.
//
// iOS menus are SwiftUI and take SF Symbol names. Android menus are Compose and
// ignore those names (there are no SF Symbols there): they need an image. So on
// Android the app's own Phosphor icons are drawn to images once, the same way
// the tab bar icons are (navigation/AppNavigator.js), and handed over here.
//
// Usage: { id: 'edit', title: …, image: menuIcon('edit') }
import { Platform } from 'react-native';
import { renderToImageAsync } from 'expo-font';
import { PHOSPHOR_FAMILIES, phosphorGlyph } from '../components/ui/PhosphorIcon';

// The Android menu's leading icon size (Material menus: 20dp).
const ANDROID_MENU_ICON_SIZE = 20;

// key → iOS SF Symbol (sf) and Android Phosphor icon (name). Android draws them
// all in the bold (outline) weight, like the outline SF Symbols on iOS; only a
// filled state (favorited) is fill.
const MENU_ICONS = {
  edit: { sf: 'square.and.pencil', name: 'note-pencil' },
  delete: { sf: 'trash', name: 'trash' },
  share: { sf: 'person.2', name: 'users-three' },
  unshare: { sf: 'person.2.slash', name: 'user-minus' },
  shareLink: { sf: 'square.and.arrow.up', name: 'share-network' },
  shareImage: { sf: 'photo.on.rectangle.angled', name: 'image-square' },
  report: { sf: 'exclamationmark.bubble', name: 'warning-octagon' },
  hide: { sf: 'eye.slash', name: 'eye-slash' },
  block: { sf: 'hand.raised', name: 'prohibit' },
  reverse: { sf: 'arrow.up.arrow.down', name: 'arrows-down-up' },
  voice: { sf: 'speaker.wave.2', name: 'speaker-high' },
  photo: { sf: 'photo', name: 'image' },
  favorite: { sf: 'heart', name: 'heart' },
  favorited: { sf: 'heart.fill', name: 'heart', weight: 'fill' },
  widgetAdd: { sf: 'rectangle.stack.badge.plus', name: 'stack-plus' },
  widgetRemove: { sf: 'rectangle.stack.badge.minus', name: 'stack-minus' },
};

const androidImages = {};
let loadPromise = null;

/** Draws the Android menu icons, once (later calls return the same promise). */
export function preloadMenuIcons() {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (!loadPromise) {
    loadPromise = Promise.all(
      Object.entries(MENU_ICONS).map(async ([key, { name, weight = 'bold' }]) => {
        try {
          const { uri, width, height, scale } = await renderToImageAsync(phosphorGlyph(name), {
            fontFamily: PHOSPHOR_FAMILIES[weight],
            size: ANDROID_MENU_ICON_SIZE,
            // A square image with the glyph centred, as PhosphorIcon draws it.
            lineHeight: ANDROID_MENU_ICON_SIZE,
            // The menu tints it (theme text color, red for destructive items).
            color: 'black',
          });
          androidImages[key] = { uri, width, height, scale };
        } catch (e) {
          if (__DEV__) console.warn(`Menu icon "${key}" could not be drawn`, e);
        }
      })
    );
  }
  return loadPromise;
}

/**
 * The `image` of a menu action. iOS: the SF Symbol name. Android: the drawn
 * icon, or undefined until it is ready (the item shows without an icon then;
 * they are drawn right after the tab bar icons, long before a menu is
 * normally reached).
 */
export function menuIcon(key) {
  const icon = MENU_ICONS[key];
  if (!icon) {
    if (__DEV__) console.warn(`menuIcon: unknown key "${key}"`);
    return undefined;
  }
  if (Platform.OS !== 'android') return icon.sf;
  if (!loadPromise) preloadMenuIcons();
  return androidImages[key];
}
