import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Icon } from './Icon';
import { FLOATING_SHADOW } from './GlassSurface';

/**
 * Bouton principal de la zone de saisie (21/12/2026) : micro quand le champ est vide, envoi
 * dès qu'il y a quelque chose à envoyer. Idée reprise de `liquid-glass-chat-ui`, sans
 * dépendance : les deux icônes se croisent (fondu + échelle) au lieu de se remplacer d'un
 * coup, et le bouton s'enfonce brièvement à l'envoi.
 *
 * Durées fixes, aucun ressort (pas de rebond). « Réduire les animations » : bascule sèche.
 * Le retour haptique de l'envoi reste dans `sendMessage` (il part aussi par la touche
 * « Envoyer » du clavier).
 */
const SIZE = 44;
const EASE = Easing.out(Easing.cubic);

export function SendMicButton({
  canSend,
  onSend,
  onMic,
}: {
  canSend: boolean;
  onSend: () => void;
  onMic: () => void;
}) {
  const reduced = useReducedMotion();
  const mode = useSharedValue(canSend ? 1 : 0); // 0 = micro, 1 = envoi
  const press = useSharedValue(1);

  useEffect(() => {
    mode.value = reduced ? (canSend ? 1 : 0) : withTiming(canSend ? 1 : 0, { duration: 180, easing: EASE });
  }, [canSend, reduced, mode]);

  const sendStyle = useAnimatedStyle(() => ({
    opacity: mode.value,
    transform: [{ scale: 0.6 + 0.4 * mode.value }, { rotate: `${-35 * (1 - mode.value)}deg` }],
  }));
  const micStyle = useAnimatedStyle(() => ({
    opacity: 1 - mode.value,
    transform: [{ scale: 1 - 0.4 * mode.value }],
  }));
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));

  const handlePress = () => {
    if (canSend) {
      if (!reduced) {
        press.value = withSequence(
          withTiming(0.86, { duration: 70 }),
          withTiming(1, { duration: 160, easing: EASE }),
        );
      }
      onSend();
    } else {
      onMic();
    }
  };

  return (
    <Pressable onPress={handlePress} hitSlop={4}>
      <Animated.View
        className="bg-nexa rounded-full items-center justify-center"
        style={[{ width: SIZE, height: SIZE }, FLOATING_SHADOW, pressStyle]}
      >
        <View pointerEvents="none" style={{ position: 'absolute' }}>
          <Animated.View style={micStyle}>
            <Icon name="mic" size={22} color="white" />
          </Animated.View>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute' }}>
          <Animated.View style={sendStyle}>
            <Icon name="send" size={20} color="white" />
          </Animated.View>
        </View>
      </Animated.View>
    </Pressable>
  );
}
