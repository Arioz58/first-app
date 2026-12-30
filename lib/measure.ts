import { Platform } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';

type Measurable = {
  measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
};

/**
 * Position d'une vue À L'ÉCRAN, pour dessiner un calque plein écran (`Modal`) exactement dessus.
 *
 * ⚠️ Android : `measureInWindow` compte à partir du BAS de la barre d'état, alors que l'app et ses
 * `Modal` commencent tout en haut (edge-to-edge). Sans ce rattrapage, tout ce qui est calé sur la
 * mesure apparaît trop haut (29/12 : bulle en double dans le menu d'un message). Rien sur iOS.
 */
export const measureOnScreen = (
  view: Measurable | null | undefined,
  cb: (x: number, y: number, width: number, height: number) => void,
) => {
  const top = Platform.OS === 'android' ? (initialWindowMetrics?.insets.top ?? 0) : 0;
  view?.measureInWindow?.((x, y, width, height) => cb(x, y + top, width, height));
};
