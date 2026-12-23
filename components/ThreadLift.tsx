import {
  createContext,
  forwardRef,
  useContext,
  useImperativeHandle,
  useMemo,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { ScrollView, View, type ScrollViewProps } from 'react-native';

export type ThreadLiftHandle = {
  /** `scrollY` : position de défilement à prendre dans la même image que le décalage. */
  set: (px: number, scrollY?: number) => void;
};

const ScrollY = createContext<number | undefined>(undefined);

/**
 * Retient le fil quand la liste vient de remonter ses lignes d'un coup (fil plus court que
 * l'écran), et rend au défilement ce que la translation tenait lieu (voir `threadScroll`).
 *
 * ⚠️ Un décalage React, et non Reanimated : posé depuis l'effet de mise en page de la liste, il
 * arrive à l'écran dans la MÊME image que les lignes remontées. Reanimated n'arriverait qu'à la
 * suivante, et le fil sauterait un instant. Il n'est jamais retiré : c'est `slideStyle`, à
 * l'intérieur, qui l'annule. Composant à part pour ne pas redessiner tout l'écran.
 */
export const ThreadLift = forwardRef<ThreadLiftHandle, { children: ReactNode }>(function ThreadLift(
  { children },
  ref,
) {
  const [{ px, scrollY }, setState] = useState<{ px: number; scrollY?: number }>({ px: 0 });
  useImperativeHandle(
    ref,
    () => ({
      set: (nextPx, nextY) =>
        setState((prev) => ({
          px: nextPx,
          scrollY:
            nextY === undefined
              ? prev.scrollY
              : // ⚠️ Seul un CHANGEMENT de valeur est appliqué : même position que la dernière fois
                // (le fil a défilé entre-temps) → un écart invisible la rend différente.
                nextY === prev.scrollY
                ? nextY - 0.01
                : nextY,
        })),
    }),
    [],
  );
  return (
    <ScrollY.Provider value={scrollY}>
      <View style={{ flex: 1, transform: [{ translateY: px }] }}>{children}</View>
    </ScrollY.Provider>
  );
});

function ThreadScrollView({ innerRef, ...props }: ScrollViewProps & { innerRef?: Ref<ScrollView> }) {
  const y = useContext(ScrollY);
  const contentOffset = useMemo(() => (y === undefined ? undefined : { x: 0, y }), [y]);
  return <ScrollView {...props} ref={innerRef} contentOffset={contentOffset} />;
}

/**
 * À passer à la liste (`renderScrollComponent`). ⚠️ La position voyage en PROPRIÉTÉ et non par un
 * ordre `scrollTo` : un ordre est exécuté à part, parfois une image après le décalage (mesuré).
 * ⚠️ Fonction de module : une nouvelle identité ferait remonter toute la liste.
 */
export const renderThreadScroll = ({ ref, ...props }: ScrollViewProps & { ref?: Ref<ScrollView> }) => (
  <ThreadScrollView {...props} innerRef={ref} />
);
