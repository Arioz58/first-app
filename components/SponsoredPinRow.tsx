import { memo, useEffect } from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LinearGradient } from 'expo-linear-gradient';
import { openPinCta, recordPinEvent, type SponsoredPin } from '../lib/sponsored';

/**
 * Le pin sponsorisé de la liste des discussions (Mois 5, 21/12/2026).
 * Une ligne PLEINE LARGEUR, sans cadre, de la hauteur d'une conversation (demande de Berke :
 * ne pas repousser les contacts plus bas) : vignette carrée, étiquette « Sponsorisé » au-dessus du titre,
 * entreprise · texte, bouton à droite.
 * ⚠️ UN SEUL pin, jamais une rangée à faire défiler (27/12) : elle avantageait le premier. Le
 * serveur les fait passer à tour de rôle.
 * ⚠️ L'aperçu du tableau de bord (`nexa-admin/src/components/PinPreview.tsx`) reproduit cette
 * ligne : les garder en accord.
 *
 * L'affichage n'est compté que si la ligne est vraiment à l'écran (`onScreen`, fourni par la
 * liste des discussions) : il alimente les statistiques ET fait avancer le tour de rôle.
 */
const THUMB = 56; // = avatar d'une ligne de conversation

export const SponsoredPinRow = memo(function SponsoredPinRow({
  pin,
  onScreen,
}: {
  pin: SponsoredPin;
  onScreen: boolean;
}) {
  const router = useRouter();
  const { t } = useTranslation();
  useEffect(() => {
    if (onScreen) recordPinEvent(pin.id, 'view', 'list');
  }, [onScreen, pin]);

  const open = () => openPinCta(pin, 'list', router, t);
  return (
    <TouchableOpacity
      activeOpacity={pin.cta ? 0.7 : 1}
      disabled={!pin.cta}
      onPress={open}
      className="flex-row items-center px-4 py-3.5 border-b border-blue-100 dark:border-blue-950 bg-blue-50 dark:bg-blue-950/40"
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
        <View className="self-start rounded px-1.5 bg-nexa mb-0.5">
          <Text className="font-semibold text-white" style={{ fontSize: 11, lineHeight: 15 }}>{t('sponsored.label')}</Text>
        </View>
        <Text className="font-bold text-nexa dark:text-blue-300" numberOfLines={1}>
          {pin.title}
        </Text>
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
});
