import { ReactNode, useEffect, useRef, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { ROUND } from "../lib/radius";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useKeyboardContext } from "react-native-keyboard-controller";
import { darkenStatusBar } from "../lib/darkStatusBar";
import { claimRecede, releaseRecede, sheetRecede } from "../lib/sheetRecede";

// Ressort partagé de tous les drawers de l'app (identique au « Vu par » des stories).
export const SHEET_SPRING = {
  damping: 24,
  stiffness: 220,
  mass: 0.7,
  overshootClamping: true,
};

// Proportion de glissement vers le bas au-delà de laquelle on ferme au relâcher.
const CLOSE_RATIO = 0.3;
const HIDDEN = 1000; // valeur de repli avant mesure (hors écran)

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Hauteur fixe (ex. liste scrollable). Si absente, la feuille épouse son contenu. */
  height?: number;
  /** Opacité max du backdrop noir (défaut 0.55 ; baisser pour laisser voir le contenu derrière). */
  backdropOpacity?: number;
  /**
   * Appelé une fois la feuille refermée ET le Modal démonté. À utiliser pour enchaîner sur
   * autre chose qui présente un écran (picker natif, autre Modal) : le faire depuis
   * `onClose` revient à présenter par-dessus une feuille encore en cours de fermeture, ce
   * qui laisse un modal fantôme qui capte les touches et fige l'app.
   */
  onClosed?: () => void;
  /**
   * La feuille remonte au-dessus du clavier (champ de saisie dedans). Opt-in : les feuilles
   * existantes ne bougent pas. Position du clavier lue nativement image par image, comme le chat.
   */
  avoidKeyboard?: boolean;
  children: ReactNode;
};

/**
 * Bottom-sheet drawer réutilisable : glisse depuis le bas avec le ressort SHEET_SPRING,
 * drag-to-dismiss sur la poignée, backdrop en fondu synchronisé, fermeture au tap.
 * Animation d'entrée/sortie pilotée par `visible` (démontage différé après l'anim).
 */
export default function BottomSheet({
  visible,
  onClose,
  height,
  backdropOpacity = 0.55,
  onClosed,
  avoidKeyboard = false,
  children,
}: Props) {
  // ⚠️ Pas `useReanimatedKeyboardAnimation` : mêmes valeurs, mais il change le mode clavier d'Android pour
  // toute l'app, et la barre d'onglets remontait au-dessus du clavier (voir `(tabs)/_layout.tsx`).
  const keyboard = useKeyboardContext().reanimated;
  const [rendered, setRendered] = useState(false);
  const renderedRef = useRef(false);
  const opened = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const failsafeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sheetY = useSharedValue(height ?? HIDDEN);
  const sheetH = useSharedValue(height ?? HIDDEN);
  // Drapeau en shared value et non en ref : il est lu depuis un worklet, où lire un
  // `.current` renvoie une valeur figée (cf. la note worklets du CLAUDE.md).
  const drivesRecede = useSharedValue(false);
  const droveRecede = useRef(false);

  const setRenderedSync = (v: boolean) => {
    renderedRef.current = v;
    setRendered(v);
  };

  // Prise et restitution du pilotage du recul. Idempotentes : rouvrir pendant une fermeture
  // ne doit pas réserver deux fois, sans quoi le compteur ne redescendrait jamais à zéro et
  // toutes les feuilles suivantes se croiraient imbriquées.
  const claimedRef = useRef(false);
  const restoreBarRef = useRef<(() => void) | null>(null);
  const claimRecedeOnce = () => {
    if (claimedRef.current) return;
    claimedRef.current = true;
    // L'écran recule sur un fond noir : l'heure passe en blanc.
    restoreBarRef.current = darkenStatusBar();
    droveRecede.current = claimRecede();
    drivesRecede.value = droveRecede.current;
  };
  const releaseRecedeOnce = () => {
    if (!claimedRef.current) return;
    claimedRef.current = false;
    restoreBarRef.current?.();
    restoreBarRef.current = null;
    drivesRecede.value = false;
    releaseRecede(droveRecede.current);
    droveRecede.current = false;
  };

  // Démontage effectif : purge le filet de sécurité et prévient l'appelant. Garde sur
  // `visibleRef` car une réouverture pendant la fermeture doit annuler ce démontage.
  const finishClose = () => {
    if (visibleRef.current) return;
    if (failsafeRef.current) {
      clearTimeout(failsafeRef.current);
      failsafeRef.current = null;
    }
    if (!renderedRef.current) return; // déjà démonté (par le ressort ou par le filet)
    setRenderedSync(false);
    releaseRecedeOnce();
    onClosedRef.current?.();
  };

  useEffect(() => {
    if (visible) {
      opened.current = false;
      sheetY.value = sheetH.value; // caché en attendant la mesure / l'anim
      claimRecedeOnce();
      setRenderedSync(true);
      if (height) {
        // hauteur connue → on anime tout de suite
        opened.current = true;
        sheetY.value = withSpring(0, SHEET_SPRING);
      }
      // sinon : onLayout déclenchera l'ouverture une fois le contenu mesuré
    } else if (renderedRef.current) {
      // fermeture (depuis n'importe quelle position) puis démontage
      sheetY.value = withSpring(sheetH.value, SHEET_SPRING, (finished) => {
        if (finished) runOnJS(finishClose)();
      });
      // Filet : si le ressort est interrompu, son callback arrive avec finished=false et
      // le Modal resterait monté — backdrop invisible mais capteur de touches, donc app
      // figée. On force alors le démontage.
      if (failsafeRef.current) clearTimeout(failsafeRef.current);
      failsafeRef.current = setTimeout(finishClose, 600);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(
    () => () => {
      if (failsafeRef.current) clearTimeout(failsafeRef.current);
      // Démontage brutal (navigation pendant l'ouverture) : sans ça, l'écran resterait
      // reculé pour de bon, et le compteur bloqué.
      releaseRecedeOnce();
    },
    // Nettoyage de démontage : il ne doit tourner qu'une fois. `releaseRecedeOnce` ne lit
    // que des refs et des shared values, le relancer à chaque rendu n'apporterait rien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Mesure la hauteur réelle (mode auto) et lance l'ouverture au premier layout.
  const onLayout = (e: { nativeEvent: { layout: { height: number } } }) => {
    const h = e.nativeEvent.layout.height;
    sheetH.value = h;
    if (visible && !opened.current) {
      opened.current = true;
      sheetY.value = h;
      sheetY.value = withSpring(0, SHEET_SPRING);
    }
  };

  const sheetStyle = useAnimatedStyle(() => ({
    // `keyboard.height` est NÉGATIF clavier ouvert : la feuille monte d'autant.
    transform: [{ translateY: sheetY.value + (avoidKeyboard ? keyboard.height.value : 0) }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - sheetY.value / sheetH.value) * backdropOpacity,
  }));

  // Publie l'avancement de la feuille pour l'écran du dessous. Même source que le backdrop,
  // donc le recul suit le doigt pendant le glissement de fermeture au lieu de se contenter
  // d'un aller-retour à l'ouverture.
  useAnimatedReaction(
    () =>
      drivesRecede.value && sheetH.value > 0
        ? Math.max(0, Math.min(1, 1 - sheetY.value / sheetH.value))
        : null,
    (progress) => {
      if (progress !== null) sheetRecede.value = progress;
    },
  );

  // Drag sur la poignée : suit le doigt vers le bas, aimantation fermé/ouvert au relâcher.
  const pan = Gesture.Pan()
    .onUpdate((e) => {
      sheetY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      const shouldClose =
        e.velocityY > 300 || sheetY.value > sheetH.value * CLOSE_RATIO;
      if (shouldClose) {
        runOnJS(onClose)();
      } else {
        sheetY.value = withSpring(0, SHEET_SPRING);
      }
    });

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View className="flex-1 justify-end">
          <AnimatedPressable
            className="absolute inset-0 bg-black"
            style={backdropStyle}
            onPress={onClose}
          />
          <Animated.View
            onLayout={height ? undefined : onLayout}
            style={[ROUND.sheet, height ? { height } : null, sheetStyle]}
            className="absolute left-0 right-0 bottom-0 bg-white dark:bg-zinc-900"
          >
            <GestureDetector gesture={pan}>
              <View className="pt-3 pb-1">
                <View className="w-10 h-1 rounded-full bg-gray-300 self-center" />
              </View>
            </GestureDetector>
            {height ? <View style={{ flex: 1 }}>{children}</View> : children}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
