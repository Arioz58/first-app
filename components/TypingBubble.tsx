import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { ROUND } from '../lib/radius';

/**
 * Bulle « en train d'écrire » en bas du fil (21/12/2026, idée reprise de
 * `liquid-glass-chat-ui`, réécrite sans dépendance). Complète le sous-titre de l'en-tête :
 * elle se voit là où l'on regarde, et dit QUI écrit dans un groupe.
 *
 * Trois points qui montent et s'éclaircissent l'un après l'autre. Mouvement en durées
 * fixes, aucun ressort (pas de rebond). « Réduire les animations » activé : points fixes.
 */
const DOT = 7;
const STEP = 320; // montée, puis descente
const STAGGER = 140; // décalage entre deux points

function Dot({ delay, color }: { delay: number; color: string }) {
  const t = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const ease = Easing.inOut(Easing.quad);
    t.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(1, { duration: STEP, easing: ease }),
          withTiming(0, { duration: STEP, easing: ease }),
          // Pause pour que la vague reparte du premier point, et non en continu.
          withTiming(0, { duration: STAGGER * 2 }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(t);
  }, [delay, reduced, t]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + 0.65 * t.value,
    transform: [{ translateY: -3 * t.value }],
  }));
  return (
    <Animated.View
      style={[{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: color }, style]}
    />
  );
}

export function TypingBubble({ name, dark }: { name?: string | null; dark: boolean }) {
  const dot = dark ? '#a1a1aa' : '#9ca3af';
  return (
    <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(140)} className="items-start mt-2.5">
      {/* En groupe seulement : qui écrit. En direct, l'en-tête le dit déjà. */}
      {name ? (
        <Text className="text-base text-gray-400 dark:text-zinc-500 mb-1 ml-1" numberOfLines={1}>
          {name}
        </Text>
      ) : null}
      <View
        accessibilityLabel={name ?? undefined}
        style={[
          ROUND.bubble,
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            height: 44,
            paddingHorizontal: 18,
            shadowColor: '#000',
            shadowOpacity: 0.06,
            shadowRadius: 1.5,
            shadowOffset: { width: 0, height: 1 },
            elevation: 1,
          },
        ]}
        className="bg-white dark:bg-zinc-900"
      >
        <Dot delay={0} color={dot} />
        <Dot delay={STAGGER} color={dot} />
        <Dot delay={STAGGER * 2} color={dot} />
      </View>
    </Animated.View>
  );
}
