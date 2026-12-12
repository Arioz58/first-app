import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from './Icon';
import { HowToEarnSheet, ReferralSheet } from './PointsSheets';
import { UserAvatar } from './UserAvatar';
import { TAB_BAR_CLEARANCE, underHeaderScroll } from '../lib/layout';
import {
  fetchLeaderboard,
  fetchMyPoints,
  flagOf,
  joinLeaderboard,
  type Leaderboard,
  type LeaderboardScope,
  type MyPoints,
} from '../lib/points';
import { getUserId } from '../lib/storage';
import { useThemeColors } from '../lib/theme';

/** Couleurs du podium (or, argent, bronze) — le reste du classement reste en gris. */
const PODIUM = ['#D97706', '#64748B', '#B45309'];

/** Lignes affichées avant « Afficher le classement complet » (12/12) ; le serveur en renvoie 100. */
const TOP_PREVIEW = 10;

/** Trophée de la carte (12/12), 80 × 74 pt — fichiers @2x / @3x à côté. */
const CUP = require('../assets/images/cup.png');
const CUP_STYLE = { width: 80, height: 74, marginLeft: 8 };

/**
 * Carte de ma place : bleue par défaut, OR / ARGENT / BRONZE sur le podium (12/12), avec le
 * trophée assorti. Dégradés assez sombres pour que le texte blanc reste lisible.
 * Trophées argent et bronze recolorés depuis l'or (seuls les tons dorés changent, socle intact).
 */
const CARD_STYLES: { colors: [string, string]; cup: number }[] = [
  { colors: ['#E5A50A', '#9A6410'], cup: CUP },
  {
    colors: ['#94A3B8', '#475569'],
    cup: require('../assets/images/cup_silver.png'),
  },
  {
    colors: ['#C27A3E', '#7A3E14'],
    cup: require('../assets/images/cup_bronze.png'),
  },
];
const BLUE_CARD = {
  colors: ['#3B82F6', '#1E3A8A'] as [string, string],
  cup: CUP,
};

/**
 * Segment « Classement » de l'onglet Actus.
 *
 * ⚠️ UNE fonction (refonte du 12/12, la première version perdait l'utilisateur) : sa place et
 * celle des autres. Le barème (ⓘ) et le parrainage (bandeau du bas) s'ouvrent en tiroir ; le
 * solde complet vit dans « Mes points », depuis le profil (`PointsSheets.tsx`).
 * Tout vient du serveur (`GET /points/me`, `/points/leaderboard`) : rien n'est calculé ici.
 */
export default function CommunityPanel({ topInset = 0 }: { topInset?: number }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  const [me, setMe] = useState<MyPoints | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [scope, setScope] = useState<LeaderboardScope>('country');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [joining, setJoining] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [referralOpen, setReferralOpen] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false); // top 10 → top 100

  useEffect(() => {
    getUserId()
      .then(setMyId)
      .catch(() => {});
  }, []);

  const load = useCallback(async (s: LeaderboardScope) => {
    try {
      const [m, b] = await Promise.all([fetchMyPoints(), fetchLeaderboard(s)]);
      setMe(m);
      setBoard(b);
    } catch {
      // silencieux : on garde l'affichage précédent
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(scope);
    }, [load, scope]),
  );

  const switchScope = (s: LeaderboardScope) => {
    if (s === scope) return;
    setScope(s);
    setExpanded(false);
    fetchLeaderboard(s)
      .then(setBoard)
      .catch(() => {});
  };

  const join = async () => {
    setJoining(true);
    const r = await joinLeaderboard();
    setJoining(false);
    if (r.ok) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (r.appliesFrom === 'next_month') Alert.alert(t('community.city_next_month', { city: r.cityName }));
      load(scope);
    } else if (r.reason === 'denied') {
      Alert.alert(t('community.location_denied'), undefined, [
        { text: t('cancel'), style: 'cancel' },
        ...(r.canAskAgain
          ? []
          : [
              {
                text: t('community.open_settings'),
                onPress: () => Linking.openSettings(),
              },
            ]),
      ]);
    } else {
      Alert.alert(t(r.reason === 'not_found' ? 'community.city_not_found' : 'community.join_failed'));
    }
  };

  if (loading && !me) {
    return (
      <View className="flex-1 items-center justify-center" style={{ paddingTop: topInset }}>
        <ActivityIndicator color={c.nexa} />
      </View>
    );
  }
  if (!me) {
    return (
      <View className="flex-1 items-center justify-center px-10" style={{ paddingTop: topInset }}>
        <Text className="text-gray-500 dark:text-zinc-400 text-center">{t('community.join_failed')}</Text>
      </View>
    );
  }

  const monthLabel = new Date(`${me.month.key}-15T12:00:00`).toLocaleDateString(i18n.language, {
    month: 'long',
  });
  const myRank = board && board.enrolled && !board.optOut ? board.me.rank : null;
  const myCard = (myRank && CARD_STYLES[myRank - 1]) || BLUE_CARD;

  // Bandeau parrainage : la seule action de la page qui fait monter au classement. Placé JUSTE
  // SOUS la carte (12/12) : en bas d'un top 100, personne ne le verrait.
  const inviteBanner = (
    <TouchableOpacity
      onPress={() => setReferralOpen(true)}
      className="flex-row items-center bg-blue-50 dark:bg-blue-950 rounded-2xl px-4 py-3.5 mt-3"
      style={{ borderCurve: 'continuous' }}
    >
      <Icon name="person-add" size={22} color={c.nexa} />
      <Text className="flex-1 ml-3 text-base font-semibold text-gray-900 dark:text-zinc-100">
        {t('community.invite_banner', { points: me.rules.referral_sponsor })}
      </Text>
      <Icon name="chevron-forward" size={18} color={c.nexa} />
    </TouchableOpacity>
  );

  return (
    <>
      <ScrollView
        {...underHeaderScroll(topInset, TAB_BAR_CLEARANCE + 16)}
        style={{ paddingHorizontal: 16 }}
        refreshControl={
          <RefreshControl
            progressViewOffset={topInset}
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(scope);
            }}
          />
        }
      >
        {board && board.enrolled ? (
          <>
            {/* Ville / pays */}
            <View className="flex-row bg-gray-100 dark:bg-zinc-800 rounded-full p-1">
              {(['city', 'country'] as const).map((s) => (
                <TouchableOpacity
                  key={s}
                  onPress={() => switchScope(s)}
                  className={`flex-1 items-center py-2 rounded-full ${scope === s ? 'bg-white dark:bg-zinc-950' : ''}`}
                >
                  <Text
                    numberOfLines={1}
                    className={`text-sm font-semibold ${scope === s ? 'text-nexa dark:text-blue-400' : 'text-gray-500 dark:text-zinc-400'}`}
                  >
                    {s === 'city' ? board.cityName : `${flagOf(board.countryCode)} ${t('community.scope_country')}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Ma place + mes points du mois : la seule carte de la page */}
            <LinearGradient
              colors={myCard.colors}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                borderRadius: 24,
                borderCurve: 'continuous',
                padding: 20,
                marginTop: 12,
              }}
            >
              <View className="flex-row items-center">
                <View className="flex-1">
                  <Text className="text-white/80 text-sm">{t('community.my_place')}</Text>
                  <Text className="text-white text-4xl font-bold mt-1">
                    {board.optOut || !board.me.rank ? '—' : t('community.rank_value', { rank: board.me.rank })}
                  </Text>
                  <Text className="text-white/90 text-base font-semibold mt-1">
                    <Text className="capitalize">{monthLabel}</Text> · {t('community.pts', { count: board.me.points })}
                  </Text>
                </View>
                <Image source={myCard.cup} style={CUP_STYLE} resizeMode="contain" />
              </View>
              {(board.optOut || !board.me.rank) && (
                <Text className="text-white/80 text-sm mt-2">
                  {board.optOut ? t('community.opted_out') : t('community.no_rank')}
                </Text>
              )}
              <DailyGauge earned={me.today.earned} cap={me.today.cap} />
            </LinearGradient>

            {/* Récompenses + barème (ⓘ) sur une ligne */}
            <TouchableOpacity onPress={() => setHowOpen(true)} className="flex-row items-center mt-2 px-1 py-1">
              <Text className="flex-1 text-xs text-gray-500 dark:text-zinc-400">
                {board.rewardsEligible ? t('community.rewards_yes') : t('community.rewards_no')}
              </Text>
              <Icon name="information-circle-outline" size={18} color={c.muted} />
            </TouchableOpacity>
            {inviteBanner}

            {board.optOut && (
              <TouchableOpacity onPress={() => router.push('/privacy' as any)} className="px-1">
                <Text className="text-nexa dark:text-blue-400 text-sm font-semibold">{t('community.opt_back_in')}</Text>
              </TouchableOpacity>
            )}

            {/* Le classement */}
            {board.top.length === 0 ? (
              <Text className="text-sm text-gray-500 dark:text-zinc-400 text-center my-8">{t('community.empty')}</Text>
            ) : (
              <View className="mt-2">
                {(expanded ? board.top : board.top.slice(0, TOP_PREVIEW)).map((row) => {
                  // Ma ligne, surlignée en bleu (12/12) : dans un top 100, on se retrouve d'un coup d'œil.
                  const mine = row.user.id === myId;
                  return (
                    <TouchableOpacity
                      key={row.user.id}
                      className={`flex-row items-center py-2.5 -mx-2 px-2 rounded-2xl ${mine ? 'bg-nexa dark:bg-blue-700' : ''}`}
                      style={{ borderCurve: 'continuous' }}
                      onPress={() => router.push((mine ? '/(tabs)/profile' : `/user/${row.user.id}`) as any)}
                    >
                      <Text
                        className="w-9 text-center text-base font-bold"
                        style={{ color: mine ? '#FFFFFF' : (PODIUM[row.rank - 1] ?? c.muted) }}
                      >
                        {row.rank}
                      </Text>
                      {/* Liseré blanc sur ma ligne : l'avatar par défaut (initiale sur bleu) s'y fondrait. */}
                      <View style={mine ? { borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 999 } : undefined}>
                        <UserAvatar photoUrl={row.user.photoUrl} name={row.user.name} size={mine ? 36 : 40} />
                      </View>
                      <Text
                        numberOfLines={1}
                        className={`flex-1 ml-3 text-base ${mine ? 'font-bold text-white' : 'text-gray-900 dark:text-zinc-100'}`}
                      >
                        {mine ? t('community.you', { name: row.user.name }) : row.user.name}
                      </Text>
                      <Text
                        className={`text-base font-semibold ${mine ? 'text-white' : 'text-gray-700 dark:text-zinc-300'}`}
                      >
                        {row.points}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                {!expanded && board.top.length > TOP_PREVIEW && (
                  <TouchableOpacity
                    onPress={() => setExpanded(true)}
                    className="mt-2 py-3 items-center rounded-2xl bg-gray-100 dark:bg-zinc-800"
                    style={{ borderCurve: 'continuous' }}
                  >
                    <Text className="text-nexa dark:text-blue-400 text-base font-semibold">
                      {t('community.show_full')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </>
        ) : (
          /* Pas encore inscrit (12/12) : ses points comptent déjà, on l'invite à les faire valoir. */
          <>
            <LinearGradient
              colors={['#3B82F6', '#1E3A8A']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                borderRadius: 24,
                borderCurve: 'continuous',
                padding: 20,
              }}
            >
              <View className="flex-row items-center">
                <View className="flex-1">
                  <Text className="text-white/80 text-sm">{t('community.this_month')}</Text>
                  <Text className="text-white text-4xl font-bold mt-1">
                    {t('community.pts', { count: me.month.points })}
                  </Text>
                </View>
                <Image source={CUP} style={CUP_STYLE} resizeMode="contain" />
              </View>
              <DailyGauge earned={me.today.earned} cap={me.today.cap} />
              <Text className="text-white text-base mt-3 leading-6">{t('community.join_teaser')}</Text>
              <TouchableOpacity
                onPress={join}
                disabled={joining}
                className="mt-4 bg-white rounded-full py-3 flex-row items-center justify-center"
              >
                {joining && <ActivityIndicator color={c.nexa} size="small" style={{ marginRight: 8 }} />}
                <Text className="text-nexa font-semibold text-base">{t('community.join')}</Text>
              </TouchableOpacity>
            </LinearGradient>

            <TouchableOpacity onPress={() => setHowOpen(true)} className="flex-row items-center mt-2 px-1 py-1">
              <Text className="flex-1 text-xs text-gray-500 dark:text-zinc-400">{t('community.location_note')}</Text>
              <Icon name="information-circle-outline" size={18} color={c.muted} />
            </TouchableOpacity>

            {inviteBanner}
          </>
        )}
      </ScrollView>

      <HowToEarnSheet visible={howOpen} onClose={() => setHowOpen(false)} me={me} />
      <ReferralSheet
        visible={referralOpen}
        onClose={() => setReferralOpen(false)}
        me={me}
        onChanged={() => load(scope)}
      />
    </>
  );
}

/**
 * Plafond du jour (12/12) : « Aujourd'hui : 15 / 100 pts » + jauge, dans la carte. Le plafond
 * (100 par jour, heure de Paris) est décidé par le serveur ; la jauge ne fait que l'afficher.
 */
function DailyGauge({ earned, cap }: { earned: number; cap: number }) {
  const { t } = useTranslation();
  const ratio = Math.min(1, earned / Math.max(1, cap));
  const full = earned >= cap;
  return (
    <View className="mt-4">
      <View className="flex-row items-center">
        <Text className="flex-1 text-white/85 text-sm">
          {full ? t('community.cap_reached') : t('community.today_gauge')}
        </Text>
        <Text className="text-white text-sm font-semibold">
          {earned} / {t('community.pts', { count: cap })}
        </Text>
      </View>
      <View className="h-1.5 rounded-full bg-white/25 mt-1.5 overflow-hidden">
        <View className="h-full rounded-full bg-white" style={{ width: `${ratio * 100}%` }} />
      </View>
    </View>
  );
}
