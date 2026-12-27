import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './Icon';

export type PhotoOrigin = { x: number; y: number; size: number };

const DURATION = 260;
const EASING = Easing.out(Easing.cubic);
/** Distance (ou élan) au-delà de laquelle relâcher la photo la ferme. */
const DISMISS_DISTANCE = 110;
const DISMISS_VELOCITY = 900;

/**
 * MA photo de profil en plein écran (27/12) : elle s'agrandit depuis l'avatar et y retourne.
 * « Changer » et « Supprimer » vivent ici, et non plus dans un menu qui s'ouvrait sans montrer la
 * photo. Se ferme par la croix, un appui à côté, le bouton retour, ou en glissant la photo.
 */
export function ProfilePhotoViewer({
  uri,
  origin,
  busy,
  onChange,
  onRemove,
  onClose,
}: {
  uri: string | null | undefined;
  /** Place de l'avatar à l'écran ; `null` = fermée. */
  origin: PhotoOrigin | null;
  busy: boolean;
  onChange: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const open = !!origin && !!uri;

  const progress = useSharedValue(0); // 0 = posée sur l'avatar, 1 = plein écran
  const drag = useSharedValue(0);

  useEffect(() => {
    if (!open) return;
    drag.value = 0;
    progress.value = 0;
    progress.value = withTiming(1, { duration: reduced ? 0 : DURATION, easing: EASING });
  }, [open, reduced, progress, drag]);

  const close = () => {
    const timing = { duration: reduced ? 0 : DURATION, easing: EASING };
    drag.value = withTiming(0, timing);
    progress.value = withTiming(0, timing, (done) => {
      if (done) runOnJS(onClose)();
    });
  };

  // De l'avatar (petit, rond) au carré pleine largeur centré : translation et échelle seulement.
  const from = origin ?? { x: 0, y: 0, size: width };
  const tx = from.x + from.size / 2 - width / 2;
  const ty = from.y + from.size / 2 - height / 2;
  const ratio = from.size / width;

  const photoStyle = useAnimatedStyle(() => ({
    borderRadius: interpolate(progress.value, [0, 1], [width / 2, 0]),
    transform: [
      { translateX: interpolate(progress.value, [0, 1], [tx, 0]) },
      { translateY: interpolate(progress.value, [0, 1], [ty, 0]) + drag.value },
      { scale: interpolate(progress.value, [0, 1], [ratio, 1]) },
    ],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value * interpolate(Math.abs(drag.value), [0, height / 2], [1, 0.3], 'clamp'),
  }));
  const chromeStyle = useAnimatedStyle(() => ({
    opacity:
      interpolate(progress.value, [0.6, 1], [0, 1], 'clamp') *
      interpolate(Math.abs(drag.value), [0, 80], [1, 0], 'clamp'),
  }));

  const pan = Gesture.Pan()
    .enabled(!busy)
    .activeOffsetY([-14, 14])
    .onUpdate((e) => {
      drag.value = e.translationY;
    })
    .onEnd((e) => {
      if (Math.abs(e.translationY) > DISMISS_DISTANCE || Math.abs(e.velocityY) > DISMISS_VELOCITY) {
        runOnJS(close)();
      } else {
        drag.value = withTiming(0, { duration: 180, easing: EASING });
      }
    });

  const action = (icon: IconName, label: string, onPress: () => void, danger = false) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={busy}
      className="flex-1 items-center py-2"
      style={{ opacity: busy ? 0.4 : 1 }}
    >
      <Icon name={icon} size={24} color={danger ? '#F87171' : '#fff'} />
      <Text
        className={`text-sm font-medium mt-1.5 text-center ${danger ? 'text-red-400' : 'text-white'}`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={close}>
      {/* ⚠️ Un `Modal` sort de l'arbre natif de l'app : sans cette racine, aucun geste sur Android. */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, backdropStyle]} />
        <GestureDetector gesture={pan}>
          <View style={StyleSheet.absoluteFill} collapsable={false}>
            <TouchableOpacity
              activeOpacity={1}
              onPress={close}
              style={StyleSheet.absoluteFill}
              accessible={false}
            />
            <Animated.View
              style={[
                {
                  position: 'absolute',
                  left: 0,
                  top: (height - width) / 2,
                  width,
                  height: width,
                  overflow: 'hidden',
                  backgroundColor: '#18181B',
                },
                photoStyle,
              ]}
            >
              {uri ? (
                <Image
                  source={{ uri }}
                  style={{ width: '100%', height: '100%' }}
                  accessibilityLabel={t('profile_photo.title')}
                />
              ) : null}
              {busy ? (
                <View className="absolute inset-0 items-center justify-center bg-black/40">
                  <ActivityIndicator size="large" color="#fff" />
                </View>
              ) : null}
            </Animated.View>
          </View>
        </GestureDetector>

        <Animated.View
          pointerEvents="box-none"
          style={[{ position: 'absolute', top: insets.top + 6, left: 0, right: 0 }, chromeStyle]}
        >
          <View className="flex-row items-center px-3">
            <TouchableOpacity
              onPress={close}
              className="w-11 h-11 rounded-full bg-white/15 items-center justify-center"
              accessibilityRole="button"
              accessibilityLabel={t('profile_photo.close')}
            >
              <Icon name="close" size={24} color="#fff" />
            </TouchableOpacity>
            <Text className="flex-1 text-center text-white text-lg font-semibold mr-11">
              {t('profile_photo.title')}
            </Text>
          </View>
        </Animated.View>

        <Animated.View
          pointerEvents="box-none"
          style={[
            { position: 'absolute', bottom: Math.max(insets.bottom, 16) + 8, left: 0, right: 0 },
            chromeStyle,
          ]}
        >
          <View className="flex-row px-8">
            {action('camera', t('change_photo'), onChange)}
            {action('trash', t('remove_photo'), onRemove, true)}
          </View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}
