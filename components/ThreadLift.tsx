import { forwardRef, useImperativeHandle, useState, type ReactNode } from 'react';
import { View } from 'react-native';

export type ThreadLiftHandle = { set: (px: number) => void };

/**
 * Retient le fil quand la liste vient de remonter ses lignes d'un coup (fil plus court que
 * l'écran, voir `threadScroll.grow`).
 *
 * ⚠️ Un décalage React, et non Reanimated : posé depuis l'effet de mise en page de la liste, il
 * arrive à l'écran dans la MÊME image que les lignes remontées. Reanimated n'arriverait qu'à la
 * suivante, et le fil sauterait un instant. Il n'est jamais retiré : c'est `slideStyle`, à
 * l'intérieur, qui l'annule en douceur. Composant à part pour ne pas redessiner tout l'écran.
 */
export const ThreadLift = forwardRef<ThreadLiftHandle, { children: ReactNode }>(function ThreadLift(
  { children },
  ref,
) {
  const [px, setPx] = useState(0);
  useImperativeHandle(ref, () => ({ set: setPx }), []);
  return <View style={{ flex: 1, transform: [{ translateY: px }] }}>{children}</View>;
});
