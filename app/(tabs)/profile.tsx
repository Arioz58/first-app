import { Icon, type IconName } from '../../components/Icon';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import * as ExpoLinking from 'expo-linking';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { askGallery } from '../../lib/gallery';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import BottomSheet from '../../components/BottomSheet';
import { ProfilePhotoViewer, type PhotoOrigin } from '../../components/ProfilePhotoViewer';
import QrCode from '../../components/QrCode';
import { toUploadableImage } from '../../lib/upload';
import { fetchMyPoints } from '../../lib/points';
import { MyPointsSheet } from '../../components/PointsSheets';
import { PRIVACY_URL, TERMS_URL } from '../../lib/config';
import { apiRequest } from '../../lib/api';
import { signOut } from '../../lib/signOut';
import { ROUND } from '../../lib/radius';
import { SWITCH_THUMB, TAB_BAR_CLEARANCE } from '../../lib/layout';
import { setSoundsEnabled, useSoundsEnabled } from '../../lib/sounds';
import {
  NOTIFICATION_SOUNDS,
  notificationSoundName,
  previewNotificationSound,
  setNotificationSound,
  useNotificationSound,
  type NotificationSoundId,
} from '../../lib/notificationSounds';
import { SUPPORTED_LANGUAGES, setAppLanguage } from '../../lib/i18n';
import { requestContactsSegment } from '../../lib/tabsNav';
import {
  clearCity,
  detectAndSaveCity,
  formatLocation,
  type ProfileLocation,
} from '../../lib/location';
import { getThemePref, setThemePref, useThemeColors, type ThemePref } from '../../lib/theme';
import { measureOnScreen } from '../../lib/measure';

/**
 * Version affichée, suivie du début de l'identifiant de la MISE À JOUR à distance en service
 * (`expo-updates`, 29/10) : « 1.0.0 · 3f2a9c1b ». C'est ce qui permet de savoir, sur le
 * téléphone de quelqu'un, si une correction publiée y est déjà arrivée. Rien en
 * développement ni sur le code embarqué dans le build (`isEmbeddedLaunch`).
 */
const APP_VERSION = [
  Constants.expoConfig?.version ?? '1.0.0',
  !Updates.isEmbeddedLaunch && Updates.updateId ? Updates.updateId.slice(0, 8) : null,
]
  .filter(Boolean)
  .join(' · ');

const CARD_SHADOW = {
  shadowColor: '#000',
  shadowOpacity: 0.05,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
};

type User = {
  id: string;
  name: string;
  phone: string;
  photoUrl: string | null;
  privacyConsent: boolean;
  language: string;
  profile: {
    bio: string | null;
    city?: string | null;
    country?: string | null;
    locationEnabled?: boolean;
  } | null;
};
type Stats = { friends: number; groups: number; stories: number };

// --- Sous-composants ---
function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View className="mt-5">
      {title ? (
        <Text className="text-xs font-semibold text-gray-400 dark:text-zinc-500 uppercase px-6 pb-2">
          {title}
        </Text>
      ) : null}
      <View className="bg-white dark:bg-zinc-900 mx-4 overflow-hidden" style={[CARD_SHADOW, ROUND.bubble]}>
        {children}
      </View>
    </View>
  );
}

function SettingRow({
  icon,
  label,
  value,
  onPress,
  danger,
  last,
  toggle,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
  /**
   * ⚠️ Un interrupteur REMPLACE la valeur et le chevron : une ligne qui porterait les deux
   * annoncerait deux commandes pour un seul réglage, et l'on ne saurait plus laquelle agit.
   */
  toggle?: { value: boolean; onChange: (v: boolean) => void };
}) {
  const c = useThemeColors();
  return (
    <TouchableOpacity
      className={`flex-row items-center px-4 py-3.5 ${last ? '' : 'border-b border-gray-50 dark:border-zinc-800'}`}
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.6}
    >
      <View
        className={`w-9 h-9 rounded-full items-center justify-center ${danger ? 'bg-red-50 dark:bg-red-950' : 'bg-blue-50 dark:bg-blue-950'}`}
      >
        <Icon name={icon} size={20} color={danger ? '#EF4444' : c.nexa} />
      </View>
      <Text
        className={`ml-3.5 flex-1 text-lg ${danger ? 'text-red-500 font-semibold' : 'text-gray-900 dark:text-zinc-100'}`}
      >
        {label}
      </Text>
      {toggle ? (
        <Switch
          value={toggle.value}
          onValueChange={toggle.onChange}
          trackColor={{ true: c.nexa }}
          thumbColor={SWITCH_THUMB}
        />
      ) : (
        <>
          {value ? <Text className="text-gray-400 dark:text-zinc-500 mr-1">{value}</Text> : null}
          {onPress && !danger ? (
            <Icon name="chevron-forward" size={18} color={c.faint} />
          ) : null}
        </>
      )}
    </TouchableOpacity>
  );
}

// Texte de la licence des icônes Solar, ouvert depuis « À propos ».
const ICONS_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';

// Treize choix : la liste défile dans une feuille de hauteur fixe (comme `CountryPicker`).
const SOUND_SHEET_HEIGHT = Math.round(Dimensions.get('window').height * 0.75);

export default function ProfileScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const c = useThemeColors();
  const [user, setUser] = useState<User | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [points, setPoints] = useState<number | null>(null); // Nexa Points, total à vie
  const [pointsOpen, setPointsOpen] = useState(false); // tiroir « Mes points »
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const soundsOn = useSoundsEnabled();

  const [editModal, setEditModal] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [nameError, setNameError] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [myLocation, setMyLocation] = useState<ProfileLocation | null>(null);
  const [locating, setLocating] = useState(false);

  const [langVisible, setLangVisible] = useState(false);
  const [themeVisible, setThemeVisible] = useState(false);
  const [soundVisible, setSoundVisible] = useState(false);
  const notifSound = useNotificationSound();
  const [qrVisible, setQrVisible] = useState(false);
  const [aboutVisible, setAboutVisible] = useState(false);
  const [themePref, setThemePrefState] = useState<ThemePref>('system');

  /**
   * Chargement du profil.
   *
   * ⚠️ UN ÉCHEC NE DOIT PLUS ÊTRE SILENCIEUX (corrigé le 11/09, sur capture du client).
   * Les deux appels avaient un `.catch(() => {})` et l'écran retombait sur ses valeurs par
   * défaut : avatar « ? », nom vide, 0 ami / 0 groupe / 0 story, et surtout « Consentement non
   * accordé » — alors qu'on ne savait rien du tout. L'écran n'affirmait pas « je n'ai pas pu
   * charger », il affirmait des FAITS FAUX sur le compte.
   */
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    apiRequest<User>('/users/me')
      .then((me) => {
        setUser(me);
        setFailed(false);
        if (me.profile?.city) {
          setMyLocation({ city: me.profile.city, country: me.profile.country ?? null });
        }
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
    apiRequest<Stats>('/users/me/stats').then(setStats).catch(() => {});
    fetchMyPoints().then((p) => setPoints(p.total)).catch(() => {});
  }, []);

  /**
   * ⚠️ AU FOCUS, et non une seule fois au montage. C'est la cause du profil vide signalé par
   * le client : l'effet était en `[]`, donc si le tout premier chargement échouait — réseau
   * mobile capricieux, serveur endormi, jeton en cours de renouvellement — rien ne le
   * rejouait JAMAIS. Revenir sur l'onglet ne changeait rien, il fallait relancer
   * l'application. Les trois autres onglets se rechargeaient déjà ainsi ; celui-ci était le
   * seul à ne pas le faire.
   */
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  useEffect(() => {
    getThemePref().then(setThemePrefState);
  }, []);

  /**
   * Relève la ville, ou propose de la retirer si elle est déjà renseignée.
   *
   * Volontairement manuel : la position n'est lue qu'au moment où l'utilisateur le demande,
   * jamais en tâche de fond.
   */
  const handleLocation = () => {
    const detect = async () => {
      setLocating(true);
      const result = await detectAndSaveCity();
      setLocating(false);
      if (result.ok) return setMyLocation(result.location);

      // Refus définitif : le dialogue système ne reviendra plus, seul un détour par les
      // réglages débloque la situation — autant y emmener l'utilisateur.
      if (result.reason === 'denied' && !result.canAskAgain) {
        return Alert.alert(t('location.error_title'), t('location.denied'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('location.open_settings'), onPress: () => Linking.openSettings() },
        ]);
      }
      Alert.alert(
        t('location.error_title'),
        t(result.reason === 'denied' ? 'location.denied' : 'location.unavailable'),
      );
    };

    if (!myLocation) return detect();
    Alert.alert(formatLocation(myLocation), '', [
      { text: t('location.refresh'), onPress: detect },
      {
        text: t('location.remove'),
        style: 'destructive',
        onPress: () => {
          setMyLocation(null);
          clearCity().catch(() => {});
        },
      },
      { text: t('cancel'), style: 'cancel' },
    ]);
  };

  const handleLogout = () => {
    Alert.alert(t('logout_confirm_title'), t('logout_confirm_message'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('logout'),
        style: 'destructive',
        onPress: async () => {
          await signOut(false);
          router.replace('/(auth)/welcome');
        },
      },
    ]);
  };

  const handleChangePhoto = async () => {
    const perm = await askGallery();
    if (!perm.granted) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    setUploading(true);
    try {
      /**
       * ⚠️ Re-encodée en vrai JPEG : une photo d'iPhone est en HEIC, qu'AUCUN navigateur ne
       * décode. Déclarer `image/jpeg` sans convertir donnait un avatar invisible sur le
       * client web — et un avatar cassé se remarque plus qu'une image de conversation.
       */
      const src = await toUploadableImage(asset.uri);
      const { uploadUrl, publicUrl } = await apiRequest<{ uploadUrl: string; publicUrl: string }>(
        '/upload/presigned-url',
        { method: 'POST', body: { contentType: src.contentType } },
      );
      const blob = await fetch(src.uri).then((r) => r.blob());
      const up = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': src.contentType },
        body: blob,
      });
      if (!up.ok) throw new Error('upload');
      await apiRequest('/users/me', { method: 'PATCH', body: { photoUrl: publicUrl } });
      setUser((u) => (u ? { ...u, photoUrl: publicUrl } : u));
    } catch {
      Alert.alert(t('error'), t('photo_error'));
    } finally {
      setUploading(false);
    }
  };

  const removePhoto = async () => {
    setUploading(true);
    try {
      await apiRequest('/users/me', { method: 'PATCH', body: { photoUrl: null } });
      setPhotoOrigin(null);
      setUser((u) => (u ? { ...u, photoUrl: null } : u));
    } catch {
      Alert.alert(t('error'), t('photo_error'));
    } finally {
      setUploading(false);
    }
  };

  // Confirmée : le bouton est désormais à portée de doigt, et la photo ne se récupère pas.
  const handleRemovePhoto = () =>
    Alert.alert(t('profile_photo.remove_confirm'), undefined, [
      { text: t('cancel'), style: 'cancel' },
      { text: t('remove_photo'), style: 'destructive', onPress: removePhoto },
    ]);

  // Avec une photo : on la VOIT, et c'est là qu'on la change ou la supprime. Sans : on en choisit une.
  const avatarRef = useRef<View>(null);
  const [photoOrigin, setPhotoOrigin] = useState<PhotoOrigin | null>(null);
  const handleAvatarPress = () => {
    if (!user?.photoUrl) {
      handleChangePhoto();
      return;
    }
    measureOnScreen(avatarRef.current, (x, y, size) => setPhotoOrigin({ x, y, size }));
  };

  const openEditModal = () => {
    setNameDraft(user?.name ?? '');
    setBioDraft(user?.profile?.bio ?? '');
    setNameError('');
    setEditModal(true);
  };

  const saveProfile = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) return setNameError(t('name_required'));
    if (trimmed.length < 2) return setNameError(t('name_too_short'));
    const bio = bioDraft.trim();
    setSavingName(true);
    try {
      await apiRequest('/users/me', { method: 'PATCH', body: { name: trimmed, bio } });
      setUser((u) => (u ? { ...u, name: trimmed, profile: { ...u.profile, bio } } : u));
      setEditModal(false);
    } catch (e: any) {
      setNameError(e.message || t('error'));
    } finally {
      setSavingName(false);
    }
  };

  const selectLanguage = async (code: string) => {
    setLangVisible(false);
    // La langue AFFICHÉE peut différer de celle du compte (nouveau téléphone dans une autre langue) :
    // ne comparer qu'au compte rendait le choix sans effet.
    if (code === i18n.language && code === user?.language) return;
    await setAppLanguage(code);
    setUser((u) => (u ? { ...u, language: code } : u));
    apiRequest('/users/me', { method: 'PATCH', body: { language: code } }).catch(() => {});
  };

  /**
   * Toucher un son le fait ENTENDRE et le choisit d'un même geste, et la feuille reste
   * ouverte : on en essaie plusieurs avant de se décider, comme dans les réglages d'iOS.
   */
  const selectNotificationSound = async (id: NotificationSoundId) => {
    previewNotificationSound(id);
    if (id === notifSound) return;
    if (!(await setNotificationSound(id))) Alert.alert('', t('notif_sound.error'));
  };

  const selectTheme = async (pref: ThemePref) => {
    setThemeVisible(false);
    setThemePrefState(pref);
    await setThemePref(pref);
  };

  const shareProfile = () => {
    if (!user) return;
    Share.share({ message: t('share.message', { name: user.name, phone: user.phone }) }).catch(
      () => {},
    );
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-white dark:bg-zinc-950">
        <ActivityIndicator size="large" color={c.nexa} />
      </View>
    );
  }

  /**
   * Chargement en échec et aucune donnée : on le DIT, au lieu de montrer un profil vide.
   *
   * ⚠️ Seulement quand `user` est absent. Si un rechargement échoue alors qu'on a déjà les
   * informations, mieux vaut garder celles d'il y a une minute que remplacer un écran
   * utilisable par un message d'erreur.
   */
  if (failed && !user) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-white px-8 dark:bg-zinc-950">
        <Icon name="cloud-offline-outline" size={44} color={c.muted} />
        <Text className="text-center text-base text-gray-600 dark:text-gray-300">
          {t('profile_error.message')}
        </Text>
        <TouchableOpacity
          onPress={() => {
            setLoading(true);
            load();
          }}
          className="rounded-full bg-nexa px-6 py-3"
        >
          <Text className="font-semibold text-white">{t('profile_error.retry')}</Text>
        </TouchableOpacity>
        {/* ⚠️ Toujours une issue : une session dont le compte n'existe plus (base locale
            réinitialisée, build de dev qui hérite du trousseau de TestFlight) échoue ici
            à chaque essai, et la déconnexion n'était atteignable que profil chargé. */}
        <TouchableOpacity onPress={handleLogout} className="px-6 py-2">
          <Text className="font-semibold text-red-600 dark:text-red-400">{t('logout')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const currentLang = SUPPORTED_LANGUAGES.find((l) => l.code === i18n.language);
  const themeLabel =
    themePref === 'light' ? t('theme.light') : themePref === 'dark' ? t('theme.dark') : t('theme.system');
  // Lien deep link avec le scheme de l'app (nexa://user/<id> en build) →
  // scannable in-app ET par l'appareil photo natif, routé par expo-router.
  const profileValue = user ? ExpoLinking.createURL(`/user/${user.id}`) : '';

  return (
    <SafeAreaView className="flex-1 bg-gray-50 dark:bg-zinc-950" edges={['top', 'left', 'right']}>
      {/*
        ⚠️ LA TAB BAR NATIVE FLOTTE AU-DESSUS DU CONTENU, et `SafeAreaView` ne la connaît pas
        (ses `edges` excluent volontairement le bas). Avec 40 de retrait, la DERNIÈRE ligne —
        « Se déconnecter » — passait sous la pilule et rien ne permettait d'aller la chercher :
        la page était déjà au bout de son défilement. Signalé par le client le 15/09.

        ⚠️ `TAB_BAR_CLEARANCE` (`lib/layout`) porte la mesure et son explication : la dernière
        ligne s'arrête une quinzaine de points au-dessus de la pilule.
      */}
      <ScrollView contentContainerStyle={{ paddingBottom: TAB_BAR_CLEARANCE }}>
        {/* En-tête bannière */}
        <View className="bg-white dark:bg-zinc-900 mx-4 mt-3 overflow-hidden" style={[CARD_SHADOW, ROUND.bubble]}>
          <LinearGradient
            colors={['#3B82F6', '#1E3A8A']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ height: 84 }}
          >
            {/* Actions coin haut-droit : QR + partager */}
            <View className="flex-row justify-end px-3 pt-3 gap-2">
              <TouchableOpacity
                className="w-9 h-9 rounded-full bg-white/20 items-center justify-center"
                onPress={() => setQrVisible(true)}
              >
                <Icon name="qr-code" size={18} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity
                className="w-9 h-9 rounded-full bg-white/20 items-center justify-center"
                onPress={shareProfile}
              >
                <Icon name="share-outline" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          </LinearGradient>

          <View className="items-center -mt-12 pb-5 px-6">
            <TouchableOpacity onPress={handleAvatarPress} activeOpacity={0.85} disabled={uploading}>
              <View className="rounded-full bg-white dark:bg-zinc-900 p-1">
                <View
                  ref={avatarRef}
                  collapsable={false}
                  className="w-24 h-24 rounded-full overflow-hidden items-center justify-center bg-blue-50 dark:bg-blue-950"
                >
                  {user?.photoUrl ? (
                    <Image source={{ uri: user.photoUrl }} style={{ width: '100%', height: '100%' }} />
                  ) : (
                    <Text className="text-5xl font-bold" style={{ color: c.nexa }}>
                      {user?.name?.charAt(0).toUpperCase() ?? '?'}
                    </Text>
                  )}
                  {uploading && (
                    <View className="absolute inset-0 items-center justify-center bg-black/40">
                      <ActivityIndicator color="white" />
                    </View>
                  )}
                </View>
              </View>
              {/* Seulement SANS photo : l'appui en choisit alors une. Sinon il l'agrandit. */}
              {!user?.photoUrl && (
                <View
                  className="absolute bottom-1 right-1 w-8 h-8 rounded-full items-center justify-center border-2 border-white dark:border-zinc-900"
                  style={{ backgroundColor: c.nexa }}
                >
                  <Icon name="camera" size={15} color="white" />
                </View>
              )}
            </TouchableOpacity>

            <View className="flex-row items-center mt-3">
              <Text className="text-2xl font-bold text-gray-900 dark:text-zinc-100">{user?.name}</Text>
              <TouchableOpacity className="ml-2 p-1" onPress={openEditModal}>
                <Icon name="pencil" size={16} color={c.nexa} />
              </TouchableOpacity>
            </View>
            <Text className="text-gray-500 dark:text-zinc-400 mt-0.5">{user?.phone}</Text>
            {user?.profile?.bio ? (
              <Text className="text-gray-600 dark:text-zinc-300 text-center mt-2">{user.profile.bio}</Text>
            ) : (
              <TouchableOpacity onPress={openEditModal}>
                <Text className="text-nexa dark:text-blue-400 text-sm mt-2">{t('add_bio')}</Text>
              </TouchableOpacity>
            )}

            {/* Stats */}
            <View className="flex-row mt-4 pt-4 border-t border-gray-100 dark:border-zinc-800 w-full">
              <StatItem
                value={stats?.friends ?? 0}
                label={t('profile_stats.friends')}
                onPress={() => {
                  requestContactsSegment('friends');
                  router.navigate('/(tabs)/search' as any);
                }}
              />
              <StatItem value={stats?.groups ?? 0} label={t('profile_stats.groups')} onPress={() => router.navigate('/(tabs)' as any)} />
              <StatItem value={stats?.stories ?? 0} label={t('profile_stats.stories')} onPress={() => router.navigate('/(tabs)/updates' as any)} />
              <StatItem value={points ?? 0} label={t('profile_stats.points')} onPress={() => setPointsOpen(true)} />
            </View>
          </View>
        </View>

        {/* Préférences */}
        <Section title={t('sections.preferences')}>
          <SettingRow icon="contrast-outline" label={t('theme.appearance')} value={themeLabel} onPress={() => setThemeVisible(true)} />
          <SettingRow
            icon="language-outline"
            label={t('language')}
            value={currentLang ? `${currentLang.flag} ${currentLang.label}` : ''}
            onPress={() => setLangVisible(true)}
          />
          {/* ⚠️ Réglage du COMPTE, lui : c'est le serveur qui désigne le son dans chaque
              notification (`lib/notificationSounds.ts`). */}
          <SettingRow
            icon="notifications-outline"
            label={t('notif_sound.label')}
            value={notificationSoundName(notifSound)}
            onPress={() => setSoundVisible(true)}
          />
          {/* ⚠️ Réglage LOCAL à l'appareil, comme l'apparence : on peut vouloir le son sur
              l'ordinateur et le silence sur le téléphone. */}
          <SettingRow
            icon="volume-medium-outline"
            label={t('sounds.label')}
            toggle={{ value: soundsOn, onChange: setSoundsEnabled }}
            last
          />
        </Section>

        {/* Confidentialité */}
        <Section title={t('sections.privacy')}>
          {/* La ville ne s'affiche sur le profil que si le partage est activé dans les
              réglages de confidentialité — d'où sa place ici, juste à côté d'eux. */}
          <SettingRow
            icon="location-outline"
            label={t('location.row')}
            value={locating ? t('location.detecting') : formatLocation(myLocation) || t('location.none')}
            onPress={handleLocation}
          />
          {/* Connexion de Nexa Web : dans Confidentialité, car c'est une autorisation
              d'accès à ses conversations — pas une préférence d'affichage. */}
          <SettingRow
            icon="laptop-outline"
            label={t('web_login.title')}
            onPress={() => router.push('/web-login' as any)}
          />
          <SettingRow
            icon="phone-portrait-outline"
            label={t('devices.title')}
            onPress={() => router.push('/devices' as any)}
          />
          <SettingRow icon="lock-closed-outline" label={t('privacy_settings.title')} onPress={() => router.push('/privacy' as any)} />
          <SettingRow icon="ban-outline" label={t('blocked_title')} onPress={() => router.push('/blocked' as any)} />
          <SettingRow
            icon="shield-checkmark-outline"
            label={t('privacy_title')}
            value={user?.privacyConsent ? t('consent_granted') : t('consent_not_granted')}
            last
          />
        </Section>

        {/* À propos : une seule ligne, la version et les crédits sont dans la feuille. */}
        <Section>
          <SettingRow
            icon="information-circle"
            label={t('sections.about')}
            onPress={() => setAboutVisible(true)}
            last
          />
        </Section>

        {/* Déconnexion */}
        <Section>
          {/* « Déconnecter tous mes appareils » : dans « Appareils connectés » (29/10). */}
          <SettingRow icon="log-out-outline" label={t('logout')} onPress={handleLogout} danger />
          <SettingRow
            icon="trash-outline"
            label={t('delete_account.title')}
            onPress={() => router.push('/delete-account' as any)}
            danger
            last
          />
        </Section>
      </ScrollView>

      <ProfilePhotoViewer
        uri={user?.photoUrl}
        origin={photoOrigin}
        busy={uploading}
        onChange={handleChangePhoto}
        onRemove={handleRemovePhoto}
        onClose={() => setPhotoOrigin(null)}
      />

      {/* Modal édition (nom + bio) */}
      <Modal visible={editModal} transparent animationType="fade" onRequestClose={() => setEditModal(false)}>
        <Pressable className="flex-1 justify-center items-center bg-black/40 px-8" onPress={() => setEditModal(false)}>
          <Pressable style={ROUND.bubble} className="w-full bg-white dark:bg-zinc-900 p-5" onPress={() => Keyboard.dismiss()}>
            <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 mb-3">{t('edit_profile')}</Text>
            <TextInput
              style={ROUND.inner}
              className={`border px-4 py-3 text-xl text-gray-900 dark:text-zinc-100 ${nameError ? 'border-red-400' : 'border-gray-300 dark:border-zinc-700'}`}
              placeholder={t('your_name')}
              placeholderTextColor={c.faint}
              value={nameDraft}
              onChangeText={(v) => {
                setNameDraft(v);
                setNameError('');
              }}
              autoFocus
              maxLength={40}
            />
            {nameError ? <Text className="text-red-500 text-base mt-1 ml-1">{nameError}</Text> : null}
            <TextInput
              style={ROUND.inner}
              className="border border-gray-300 dark:border-zinc-700 px-4 py-3 text-lg text-gray-900 dark:text-zinc-100 mt-3 h-24"
              placeholder={t('bio_placeholder')}
              placeholderTextColor={c.faint}
              value={bioDraft}
              onChangeText={setBioDraft}
              multiline
              textAlignVertical="top"
              maxLength={140}
            />
            <Text className="text-gray-400 dark:text-zinc-500 text-sm mt-1 ml-1 self-end">{bioDraft.length}/140</Text>
            <View className="flex-row justify-end gap-3 mt-2">
              <TouchableOpacity className="px-4 py-2" onPress={() => setEditModal(false)}>
                <Text className="text-gray-500 dark:text-zinc-400 font-semibold">{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity className="px-5 py-2 rounded-full" style={{ backgroundColor: c.nexa }} onPress={saveProfile} disabled={savingName}>
                {savingName ? <ActivityIndicator color="white" size="small" /> : <Text className="text-white font-semibold">{t('save')}</Text>}
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Drawer langue */}
      <BottomSheet visible={langVisible} onClose={() => setLangVisible(false)}>
        <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 px-5 pt-1 pb-2">{t('language')}</Text>
        {SUPPORTED_LANGUAGES.map((l) => {
          const active = l.code === i18n.language;
          return (
            <TouchableOpacity key={l.code} className="flex-row items-center px-5 py-4" onPress={() => selectLanguage(l.code)}>
              <Text className="text-3xl mr-3">{l.flag}</Text>
              <Text className={`flex-1 text-lg ${active ? 'font-bold' : 'text-gray-900 dark:text-zinc-100'}`} style={active ? { color: c.nexa } : undefined}>
                {l.label}
              </Text>
              {active && <Icon name="checkmark-circle" size={22} color={c.nexa} />}
            </TouchableOpacity>
          );
        })}
        <View className="pb-8" />
      </BottomSheet>

      {/* Drawer thème */}
      <BottomSheet visible={themeVisible} onClose={() => setThemeVisible(false)}>
        <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 px-5 pt-1 pb-2">{t('theme.appearance')}</Text>
        {(
          [
            ['system', 'phone-portrait-outline'],
            ['light', 'sunny-outline'],
            ['dark', 'moon-outline'],
          ] as const
        ).map(([pref, icon]) => {
          const active = themePref === pref;
          return (
            <TouchableOpacity key={pref} className="flex-row items-center px-5 py-4" onPress={() => selectTheme(pref)}>
              <Icon name={icon} size={22} color={active ? c.nexa : c.muted} style={{ marginRight: 12 }} />
              <Text className={`flex-1 text-lg ${active ? 'font-bold' : 'text-gray-900 dark:text-zinc-100'}`} style={active ? { color: c.nexa } : undefined}>
                {t(`theme.${pref}`)}
              </Text>
              {active && <Icon name="checkmark-circle" size={22} color={c.nexa} />}
            </TouchableOpacity>
          );
        })}
        <View className="pb-8" />
      </BottomSheet>

      {/* Drawer son des notifications */}
      <BottomSheet visible={soundVisible} onClose={() => setSoundVisible(false)} height={SOUND_SHEET_HEIGHT}>
        <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 px-5 pt-1">{t('notif_sound.label')}</Text>
        <Text className="text-gray-500 dark:text-zinc-400 text-sm px-5 pt-1 pb-2">{t('notif_sound.hint')}</Text>
        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          {NOTIFICATION_SOUNDS.map((snd) => {
            const active = snd.id === notifSound;
            return (
              <TouchableOpacity
                key={snd.id}
                className="flex-row items-center px-5 py-4"
                onPress={() => selectNotificationSound(snd.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Icon
                  name="musical-note-outline"
                  size={22}
                  color={active ? c.nexa : c.muted}
                  style={{ marginRight: 12 }}
                />
                <Text
                  className={`flex-1 text-lg ${active ? 'font-bold' : 'text-gray-900 dark:text-zinc-100'}`}
                  style={active ? { color: c.nexa } : undefined}
                >
                  {notificationSoundName(snd.id)}
                  {snd.id === 'nexa' ? ` · ${t('notif_sound.default')}` : ''}
                </Text>
                {active && <Icon name="checkmark-circle" size={22} color={c.nexa} />}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </BottomSheet>

      {/* Drawer QR code */}
      <BottomSheet visible={qrVisible} onClose={() => setQrVisible(false)}>
        <View className="items-center px-6 pt-2 pb-8">
          <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 mb-1">{t('share.qr_title')}</Text>
          <Text className="text-gray-500 dark:text-zinc-400 text-sm mb-5 text-center">{t('share.qr_hint')}</Text>
          <View className="p-4 bg-white" style={[CARD_SHADOW, ROUND.surface]}>
            <QrCode value={profileValue} size={220} />
          </View>
          <Text className="text-lg font-semibold text-gray-900 dark:text-zinc-100 mt-4">{user?.name}</Text>
          <TouchableOpacity className="flex-row items-center bg-nexa rounded-full px-5 py-2.5 mt-4" onPress={shareProfile}>
            <Icon name="share-outline" size={18} color="#fff" />
            <Text className="text-white font-semibold ml-2">{t('share.button')}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheet>

      {/* À propos : version + crédits */}
      <BottomSheet visible={aboutVisible} onClose={() => setAboutVisible(false)}>
        <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 px-5 pt-1 pb-2">{t('sections.about')}</Text>
        <SettingRow icon="pricetag" label={t('about.version')} value={APP_VERSION} />
        <SettingRow icon="document-text" label={t('about.terms')} onPress={() => Linking.openURL(TERMS_URL)} />
        <SettingRow icon="shield-checkmark" label={t('about.privacy')} onPress={() => Linking.openURL(PRIVACY_URL)} />
        <SettingRow
          icon="trophy"
          label={t('points_rules.title')}
          onPress={() => {
            setAboutVisible(false);
            router.push('/points-rules' as any);
          }}
        />
        {/* Crédit OBLIGATOIRE : les icônes Solar sont sous licence CC BY 4.0, qui
            impose de citer l'auteur de façon visible. Ne pas retirer tant que
            ce jeu d'icônes est utilisé (voir components/icons/solar.tsx). */}
        <SettingRow
          icon="color-palette"
          label={t('about.icons_credit')}
          value="CC BY 4.0"
          onPress={() => Linking.openURL(ICONS_LICENSE_URL)}
          last
        />
        <View className="h-6" />
      </BottomSheet>

      {/* Nexa Points : total, gain du jour, barème, parrainage (compteur « Points » ci-dessus). */}
      <MyPointsSheet
        visible={pointsOpen}
        onClose={() => {
          setPointsOpen(false);
          fetchMyPoints().then((p) => setPoints(p.total)).catch(() => {});
        }}
      />
    </SafeAreaView>
  );
}

function StatItem({ value, label, onPress }: { value: number; label: string; onPress?: () => void }) {
  return (
    <TouchableOpacity className="flex-1 items-center" onPress={onPress} disabled={!onPress}>
      <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100">{value}</Text>
      <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">{label}</Text>
    </TouchableOpacity>
  );
}
