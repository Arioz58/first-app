import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewToken,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { openPinCta, recordPinEvent, type SponsoredPin } from '../lib/sponsored';

/**
 * Rangée de pins sponsorisés dans la liste des discussions (Mois 5, 21/12/2026).
 * Une ligne PLEINE LARGEUR, sans cadre, de la hauteur d'une conversation (demande de Berke :
 * ne pas repousser les contacts plus bas) : vignette carrée, titre + étiquette « Sponsorisé »,
 * entreprise · texte, bouton à droite. Plusieurs pins = pages qui défilent à l'horizontale,
 * points posés dans la marge basse.
 * ⚠️ L'aperçu du tableau de bord (`nexa-admin/src/components/PinPreview.tsx`) reproduit cette
 * ligne : les garder en accord.
 *
 * Statistiques : un affichage est compté pour une page visible à moitié au moins, et SEULEMENT
 * quand la rangée elle-même est à l'écran (`onScreen`, fourni par la liste des discussions).
 */
const THUMB = 56; // = avatar d'une ligne de conversation

export const SponsoredCarousel = memo(function SponsoredCarousel({
  pins,
  onScreen,
}: {
  pins: SponsoredPin[];
  onScreen: boolean;
}) {
  const { width } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const visibleIds = useRef<string[]>([]);
  const onScreenRef = useRef(onScreen);

  const flush = useCallback(() => {
    if (!onScreenRef.current) return;
    for (const id of visibleIds.current) recordPinEvent(id, 'view', 'list');
  }, []);

  useEffect(() => {
    onScreenRef.current = onScreen;
    flush();
  }, [onScreen, flush]);

  // ⚠️ Rappel STABLE exigé par FlatList (le changer après le montage lève une erreur).
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    visibleIds.current = viewableItems.map((v) => (v.item as SponsoredPin).id);
    flush();
  }).current;

  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setPage(Math.round(e.nativeEvent.contentOffset.x / width));

  return (
    <View className="border-b border-blue-100 dark:border-blue-950 bg-blue-50 dark:bg-blue-950/40">
      <FlatList
        horizontal
        pagingEnabled
        data={pins}
        keyExtractor={(p) => p.id}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
        onViewableItemsChanged={onViewable}
        onMomentumScrollEnd={onScrollEnd}
        renderItem={({ item }) => <PinRow pin={item} width={width} />}
      />
      {pins.length > 1 ? (
        // Posés SUR la ligne (marge basse) : la rangée garde la hauteur d'une conversation.
        <View className="absolute bottom-1.5 left-0 right-0 flex-row justify-center" pointerEvents="none">
          {pins.map((p, i) => (
            <View
              key={p.id}
              className={`mx-0.5 h-1.5 rounded-full ${i === page ? 'w-3 bg-nexa' : 'w-1.5 bg-blue-200 dark:bg-blue-900'}`}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
});

function PinRow({ pin, width }: { pin: SponsoredPin; width: number }) {
  const router = useRouter();
  const { t } = useTranslation();
  const open = () => openPinCta(pin, 'list', router, t);
  return (
    <TouchableOpacity
      activeOpacity={pin.cta ? 0.7 : 1}
      disabled={!pin.cta}
      onPress={open}
      style={{ width }}
      className="flex-row items-center px-4 py-3.5"
    >
      {/* Cadre en dégradé bleu, le même que l'anneau des stories. */}
      <LinearGradient
        colors={['#60A5FA', '#1E40AF', '#1E3A8A']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ width: THUMB, height: THUMB, borderRadius: 14, padding: 2.5 }}
      >
        <Image source={{ uri: pin.imageUrl }} style={{ flex: 1, borderRadius: 11.5 }} className="bg-gray-100 dark:bg-zinc-800" />
      </LinearGradient>
      <View className="flex-1 ml-3.5">
        <View className="flex-row items-center">
          <Text className="font-bold text-nexa dark:text-blue-300 flex-shrink" numberOfLines={1}>
            {pin.title}
          </Text>
          <View className="shrink-0 rounded px-1.5 py-0.5 bg-nexa" style={{ marginLeft: 6 }}>
            <Text className="text-xs font-semibold text-white">{t('sponsored.label')}</Text>
          </View>
        </View>
        <Text className="text-base text-gray-600 dark:text-zinc-300" numberOfLines={1}>
          {pin.body ? `${pin.sponsorName} · ${pin.body}` : pin.sponsorName}
        </Text>
      </View>
      {pin.cta ? (
        <View className="ml-2 rounded-full bg-nexa px-3 py-1.5 max-w-[110px]">
          <Text className="text-sm font-semibold text-white" numberOfLines={1}>
            {pin.cta.label || t('sponsored.cta_default')}
          </Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}
