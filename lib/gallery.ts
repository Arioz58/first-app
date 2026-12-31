import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

/**
 * Autorisation avant d'ouvrir le sélecteur de photos.
 *
 * ⚠️ Android : rien à demander. Le sélecteur du système ne donne à l'app que les photos choisies, et
 * `READ_MEDIA_*` est retiré du manifeste (`app.json`) car Google Play le refuse à une app qui s'en
 * passe. La demander répondrait donc toujours « refusé », et la galerie ne s'ouvrirait plus.
 */
export const askGallery = async (): Promise<{ granted: boolean }> =>
  Platform.OS === 'android' ? { granted: true } : ImagePicker.requestMediaLibraryPermissionsAsync();
