import { Icon } from '../../components/Icon';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '../../components/GlassSurface';
import BottomSheet from '../../components/BottomSheet';
import CommunityPanel from '../../components/CommunityPanel';
import FloatingSuggestions from '../../components/FloatingSuggestions';
import StoriesBar, { type StoriesBarHandle } from '../../components/StoriesBar';
import { UserAvatar } from '../../components/UserAvatar';
import { apiRequest } from '../../lib/api';
import { setPendingFriendRequests } from '../../lib/friendRequests';
import { TAB_BAR_CLEARANCE, underHeaderScroll } from '../../lib/layout';

const NEXA = '#1E40AF';

type Segment = 'activity' | 'community';

type RequestItem = {
  requestId: string;
  createdAt: string;
  user: { id: string; name: string; photoUrl: string | null };
};
type Suggestion = {
  id: string;
  name: string;
  photoUrl: string | null;
  mutualFriendsCount: number;
};

export default function UpdatesScreen() {
  const { t } = useTranslation();
  // Classement d'abord (demande du 12/12) : chaque passage pour les stories montre sa place.
  const [seg, setSeg] = useState<Segment>('community');
  const storiesRef = useRef<StoriesBarHandle>(null);
  const insets = useSafeAreaInsets();
  const [headerH, setHeaderH] = useState(0); // hauteur de l'en-tête flottant

  return (
    <View className="flex-1 bg-white dark:bg-zinc-950">
      {/* Contenu : défile SOUS l'en-tête en verre. Monté une fois la hauteur de l'en-tête connue
          (le décalage initial d'iOS ne s'applique qu'au montage, voir `underHeaderScroll`). */}
      {headerH > 0 &&
        (seg === 'activity' ? (
          <ActivityTab topInset={headerH} onStoriesRefresh={() => storiesRef.current?.refresh()} />
        ) : (
          <CommunityPanel topInset={headerH} />
        ))}

      {/* Partie fixe (titre, stories, segments) en verre dépoli : le contenu transparaît, flouté,
          en passant dessous (demande du 12/12). Même surface que la barre de saisie du chat. */}
      <View
        style={{ position: 'absolute', top: 0, left: 0, right: 0 }}
        onLayout={(e) => setHeaderH(Math.round(e.nativeEvent.layout.height))}
      >
        <GlassSurface radius={0} bordered={false} style={{ paddingTop: insets.top }}>
          <View className="px-4 pt-3 pb-2">
            <Text className="text-4xl font-bold text-nexa">{t('tabs.updates')}</Text>
          </View>

          {/* Stories — toujours en tête, hors du contenu qui défile. */}
          <StoriesBar ref={storiesRef} />

          {/* Segments Classement / Activité */}
          <View className="flex-row px-4 py-3">
            {(['community', 'activity'] as const).map((s) => {
              const active = seg === s;
              return (
                <TouchableOpacity
                  key={s}
                  className={`flex-1 items-center py-2 rounded-full mx-1 ${active ? 'bg-nexa' : 'bg-gray-100/80 dark:bg-zinc-800/80'}`}
                  onPress={() => setSeg(s)}
                >
                  <Text className={`text-base font-semibold ${active ? 'text-white' : 'text-gray-600 dark:text-zinc-300'}`}>
                    {t(`updates.${s}`)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View className="h-px bg-black/5 dark:bg-white/10" />
        </GlassSurface>
      </View>
    </View>
  );
}

function ActivityTab({ onStoriesRefresh, topInset }: { onStoriesRefresh: () => void; topInset: number }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [received, setReceived] = useState<RequestItem[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [me, setMe] = useState<{ name: string; photoUrl: string | null }>({ name: '', photoUrl: null });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [suggOpen, setSuggOpen] = useState(false); // drawer « voir tout »
  const [focusTick, setFocusTick] = useState(0); // rejoue l'anim des suggestions à l'arrivée sur l'onglet

  const load = useCallback(async () => {
    try {
      const [r, s, profile] = await Promise.all([
        apiRequest<RequestItem[]>('/friends/requests/received'),
        apiRequest<Suggestion[]>('/friends/suggestions'),
        apiRequest<{ name: string; photoUrl: string | null }>('/users/me'),
      ]);
      setReceived(r);
      setSuggestions(s);
      setMe({ name: profile.name, photoUrl: profile.photoUrl });
      setPendingFriendRequests(r.length); // resynchronise le badge de l'onglet Contacts
    } catch {
      // silencieux
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      setFocusTick((x) => x + 1); // relance l'animation d'apparition des suggestions
    }, [load]),
  );

  const act = async (fn: () => Promise<unknown>, key: string) => {
    setActing(key);
    try {
      await fn();
      await load();
    } catch {
      // silencieux
    } finally {
      setActing(null);
    }
  };

  const accept = (id: string) =>
    act(() => apiRequest(`/friends/requests/${id}/accept`, { method: 'POST' }), id);
  const refuse = (id: string) =>
    act(() => apiRequest(`/friends/requests/${id}/refuse`, { method: 'POST' }), id);
  // La suggestion disparaît optimistiquement dès l'envoi de la demande.
  const addFriend = (userId: string) =>
    act(async () => {
      setSuggestions((prev) => prev.filter((s) => s.id !== userId));
      await apiRequest('/friends/requests', { method: 'POST', body: { toUserId: userId } });
    }, userId);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center" style={{ paddingTop: topInset }}>
        <ActivityIndicator size="large" color={NEXA} />
      </View>
    );
  }


  return (
    <ScrollView
      {...underHeaderScroll(topInset, TAB_BAR_CLEARANCE)}
      refreshControl={
        <RefreshControl
          progressViewOffset={topInset}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            load();
            onStoriesRefresh();
          }}
        />
      }
    >
      {/* Suggestions — affichage flottant façon iCloud (moi au centre), EN HAUT.
          Toujours affiché (avatar central + message si aucune suggestion). */}
      <FloatingSuggestions
        suggestions={suggestions}
        myPhotoUrl={me.photoUrl}
        myName={me.name}
        replayKey={focusTick}
        onOpenProfile={(uid) => router.push({ pathname: '/user/[id]' as any, params: { id: uid } })}
        onSeeAll={() => setSuggOpen(true)}
      />

      {/* Demandes d'ami reçues — en dessous des suggestions */}
      {received.length > 0 ? (
        <View className="mt-6">
          <Text className="text-sm font-semibold text-gray-400 dark:text-zinc-500 uppercase px-5 pb-2">
            {t('activity.requests')}
          </Text>
          {received.map((r) => (
            <View key={r.requestId} className="flex-row items-center px-4 py-3">
              <TouchableOpacity onPress={() => router.push({ pathname: '/user/[id]' as any, params: { id: r.user.id } })}>
                <UserAvatar photoUrl={r.user.photoUrl} name={r.user.name} size={56} />
              </TouchableOpacity>
              <Text className="flex-1 ml-3 font-semibold text-gray-900 dark:text-zinc-100" numberOfLines={1}>
                {r.user.name}
              </Text>
              <TouchableOpacity
                className="bg-nexa rounded-full px-4 py-2 mr-2"
                disabled={acting === r.requestId}
                onPress={() => accept(r.requestId)}
              >
                <Text className="text-white text-base font-semibold">{t('relation.accept')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="bg-gray-100 dark:bg-zinc-800 rounded-full px-4 py-2"
                disabled={acting === r.requestId}
                onPress={() => refuse(r.requestId)}
              >
                <Text className="text-gray-600 dark:text-zinc-300 text-base font-semibold">{t('relation.refuse')}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}

      {/* Drawer « voir tout » : liste complète + Ajouter */}
      <BottomSheet visible={suggOpen} onClose={() => setSuggOpen(false)}>
        <View className="pb-6 pt-1">
          <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 px-5 pb-2">{t('activity.suggestions')}</Text>
          {suggestions.map((s) => (
            <View key={s.id} className="flex-row items-center px-4 py-3">
              <TouchableOpacity
                onPress={() => {
                  setSuggOpen(false);
                  router.push({ pathname: '/user/[id]' as any, params: { id: s.id } });
                }}
              >
                <UserAvatar photoUrl={s.photoUrl} name={s.name} size={52} />
              </TouchableOpacity>
              <View className="flex-1 ml-3">
                <Text className="font-semibold text-gray-900 dark:text-zinc-100" numberOfLines={1}>{s.name}</Text>
                {s.mutualFriendsCount > 0 ? (
                  <Text className="text-gray-400 dark:text-zinc-500 text-sm">
                    {t(
                      s.mutualFriendsCount === 1 ? 'profile_view.mutual_one' : 'profile_view.mutual_other',
                      { count: s.mutualFriendsCount },
                    )}
                  </Text>
                ) : null}
              </View>
              <TouchableOpacity
                className="flex-row items-center bg-blue-50 dark:bg-blue-950 rounded-full px-4 py-2"
                disabled={acting === s.id}
                onPress={() => addFriend(s.id)}
              >
                <Icon name="person-add" size={15} color={NEXA} />
                <Text className="text-nexa text-base font-semibold ml-1.5">{t('relation.add_friend')}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </BottomSheet>
    </ScrollView>
  );
}
