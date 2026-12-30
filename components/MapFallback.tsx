import { Platform, StyleSheet, View } from 'react-native';
import { useThemeColors } from '../lib/theme';
import { Icon } from './Icon';

/**
 * Une carte peut-elle être affichée sur ce téléphone ?
 *
 * ⚠️ Sur Android, Google Maps sans clé d'API ne laisse pas une carte vide : il ARRÊTE l'app
 * (`IllegalStateException: API key not found`, 6 plantages relevés sur un Galaxy A10 le 30/12),
 * dès qu'une bulle de position apparaît dans un fil. À passer à `true` dans le MÊME build que
 * celui qui embarque la clé (`android.config.googleMaps.apiKey`), jamais avant.
 */
const ANDROID_MAPS_KEY_READY = false;
export const MAPS_AVAILABLE = Platform.OS !== 'android' || ANDROID_MAPS_KEY_READY;

/** Dessin posé à la place de la carte quand elle n'est pas disponible. */
export function MapFallback({ lift = 0, pin = true }: { lift?: number; pin?: boolean }) {
  const colors = useThemeColors();
  return (
    <View
      style={[StyleSheet.absoluteFill, { paddingBottom: lift }]}
      className="bg-blue-100 dark:bg-zinc-800 items-center justify-center"
    >
      {pin && <Icon name="location" size={44} color={colors.nexa} />}
    </View>
  );
}
