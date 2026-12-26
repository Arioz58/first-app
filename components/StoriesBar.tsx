import { useState, useCallback, useEffect, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import {
  View, Text, FlatList, TouchableOpacity,
  Image, ActivityIndicator,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { Icon } from './Icon';
import { LinearGradient } from 'expo-linear-gradient';
import { apiRequest } from '../lib/api';
import { getUserId } from '../lib/storage';
import { useThemeColors } from '../lib/theme';
import { recordPinEvent, useSponsoredPin, type SponsoredPin } from '../lib/sponsored';

type StoryUser = { id: string; name: string; photoUrl: string | null };
type Story = { id: string; mediaUrl?: string | null; background?: string | null; expiresAt: string };
type StoryGroup = { user: StoryUser; stories: Story[]; hasUnviewed: boolean };
type MyProfile = { name: string; photoUrl: string | null };
type BarItem = { kind: 'group'; key: string; group: StoryGroup } | { kind: 'pin'; key: string; pin: SponsoredPin };

/**
 * La story sponsorisée vient après la 2ᵉ story d'ami (en dernier s'il y en a moins). ⚠️ UNE seule,
 * quel que soit le nombre d'entreprises (27/12) : elles repoussaient les amis hors de l'écran.
 */
const PIN_SLOT = 2;

const RING = 64;   // diamètre de l'anneau
const INNER = 54;  // diamètre de l'avatar interne

// Anneau autour d'un avatar : dégradé bleu (non vu) ou gris fin (vu)
function StoryRing({ unseen, children }: { unseen: boolean; children: ReactNode }) {
  const c = useThemeColors();
  if (unseen) {
    return (
      <LinearGradient
        colors={['#60A5FA', '#1E40AF', '#1E3A8A']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ width: RING, height: RING, borderRadius: RING / 2, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          style={{
            width: INNER + 5, height: INNER + 5, borderRadius: (INNER + 5) / 2,
            // Le liseré entre l'anneau et la photo = la couleur du FOND de la page.
            backgroundColor: c.canvas, alignItems: 'center', justifyContent: 'center',
          }}
        >
          {children}
        </View>
      </LinearGradient>
    );
  }
  return (
    <View
      style={{
        width: RING, height: RING, borderRadius: RING / 2,
        borderWidth: 2, borderColor: c.line,
        alignItems: 'center', justifyContent: 'center',
      }}
    >
      {children}
    </View>
  );
}

// Avatar circulaire : photo de profil ou initiale
function Avatar({ photoUrl, name }: { photoUrl?: string | null; name?: string }) {
  return (
    <View
      style={{ width: INNER, height: INNER, borderRadius: INNER / 2, overflow: 'hidden' }}
      className="bg-blue-50 dark:bg-blue-950 items-center justify-center"
    >
      {photoUrl ? (
        <Image source={{ uri: photoUrl }} style={{ width: '100%', height: '100%' }} />
      ) : (
        <Text className="text-nexa font-bold text-2xl">
          {(name?.[0] ?? '?').toUpperCase()}
        </Text>
      )}
    </View>
  );
}

export type StoriesBarHandle = { refresh: () => void };

const StoriesBar = forwardRef<StoriesBarHandle>((_props, ref) => {
  const router = useRouter();
  const { t } = useTranslation();
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [myStories, setMyStories] = useState<Story[]>([]);
  const [myProfile, setMyProfile] = useState<MyProfile | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const pin = useSponsoredPin('stories');
  const focused = useIsFocused();

  // La bulle a été à l'écran : au tour de l'entreprise suivante à la prochaine ouverture.
  useEffect(() => {
    if (pin && focused && !loading) recordPinEvent(pin.id, 'shown', 'stories');
  }, [pin, focused, loading]);

  const fetchStories = useCallback(async () => {
    try {
      const [me, all, mine, uid] = await Promise.all([
        apiRequest<{ id: string } & MyProfile>('/users/me'),
        apiRequest<StoryGroup[]>('/stories'),
        apiRequest<Story[]>('/stories/me'),
        getUserId(),
      ]);
      setMyProfile({ name: me.name, photoUrl: me.photoUrl });
      setGroups(all.filter((g) => g.user.id !== uid));
      setMyStories(mine);
      setCurrentUserId(uid);
    } catch {
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { fetchStories(); }, []));

  // Permet à l'écran parent (pull-to-refresh) de recharger les stories
  useImperativeHandle(ref, () => ({ refresh: fetchStories }), [fetchStories]);

  if (loading) return (
    <View className="h-20 items-center justify-center">
      <ActivityIndicator size="small" color="#1E40AF" />
    </View>
  );

  const hasMyStory = myStories.length > 0;
  const groupItems: BarItem[] = groups.map((g) => ({ kind: 'group', key: g.user.id, group: g }));
  const pinItems: BarItem[] = pin ? [{ kind: 'pin', key: `pin-${pin.id}`, pin }] : [];
  const items = [...groupItems.slice(0, PIN_SLOT), ...pinItems, ...groupItems.slice(PIN_SLOT)];

  const myStoryItem = (
    <View className="items-center mr-4">
      <View style={{ width: RING, height: RING }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            if (hasMyStory) {
              router.push({ pathname: '/story/[id]' as any, params: { id: myStories[0].id, userId: currentUserId } });
            } else {
              router.push('/story/create' as any);
            }
          }}
        >
          <StoryRing unseen={false}>
            <Avatar photoUrl={myProfile?.photoUrl} name={myProfile?.name} />
          </StoryRing>
        </TouchableOpacity>

        {/* Badge + toujours présent (créer une story) */}
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => router.push('/story/create' as any)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          className="absolute w-6 h-6 rounded-full bg-nexa items-center justify-center border-2 border-white"
          style={{ bottom: 0, right: 0 }}
        >
          <Icon name="add" size={14} color="white" />
        </TouchableOpacity>
      </View>
      <Text className="text-sm text-gray-600 dark:text-zinc-300 mt-1 text-center" style={{ width: RING }} numberOfLines={1}>
        {hasMyStory ? t('stories.my_story') : t('stories.add')}
      </Text>
    </View>
  );

  return (
    <View className="border-b border-gray-100 dark:border-zinc-800 py-3">
      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16 }}
        data={items}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={myStoryItem}
        ListEmptyComponent={
          items.length === 0 ? (
            <View className="items-center justify-center ml-4">
              <Text className="text-gray-400 dark:text-zinc-500 text-sm">{t('stories.empty')}</Text>
            </View>
          ) : null
        }
        renderItem={({ item: row }) => {
          if (row.kind === 'pin') return <PinBubble pin={row.pin} />;
          const item = row.group;
          return (
          <TouchableOpacity
            className="items-center mr-4"
            activeOpacity={0.8}
            onPress={() =>
              router.push({ pathname: '/story/[id]' as any, params: { id: item.stories[0].id, userId: item.user.id } })
            }
          >
            <StoryRing unseen={item.hasUnviewed}>
              <Avatar photoUrl={item.user.photoUrl} name={item.user.name} />
            </StoryRing>
            <Text className="text-sm text-gray-700 dark:text-zinc-300 mt-1 text-center" style={{ width: RING }} numberOfLines={1}>
              {item.user.name}
            </Text>
          </TouchableOpacity>
          );
        }}
      />
    </View>
  );
});

StoriesBar.displayName = 'StoriesBar';

/**
 * Story sponsorisée dans la barre : la photo du pin, l'entreprise en légende et la pastille
 * « Sponsorisé » sur l'anneau — une publicité doit se reconnaître comme telle avant d'être ouverte.
 */
function PinBubble({ pin }: { pin: SponsoredPin }) {
  const router = useRouter();
  const { t } = useTranslation();
  return (
    <TouchableOpacity
      className="items-center mr-4"
      activeOpacity={0.8}
      onPress={() => router.push({ pathname: '/sponsored/[id]' as any, params: { id: pin.id } })}
    >
      <View style={{ width: RING, height: RING }}>
        {/* Anneau bleu TOUJOURS, même déjà vu (demande de Berke, 21/12) : le pin doit attirer l'œil. */}
        <StoryRing unseen>
          <Avatar photoUrl={pin.imageUrl} name={pin.sponsorName} />
        </StoryRing>
        {/* Plus large que l'anneau : limitée à ses 64 px, la pastille affichait « Sponsori… ». */}
        <View className="absolute items-center" style={{ bottom: -4, left: -8, right: -8 }}>
          <View className="bg-nexa rounded-full px-1.5 border-2 border-white dark:border-zinc-950">
            <Text className="text-white font-semibold" style={{ fontSize: 9 }} numberOfLines={1}>
              {t('sponsored.label')}
            </Text>
          </View>
        </View>
      </View>
      <Text className="text-sm text-gray-700 dark:text-zinc-300 mt-1 text-center" style={{ width: RING }} numberOfLines={1}>
        {pin.sponsorName}
      </Text>
    </TouchableOpacity>
  );
}

export default StoriesBar;
