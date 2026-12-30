import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, StatusBar, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Icon } from '../../components/Icon';
import { cachedPin, loadStoryPins, openPinCta, recordPinEvent, type SponsoredPin } from '../../lib/sponsored';

/**
 * Story SPONSORISÉE (Mois 5, 21/12/2026), ouverte depuis la barre des stories. Image entière sur
 * un fond flouté d'elle-même (toute proportion d'image tient), nom de l'entreprise marqué
 * « Sponsorisé », titre, texte et bouton en bas. Se ferme seule au bout de `DURATION`, ou au toucher.
 * ⚠️ L'aperçu du tableau de bord (`PinStoryPreview`) reproduit cet écran : les garder en accord.
 */
const DURATION = 7000;

export default function SponsoredStory() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [pin, setPin] = useState<SponsoredPin | null>(() => cachedPin(id));
  const progress = useSharedValue(0);

  // Ouvert sans passer par la barre (rare) : on recharge la liste des stories sponsorisées.
  useEffect(() => {
    if (pin) return;
    loadStoryPins().then((pins) => {
      const found = pins.find((p) => p.id === id);
      if (found) setPin(found);
      else router.back();
    });
  }, [id, pin, router]);

  useEffect(() => {
    if (!pin) return;
    recordPinEvent(pin.id, 'view', 'stories');
    const close = () => router.canGoBack() && router.back();
    progress.value = withTiming(1, { duration: DURATION, easing: Easing.linear }, (done) => {
      if (done) runOnJS(close)();
    });
  }, [pin, progress, router]);

  const bar = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));

  if (!pin) return <View className="flex-1 bg-black" />;

  return (
    <Pressable className="flex-1 bg-black" onPress={() => router.back()}>
      {/* Android : sombre sur l'image, l'heure y était illisible (masquée aussi dans les stories). */}
      {Platform.OS === 'android' && <StatusBar hidden />}
      <Image source={{ uri: pin.imageUrl }} blurRadius={30} style={{ position: 'absolute', inset: 0, opacity: 0.6 }} resizeMode="cover" />
      <Image source={{ uri: pin.imageUrl }} style={{ position: 'absolute', inset: 0 }} resizeMode="contain" />

      <View style={{ paddingTop: insets.top + 8 }} className="px-3">
        <View className="h-[3px] rounded-full bg-white/40 overflow-hidden">
          <Animated.View style={bar} className="h-full bg-white" />
        </View>
        <View className="flex-row items-center mt-3">
          <Image source={{ uri: pin.imageUrl }} className="w-9 h-9 rounded-full bg-white/20" />
          <View className="flex-1 ml-2.5">
            <Text className="text-white font-semibold text-base" numberOfLines={1}>
              {pin.sponsorName}
            </Text>
            <Text className="text-white/80 text-xs">{t('sponsored.label')}</Text>
          </View>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12} accessibilityLabel={t('sponsored.close')}>
            <Icon name="close" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0.85)']}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 60, paddingBottom: insets.bottom + 20, paddingHorizontal: 20 }}
      >
        <Text className="text-white text-2xl font-bold">{pin.title}</Text>
        {pin.body ? <Text className="text-white/90 text-base mt-1">{pin.body}</Text> : null}
        {pin.cta ? (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              router.back();
              openPinCta(pin, 'stories', router, t);
            }}
            className="mt-4 rounded-2xl bg-white py-3.5 items-center"
          >
            <Text className="text-gray-900 font-semibold text-base">{pin.cta.label || t('sponsored.cta_default')}</Text>
          </TouchableOpacity>
        ) : null}
      </LinearGradient>
    </Pressable>
  );
}
