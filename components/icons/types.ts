import type { Ionicons } from '@expo/vector-icons';
import type { ReactElement } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/** Une icône est toujours désignée par son nom Ionicons, quel que soit le jeu affiché. */
export type IconName = keyof typeof Ionicons.glyphMap;

export type IconRenderProps = {
  size: number;
  color: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

/** Un jeu d'icônes : rend l'icône demandée, ou `null` s'il n'a pas d'équivalent. */
export type IconSet = (name: IconName, props: IconRenderProps) => ReactElement | null;
