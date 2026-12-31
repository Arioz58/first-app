import { useFocusEffect } from 'expo-router';
import { Badge, Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { AndroidSoftInputModes, KeyboardController } from 'react-native-keyboard-controller';
import { usePendingFriendRequests } from '../../lib/friendRequests';
import { useThemeColors } from '../../lib/theme';
import { useUnreadMessages } from '../../lib/unreadMessages';
import '../../lib/i18n';

// Icônes Solar en style Bold (plein), exportées en images : la barre native
// n'accepte que des SF Symbols ou des images, pas un composant. Noir sur
// transparent — iOS les teinte lui-même (mode template), c'est donc la couleur
// qui distingue l'onglet actif. Fichiers dans assets/images/tabs (@2x/@3x),
// tirés de dialog, share-circle, users-group-rounded, phone et user-circle.
const TAB_ICONS = {
  chat: require('../../assets/images/tabs/chat.png'),
  updates: require('../../assets/images/tabs/updates.png'),
  contacts: require('../../assets/images/tabs/contacts.png'),
  calls: require('../../assets/images/tabs/calls.png'),
  profile: require('../../assets/images/tabs/profile.png'),
};

/**
 * ⚠️ Android, app compilée : `react-native-screens` ne retrouve pas une image embarquée (il attend
 * un nom commençant par « _ », le nôtre commence par « assets_ ») et l'onglet reste SANS icône. On
 * la désigne donc par son nom de ressource. En développement, Metro sert l'image : `src` marche.
 * Renommer un fichier de `assets/images/tabs` = renommer ici.
 */
const tabIcon = (name: keyof typeof TAB_ICONS) =>
  Platform.OS === 'android' && !__DEV__
    ? { drawable: `assets_images_tabs_${name}` }
    : { src: TAB_ICONS[name] };

export default function TabLayout() {
  const { t } = useTranslation();
  const pendingRequests = usePendingFriendRequests();
  const unreadMessages = useUnreadMessages();
  const c = useThemeColors();

  // Android : le clavier passe PAR-DESSUS les onglets, comme sur iOS. Par défaut il rétrécit l'app, et la
  // barre d'onglets remontait juste au-dessus de lui. ⚠️ Le temps des onglets seulement : les autres
  // écrans (inscription, groupe…) comptent sur ce rétrécissement.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      KeyboardController.setInputMode(AndroidSoftInputModes.SOFT_INPUT_ADJUST_NOTHING);
      return () => KeyboardController.setDefaultMode();
    }, []),
  );
  // ⚠️ Android seulement : sans ces couleurs, la barre prend le mauve par défaut de Material. Sur
  // iOS, un `backgroundColor` remplacerait le verre de la barre système.
  const androidColors =
    Platform.OS === 'android'
      ? {
          backgroundColor: c.canvas,
          indicatorColor: c.line,
          iconColor: { default: c.muted, selected: c.nexa },
          rippleColor: c.line,
        }
      : {};

  return (
    <NativeTabs tintColor={Platform.OS === 'android' ? c.nexa : '#1E40AF'} {...androidColors}>
      <NativeTabs.Trigger name="index">
        <Label>{t('tabs.messages')}</Label>
        <Icon {...tabIcon('chat')} />
        {/* Même contrainte que le badge des demandes d'ami plus bas : le nombre, et
            l'élément n'est pas monté du tout tant qu'il n'y a rien à signaler. */}
        {unreadMessages > 0 && (
          <Badge>{unreadMessages > 99 ? '99+' : String(unreadMessages)}</Badge>
        )}
      </NativeTabs.Trigger>

      {/* Actus (stories + activité + communauté) — les stories vivent ici, plus
          dans l'onglet Messages (comme l'onglet « Actus » de WhatsApp). */}
      <NativeTabs.Trigger name="updates">
        <Label>{t('tabs.updates')}</Label>
        <Icon {...tabIcon('updates')} />
      </NativeTabs.Trigger>

      {/* La route reste `search` (fichier search.tsx) — seul le libellé change. */}
      <NativeTabs.Trigger name="search">
        <Label>{t('tabs.contacts')}</Label>
        <Icon {...tabIcon('contacts')} />
        {/* iOS affiche le badge comme du texte : on met le nombre, pas un point muet.
            `hidden` n'est pas honoré ici (le badge s'affichait avec « 0 ») → on ne
            monte carrément pas l'élément tant qu'il n'y a aucune demande. */}
        {pendingRequests > 0 && (
          <Badge>{pendingRequests > 99 ? '99+' : String(pendingRequests)}</Badge>
        )}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="saved">
        <Label>{t('tabs.calls')}</Label>
        <Icon {...tabIcon('calls')} />
      </NativeTabs.Trigger>

      {/* Onglet « Vous ». La photo de profil réelle n'est pas possible en icône :
          la tab bar native iOS rend les images en mode template (teintées) →
          une photo sortirait en silhouette unie. L'icône user-circle évoque
          un avatar. */}
      <NativeTabs.Trigger name="profile">
        <Label>{t('tabs.profile')}</Label>
        <Icon {...tabIcon('profile')} />
      </NativeTabs.Trigger>

    </NativeTabs>
  );
}
