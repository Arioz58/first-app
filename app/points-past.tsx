import { useFocusEffect } from "@react-navigation/native";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import {
  FinalPodiumBoard,
  FinalTitle,
  PastMonthResult,
} from "../components/PastMonth";
import { RewardCard, RewardSheet } from "../components/RewardClaim";
import {
  fetchFinalBoard,
  fetchMyReward,
  monthName,
  type FinalBoard,
  type MyReward,
} from "../lib/points";
import { getUserId } from "../lib/storage";
import { useThemeColors } from "../lib/theme";

/**
 * LE MOIS ÉCOULÉ (13/12/2026), ouvert depuis son résumé en tête du Classement (du 1er au 10) :
 * ma récompense (ou ma place finale), puis le classement final du pays — celui qui a désigné
 * les gagnants (`GET /points/leaderboard/final`).
 */
export default function PointsPastScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const c = useThemeColors();
  const [final, setFinal] = useState<FinalBoard | null>(null);
  const [reward, setReward] = useState<MyReward | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);

  useEffect(() => {
    getUserId()
      .then(setMyId)
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    const [f, r] = await Promise.all([fetchFinalBoard(), fetchMyReward()]);
    setFinal(f);
    setReward(r);
    setLoaded(true);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const isOpen = final?.open === true;

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-zinc-950">
      <View className="flex-row items-center px-4 py-3 border-b border-gray-100 dark:border-zinc-800">
        <TouchableOpacity onPress={() => router.back()} className="mr-3">
          <Icon name="arrow-back" size={24} color={c.nexa} />
        </TouchableOpacity>
        <View>
          <Text className="text-xl font-semibold text-gray-900 dark:text-zinc-100">
            {final ? monthName(final.month, i18n.language, true) : ""}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-zinc-400">
            {t("community.month_past")}
          </Text>
        </View>
      </View>

      {!loaded ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={c.nexa} />
        </View>
      ) : !isOpen || !final?.open ? (
        // Après le 10 (ou serveur injoignable) : plus rien à montrer ici.
        <View className="flex-1 items-center justify-center px-10">
          <Text className="text-gray-500 dark:text-zinc-400 text-center">
            {t("community.join_failed")}
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load();
              }}
            />
          }
        >
          {reward && reward.month === final.month ? (
            <RewardCard
              reward={reward}
              onPress={() => setClaimOpen(true)}
              showDaysLeft
            />
          ) : (
            <PastMonthResult final={final} />
          )}
          {final.enrolled && final.top.length > 0 && (
            <>
              <FinalTitle final={final} />
              <FinalPodiumBoard rows={final.top} myId={myId} />
            </>
          )}
        </ScrollView>
      )}

      {reward && (
        <RewardSheet
          reward={reward}
          visible={claimOpen}
          onClose={() => setClaimOpen(false)}
          onDone={() => {
            setClaimOpen(false);
            load();
          }}
        />
      )}
    </SafeAreaView>
  );
}
