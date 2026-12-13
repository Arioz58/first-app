import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect } from "@react-navigation/native";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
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
} from "react-native";
import { Icon } from "./Icon";
import { HowToEarnSheet, ReferralSheet } from "./PointsSheets";
import { RewardCard, RewardSheet } from "./RewardClaim";
import { PastMonthSummary, RankList } from "./PastMonth";
import { TAB_BAR_CLEARANCE, underHeaderScroll } from "../lib/layout";
import {
  fetchFinalBoard,
  fetchLeaderboard,
  fetchMyPoints,
  fetchMyReward,
  flagOf,
  joinLeaderboard,
  monthName,
  type FinalBoard,
  type Leaderboard,
  type LeaderboardScope,
  type MyPoints,
  type MyReward,
} from "../lib/points";
import { getUserId } from "../lib/storage";
import { useThemeColors } from "../lib/theme";

/** Trophée de la carte (12/12), 80 × 74 pt — fichiers @2x / @3x à côté. */
const CUP = require("../assets/images/cup.png");
const CUP_STYLE = { width: 80, height: 74, marginLeft: 8 };

/**
 * Carte de ma place : bleue par défaut, OR / ARGENT / BRONZE sur le podium (12/12), avec le
 * trophée assorti. Dégradés assez sombres pour que le texte blanc reste lisible.
 * Trophées argent et bronze recolorés depuis l'or (seuls les tons dorés changent, socle intact).
 */
const CARD_STYLES: { colors: [string, string]; cup: number }[] = [
  { colors: ["#E5A50A", "#9A6410"], cup: CUP },
  {
    colors: ["#94A3B8", "#475569"],
    cup: require("../assets/images/cup_silver.png"),
  },
  {
    colors: ["#C27A3E", "#7A3E14"],
    cup: require("../assets/images/cup_bronze.png"),
  },
];
const BLUE_CARD = {
  colors: ["#3B82F6", "#1E3A8A"] as [string, string],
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
export default function CommunityPanel({
  topInset = 0,
}: {
  topInset?: number;
}) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  const [me, setMe] = useState<MyPoints | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [scope, setScope] = useState<LeaderboardScope>("country");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [joining, setJoining] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [referralOpen, setReferralOpen] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  // Récompense du mois écoulé (13/12), affichée du 1er au 10 puis tant qu'elle est en cours ou versée.
  const [reward, setReward] = useState<MyReward | null>(null);
  const [rewardOpen, setRewardOpen] = useState(false);
  // Mois écoulé (13/12) : son classement final, affiché du 1er au 10 en tête de colonne.
  const [final, setFinal] = useState<FinalBoard | null>(null);

  useEffect(() => {
    getUserId()
      .then(setMyId)
      .catch(() => {});
  }, []);

  const load = useCallback(async (s: LeaderboardScope) => {
    try {
      const [m, b, r, f] = await Promise.all([
        fetchMyPoints(),
        fetchLeaderboard(s),
        fetchMyReward(),
        fetchFinalBoard(),
      ]);
      setMe(m);
      setBoard(b);
      setReward(r);
      setFinal(f);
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
    fetchLeaderboard(s)
      .then(setBoard)
      .catch(() => {});
  };

  const join = async () => {
    setJoining(true);
    const r = await joinLeaderboard();
    setJoining(false);
    if (r.ok) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      if (r.appliesFrom === "next_month")
        Alert.alert(t("community.city_next_month", { city: r.cityName }));
      load(scope);
    } else if (r.reason === "denied") {
      Alert.alert(t("community.location_denied"), undefined, [
        { text: t("cancel"), style: "cancel" },
        ...(r.canAskAgain
          ? []
          : [
              {
                text: t("community.open_settings"),
                onPress: () => Linking.openSettings(),
              },
            ]),
      ]);
    } else {
      Alert.alert(
        t(
          r.reason === "not_found"
            ? "community.city_not_found"
            : "community.join_failed",
        ),
      );
    }
  };

  if (loading && !me) {
    return (
      <View
        className="flex-1 items-center justify-center"
        style={{ paddingTop: topInset }}
      >
        <ActivityIndicator color={c.nexa} />
      </View>
    );
  }
  if (!me) {
    return (
      <View
        className="flex-1 items-center justify-center px-10"
        style={{ paddingTop: topInset }}
      >
        <Text className="text-gray-500 dark:text-zinc-400 text-center">
          {t("community.join_failed")}
        </Text>
      </View>
    );
  }

  // « Décembre 2026 » : toujours le mois ET l'année, pour ne pas confondre avec le mois écoulé.
  const monthTitle = monthName(me.month.key, i18n.language, true);
  const pastOpen = final?.open === true;
  const openHistory = () => router.push("/points-history" as any);

  // En-tête de la carte du mois en cours : le mois, ses points, et l'accès au détail.
  const monthHeader = (
    <View className="flex-row items-center">
      <Text className="flex-1 text-white/85 text-sm font-semibold">
        {t("community.card_points")}
      </Text>
      <Text className="text-white text-sm font-semibold mr-0.5">
        {t("community.see_detail")}
      </Text>
      <Icon name="chevron-forward" size={16} color="#FFFFFF" />
    </View>
  );
  /** Titre au-dessus de chaque carte (13/12) : « Résultat : Novembre 2026 », « En cours : … ». */
  const sectionTitle = (text: string) => (
    <Text className="text-2xl font-bold text-gray-900 dark:text-zinc-100 mt-1 mb-3 px-1">
      {text}
    </Text>
  );
  const currentTitle = sectionTitle(
    t("community.section_current", { month: monthTitle }),
  );

  const myRank =
    board && board.enrolled && !board.optOut ? board.me.rank : null;
  const myCard = (myRank && CARD_STYLES[myRank - 1]) || BLUE_CARD;

  // Bandeau parrainage : la seule action de la page qui fait monter au classement. Placé JUSTE
  // SOUS la carte (12/12) : en bas d'un top 100, personne ne le verrait.
  const inviteBanner = (
    <TouchableOpacity
      onPress={() => setReferralOpen(true)}
      className="flex-row items-center bg-blue-50 dark:bg-blue-950 rounded-2xl px-4 py-3.5 mt-3"
      style={{ borderCurve: "continuous" }}
    >
      <Icon name="person-add" size={22} color={c.nexa} />
      <Text className="flex-1 ml-3 text-base font-semibold text-gray-900 dark:text-zinc-100">
        {t("community.invite_banner", { points: me.rules.referral_sponsor })}
      </Text>
      <Icon name="chevron-forward" size={18} color={c.nexa} />
    </TouchableOpacity>
  );

  const scroll = underHeaderScroll(topInset, TAB_BAR_CLEARANCE + 16);

  return (
    <>
      <ScrollView
        {...scroll}
        // Marge sous la partie fixe (13/12) : sans elle, le premier titre s'y collait.
        contentContainerStyle={{
          ...scroll.contentContainerStyle,
          paddingTop: (scroll.contentContainerStyle.paddingTop ?? 0) + 16,
        }}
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
        {/* Du 1er au 10 (13/12) : le mois ÉCOULÉ en tête de colonne, le mois en cours dessous. */}
        {pastOpen && final?.open && (
          <>
            {sectionTitle(
              t("community.section_past", {
                month: monthName(final.month, i18n.language, true),
              }),
            )}
            <PastMonthSummary
              final={final}
              reward={reward}
              onClaim={() => setRewardOpen(true)}
            />
          </>
        )}
        <>
          {/* Hors du 1er-10 : seule une demande envoyée ou versée reste visible, avec son mois. */}
          {!pastOpen && reward && (
            <RewardCard reward={reward} onPress={() => setRewardOpen(true)} />
          )}

          {board && board.enrolled ? (
            <>
              {/* Le mois en cours (13/12) : « Décembre 2026 », ses points, ma place ; appui = détail. */}
              {currentTitle}
              <TouchableOpacity activeOpacity={0.85} onPress={openHistory}>
                <LinearGradient
                  colors={myCard.colors}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{
                    borderRadius: 24,
                    borderCurve: "continuous",
                    padding: 20,
                  }}
                >
                  {monthHeader}
                  <View className="flex-row items-center mt-1">
                    <View className="flex-1">
                      <Text className="text-white text-4xl font-bold">
                        {t("community.pts", { count: me.month.points })}
                      </Text>
                      <Text className="text-white/90 text-base font-semibold mt-1">
                        {board.optOut
                          ? t("community.opted_out")
                          : board.me.rank
                            ? t("community.my_rank", { rank: board.me.rank })
                            : t("community.no_rank")}
                      </Text>
                    </View>
                    <Image
                      source={myCard.cup}
                      style={CUP_STYLE}
                      resizeMode="contain"
                    />
                  </View>
                  <DailyGauge earned={me.today.earned} cap={me.today.cap} />
                </LinearGradient>
              </TouchableOpacity>

              {/* Récompenses + barème (ⓘ) sur une ligne */}
              <TouchableOpacity
                onPress={() => setHowOpen(true)}
                className="flex-row items-center mt-2 px-1 py-1"
              >
                <Text className="flex-1 text-xs text-gray-500 dark:text-zinc-400">
                  {!board.rewardsEligible
                    ? t("community.rewards_no")
                    : board.rewardWinners
                      ? t("community.rewards_top", {
                          count: board.rewardWinners,
                        })
                      : t("community.rewards_yes")}
                </Text>
                <Icon
                  name="information-circle-outline"
                  size={18}
                  color={c.muted}
                />
              </TouchableOpacity>
              {inviteBanner}

              {board.optOut && (
                <TouchableOpacity
                  onPress={() => router.push("/privacy" as any)}
                  className="px-1"
                >
                  <Text className="text-nexa dark:text-blue-400 text-sm font-semibold">
                    {t("community.opt_back_in")}
                  </Text>
                </TouchableOpacity>
              )}

              {/* Ville / pays : juste au-dessus de la liste qu'il filtre (13/12). */}
              <View className="flex-row bg-gray-100 dark:bg-zinc-800 rounded-full p-1 mt-4">
                {(["city", "country"] as const).map((s) => (
                  <TouchableOpacity
                    key={s}
                    onPress={() => switchScope(s)}
                    className={`flex-1 items-center py-2 rounded-full ${scope === s ? "bg-white dark:bg-zinc-950" : ""}`}
                  >
                    <Text
                      numberOfLines={1}
                      className={`text-sm font-semibold ${scope === s ? "text-nexa dark:text-blue-400" : "text-gray-500 dark:text-zinc-400"}`}
                    >
                      {s === "city"
                        ? board.cityName
                        : `${flagOf(board.countryCode)} ${t("community.scope_country")}`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Le classement */}
              {board.top.length === 0 ? (
                <Text className="text-sm text-gray-500 dark:text-zinc-400 text-center my-8">
                  {t("community.empty")}
                </Text>
              ) : (
                <RankList key={scope} rows={board.top} myId={myId} />
              )}
            </>
          ) : (
            /* Pas encore inscrit (12/12) : ses points comptent déjà, on l'invite à les faire valoir. */
            <>
              {currentTitle}
              <TouchableOpacity activeOpacity={0.85} onPress={openHistory}>
                <LinearGradient
                  colors={["#3B82F6", "#1E3A8A"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{
                    borderRadius: 24,
                    borderCurve: "continuous",
                    padding: 20,
                  }}
                >
                  {monthHeader}
                  <View className="flex-row items-center mt-1">
                    <View className="flex-1">
                      <Text className="text-white text-4xl font-bold">
                        {t("community.pts", { count: me.month.points })}
                      </Text>
                    </View>
                    <Image
                      source={CUP}
                      style={CUP_STYLE}
                      resizeMode="contain"
                    />
                  </View>
                  <DailyGauge earned={me.today.earned} cap={me.today.cap} />
                  <Text className="text-white text-base mt-3 leading-6">
                    {t("community.join_teaser")}
                  </Text>
                  <TouchableOpacity
                    onPress={join}
                    disabled={joining}
                    className="mt-4 bg-white rounded-full py-3 flex-row items-center justify-center"
                  >
                    {joining && (
                      <ActivityIndicator
                        color={c.nexa}
                        size="small"
                        style={{ marginRight: 8 }}
                      />
                    )}
                    <Text className="text-nexa font-semibold text-base">
                      {t("community.join")}
                    </Text>
                  </TouchableOpacity>
                </LinearGradient>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setHowOpen(true)}
                className="flex-row items-center mt-2 px-1 py-1"
              >
                <Text className="flex-1 text-xs text-gray-500 dark:text-zinc-400">
                  {t("community.location_note")}
                </Text>
                <Icon
                  name="information-circle-outline"
                  size={18}
                  color={c.muted}
                />
              </TouchableOpacity>

              {inviteBanner}
            </>
          )}
        </>
      </ScrollView>

      <HowToEarnSheet
        visible={howOpen}
        onClose={() => setHowOpen(false)}
        me={me}
      />
      {reward && (
        <RewardSheet
          reward={reward}
          visible={rewardOpen}
          onClose={() => setRewardOpen(false)}
          onDone={() => {
            setRewardOpen(false);
            load(scope);
          }}
        />
      )}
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
          {full ? t("community.cap_reached") : t("community.today_gauge")}
        </Text>
        <Text className="text-white text-sm font-semibold">
          {earned} / {t("community.pts", { count: cap })}
        </Text>
      </View>
      <View className="h-1.5 rounded-full bg-white/25 mt-1.5 overflow-hidden">
        <View
          className="h-full rounded-full bg-white"
          style={{ width: `${ratio * 100}%` }}
        />
      </View>
    </View>
  );
}
