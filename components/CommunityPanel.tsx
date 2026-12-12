import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Icon } from './Icon';
import { UserAvatar } from './UserAvatar';
import { INVITE_URL } from '../lib/config';
import { TAB_BAR_CLEARANCE, underHeaderScroll } from '../lib/layout';
import {
  applyReferralCode,
  fetchLeaderboard,
  fetchMyPoints,
  flagOf,
  joinLeaderboard,
  type Leaderboard,
  type LeaderboardScope,
  type MyPoints,
} from '../lib/points';
import { useThemeColors } from '../lib/theme';

/** Couleurs du podium (or, argent, bronze) — le reste du classement reste en gris. */
const PODIUM = ['#D97706', '#64748B', '#B45309'];

/**
 * Segment « Communauté » de l'onglet Actus : Nexa Points, parrainage, classement du mois.
 * ⚠️ Tout vient du serveur (`GET /points/me`, `/points/leaderboard`) : rien n'est calculé ici.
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
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);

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
    fetchLeaderboard(s).then(setBoard).catch(() => {});
  };

  const join = async () => {
    setJoining(true);
    const r = await joinLeaderboard();
    setJoining(false);
    if (r.ok) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (r.appliesFrom === 'next_month') {
        Alert.alert(t('community.city_next_month', { city: r.cityName }));
      }
      load(scope);
    } else if (r.reason === 'denied') {
      Alert.alert(t('community.location_denied'), undefined, [
        { text: t('cancel'), style: 'cancel' },
        ...(r.canAskAgain ? [] : [{ text: t('community.open_settings'), onPress: () => Linking.openSettings() }]),
      ]);
    } else {
      Alert.alert(t(r.reason === 'not_found' ? 'community.city_not_found' : 'community.join_failed'));
    }
  };

  const copyCode = async () => {
    if (!me) return;
    await Clipboard.setStringAsync(me.referralCode);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    Alert.alert(t('community.code_copied'));
  };

  const shareCode = () => {
    if (!me) return;
    Share.share({ message: t('community.share_message', { code: me.referralCode, link: INVITE_URL }) }).catch(
      () => {},
    );
  };

  const submitCode = async () => {
    const code = codeInput.trim();
    if (code.length < 4) return;
    setCodeBusy(true);
    try {
      await applyReferralCode(code);
      setCodeOpen(false);
      setCodeInput('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      load(scope);
    } catch (e) {
      const msg = (e as Error).message;
      const key =
        msg === 'ALREADY_REFERRED'
          ? 'community.code_already'
          : msg === 'TOO_LATE'
            ? 'community.code_too_late'
            : msg === 'INVALID_CODE'
              ? 'community.code_invalid'
              : 'community.join_failed';
      Alert.alert(t(key));
    } finally {
      setCodeBusy(false);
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
    year: 'numeric',
  });
  const todayRatio = Math.min(1, me.today.earned / Math.max(1, me.today.cap));

  return (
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
      {/* Solde */}
      <LinearGradient
        colors={['#3B82F6', '#1E3A8A']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: 24, borderCurve: 'continuous', padding: 20 }}
      >
        <View className="flex-row items-center">
          <Icon name="trophy" size={20} color="#FFFFFF" />
          <Text className="text-white/90 text-base font-semibold ml-2">{t('community.points_title')}</Text>
        </View>
        <Text className="text-white text-5xl font-bold mt-3">{me.total}</Text>
        <Text className="text-white/80 text-sm">{t('community.lifetime')}</Text>

        <View className="flex-row mt-5">
          <View className="flex-1">
            <Text className="text-white text-xl font-bold">{me.month.points}</Text>
            <Text className="text-white/80 text-xs capitalize">{monthLabel}</Text>
          </View>
          <View className="flex-1">
            <Text className="text-white text-xl font-bold">
              {me.today.earned}
              <Text className="text-white/70 text-sm font-normal"> / {me.today.cap}</Text>
            </Text>
            <Text className="text-white/80 text-xs">{t('community.today')}</Text>
          </View>
        </View>
        <View className="h-1.5 rounded-full bg-white/25 mt-3 overflow-hidden">
          <View className="h-full rounded-full bg-white" style={{ width: `${todayRatio * 100}%` }} />
        </View>
      </LinearGradient>

      {/* Comment gagner */}
      <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 mt-6 mb-2">
        {t('community.how_title')}
      </Text>
      <View className="bg-gray-50 dark:bg-zinc-900 rounded-2xl" style={{ borderCurve: 'continuous' }}>
        <RuleRow icon="time-outline" label={t('community.rule_login')} points={me.rules.daily_login} />
        <RuleRow icon="person-circle-outline" label={t('community.rule_profile')} points={me.rules.profile_complete} />
        <RuleRow
          icon="person-add"
          label={t('community.rule_referral', { days: me.rules.referralActiveDays })}
          points={me.rules.referral_sponsor}
          last
        />
      </View>
      <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-2 px-1">
        {t('community.cap_hint', { cap: me.rules.dailyCap })}
      </Text>

      {/* Parrainage */}
      <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 mt-6 mb-2">
        {t('community.referral_title')}
      </Text>
      <View className="bg-gray-50 dark:bg-zinc-900 rounded-2xl p-4" style={{ borderCurve: 'continuous' }}>
        <Text className="text-sm text-gray-500 dark:text-zinc-400">
          {t('community.referral_hint', { points: me.rules.referral_sponsor, days: me.rules.referralActiveDays })}
        </Text>
        <View className="flex-row items-center mt-3">
          <Text
            selectable
            className="flex-1 text-3xl font-bold tracking-widest text-nexa dark:text-blue-400"
          >
            {me.referralCode}
          </Text>
          <TouchableOpacity onPress={copyCode} className="p-2.5 rounded-full bg-blue-50 dark:bg-blue-950 mr-2">
            <Icon name="copy-outline" size={20} color={c.nexa} />
          </TouchableOpacity>
          <TouchableOpacity onPress={shareCode} className="p-2.5 rounded-full bg-nexa">
            <Icon name="share-outline" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <Text className="text-sm text-gray-600 dark:text-zinc-300 mt-3">
          {t('community.referral_stats', { validated: me.referrals.validated, pending: me.referrals.pending })}
        </Text>
      </View>
      {me.referredBy === null &&
        (codeOpen ? (
          <View className="flex-row items-center mt-3">
            <TextInput
              className="flex-1 border border-gray-300 dark:border-zinc-700 rounded-xl px-3 py-2.5 text-base text-gray-900 dark:text-zinc-100"
              placeholder={t('community.code_placeholder')}
              placeholderTextColor="#9CA3AF"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={16}
              value={codeInput}
              onChangeText={setCodeInput}
              onSubmitEditing={submitCode}
              autoFocus
            />
            <TouchableOpacity
              onPress={submitCode}
              disabled={codeBusy || codeInput.trim().length < 4}
              className={`ml-2 px-4 py-3 rounded-xl ${codeInput.trim().length < 4 ? 'bg-gray-200 dark:bg-zinc-800' : 'bg-nexa'}`}
            >
              {codeBusy ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text className="text-white font-semibold">{t('community.code_apply')}</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity onPress={() => setCodeOpen(true)} className="mt-3 px-1">
            <Text className="text-nexa dark:text-blue-400 text-sm font-semibold">{t('community.have_code')}</Text>
          </TouchableOpacity>
        ))}

      {/* Classement */}
      <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 mt-6 mb-2">
        {t('community.leaderboard_title')}
      </Text>
      {!board || !board.enrolled ? (
        <View className="bg-gray-50 dark:bg-zinc-900 rounded-2xl p-5 items-center" style={{ borderCurve: 'continuous' }}>
          <Icon name="location-outline" size={28} color={c.nexa} />
          <Text className="text-base text-gray-700 dark:text-zinc-300 text-center mt-2">
            {t('community.join_hint')}
          </Text>
          <TouchableOpacity
            onPress={join}
            disabled={joining}
            className="mt-4 bg-nexa rounded-full px-6 py-3 flex-row items-center"
          >
            {joining && <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />}
            <Text className="text-white font-semibold">{t('community.join')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View>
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

          <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-2 px-1">
            {board.rewardsEligible ? t('community.rewards_yes') : t('community.rewards_no')}
          </Text>

          {/* Ma place */}
          <View
            className="flex-row items-center bg-blue-50 dark:bg-blue-950 rounded-2xl px-4 py-3 mt-3"
            style={{ borderCurve: 'continuous' }}
          >
            <Text className="text-base font-semibold text-gray-900 dark:text-zinc-100 flex-1">
              {board.optOut
                ? t('community.opted_out')
                : board.me.rank
                  ? t('community.my_rank', { rank: board.me.rank })
                  : t('community.no_rank')}
            </Text>
            <Text className="text-base font-bold text-nexa dark:text-blue-400">
              {t('community.pts', { count: board.me.points })}
            </Text>
          </View>
          {board.optOut && (
            <TouchableOpacity onPress={() => router.push('/privacy' as any)} className="mt-2 px-1">
              <Text className="text-nexa dark:text-blue-400 text-sm font-semibold">{t('community.opt_back_in')}</Text>
            </TouchableOpacity>
          )}

          {board.top.length === 0 ? (
            <Text className="text-sm text-gray-500 dark:text-zinc-400 text-center mt-6">
              {t('community.empty')}
            </Text>
          ) : (
            <View className="mt-3">
              {board.top.map((row) => (
                <View key={row.user.id} className="flex-row items-center py-2.5">
                  <Text
                    className="w-9 text-center text-base font-bold"
                    style={{ color: PODIUM[row.rank - 1] ?? c.muted }}
                  >
                    {row.rank}
                  </Text>
                  <TouchableOpacity
                    className="flex-row items-center flex-1"
                    onPress={() => router.push(`/user/${row.user.id}` as any)}
                  >
                    <UserAvatar photoUrl={row.user.photoUrl} name={row.user.name} size={40} />
                    <Text numberOfLines={1} className="flex-1 ml-3 text-base text-gray-900 dark:text-zinc-100">
                      {row.user.name}
                    </Text>
                  </TouchableOpacity>
                  <Text className="text-base font-semibold text-gray-700 dark:text-zinc-300">{row.points}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}

function RuleRow({ icon, label, points, last }: { icon: string; label: string; points: number; last?: boolean }) {
  const c = useThemeColors();
  return (
    <View
      className={`flex-row items-center px-4 py-3 ${last ? '' : 'border-b border-gray-100 dark:border-zinc-800'}`}
    >
      <Icon name={icon as any} size={20} color={c.nexa} />
      <Text className="flex-1 ml-3 text-base text-gray-800 dark:text-zinc-200">{label}</Text>
      <Text className="text-base font-bold text-nexa dark:text-blue-400">+{points}</Text>
    </View>
  );
}
