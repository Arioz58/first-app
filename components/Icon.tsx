import { Ionicons } from '@expo/vector-icons';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';

import { solar } from './icons/solar';
import type { IconName, IconSet } from './icons/types';

export type { IconName };

/**
 * Icône de l'app. Les écrans désignent toujours une icône par son nom
 * **Ionicons** ; le jeu actif (`ICON_SET`) décide du dessin affiché, et ce
 * qu'il ne connaît pas retombe sur Ionicons.
 *
 * Jeu retenu le 12 nov. 2026 : **Solar** (après essai de Papicons et de
 * Phosphor). Changer de jeu = un fichier dans `components/icons/` et cette
 * seule ligne ; aucun écran à toucher.
 */
const ICON_SET: IconSet = solar;

type Props = {
  name: IconName;
  size: number;
  color: string;
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
};

export function Icon({ name, size, color, style, accessibilityLabel }: Props) {
  return (
    ICON_SET(name, {
      size,
      color,
      // Les styles posés sur les icônes sont des marges et des rotations,
      // valables pour une vue comme pour un texte.
      style: style as StyleProp<ViewStyle>,
      accessibilityLabel,
    }) ?? (
      <Ionicons
        name={name}
        size={size}
        color={color}
        style={style}
        accessibilityLabel={accessibilityLabel}
      />
    )
  );
}
