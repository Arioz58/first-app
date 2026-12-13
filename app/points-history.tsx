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
import { Icon, type IconName } from "../components/Icon";
import {
  fetchPointsHistory,
  monthName,
  type PointsHistory,
  type PointsItem,
} from "../lib/points";
import { useThemeColors } from "../lib/theme";

const ACTION_ICON: Record<string, IconName> = {
  daily_login: "sunny-outline",
  profile_complete: "person-circle-outline",
  referral_sponsor: "person-add",
  referral_referee: "person-add",
};

/**
 * MES POINTS DU MOIS (13/12/2026) — ouvert depuis la carte du mois en cours (segment
 * Classement). Tout vient de `GET /points/history` : rien n'est recalculé ici.
 *
 * - « En cours » : parrainages qui attendent les jours d'activité du filleul ;
 * - historique dans l'ordre CHRONOLOGIQUE (demande de Berke), chaque ligne avec son statut :
 *   obtenu, réduit ou refusé par le plafond du jour, parrainage expiré.
 * ⚠️ Le gel au classement n'apparaît jamais ici (aucune sanction visible, décision de Hakan).
 */
export default function PointsHistoryScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const c = useThemeColors();
  const [data, setData] = useState<PointsHistory | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchPointsHistory());
      setError(false);
    } catch {
      setError(true);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const lang = i18n.language;
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(lang, { day: "numeric", month: "long" });
  const when = (iso: string) =>
    `${day(iso)} · ${new Date(iso).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" })}`;

  const label = (item: Pick<PointsItem, "action" | "peer">) =>
    item.action === "referral_sponsor" || item.action === "referral_referee"
      ? item.peer
        ? t(`points_history.${item.action}`, { name: item.peer })
        : t(`points_history.${item.action}_anon`)
      : t(`points_history.${item.action}`, { defaultValue: item.action });

  const statusLine = (item: PointsItem) => {
    if (item.status === "earned") return t("points_history.status_earned");
    if (item.status === "partial") return t("points_history.status_partial");
    if (item.reason === "referral_expired" && item.progress) {
      return t("points_history.refused_referral", item.progress);
    }
    return t("points_history.refused_cap");
  };

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-zinc-950">
      <View className="flex-row items-center px-4 py-3 border-b border-gray-100 dark:border-zinc-800">
        <TouchableOpacity onPress={() => router.back()} className="mr-3">
          <Icon name="arrow-back" size={24} color={c.nexa} />
        </TouchableOpacity>
        <Text className="text-xl font-semibold text-gray-900 dark:text-zinc-100">
          {t("points_history.title")}
        </Text>
      </View>

      {!data ? (
        <View className="flex-1 items-center justify-center px-10">
          {error ? (
            <Text className="text-gray-500 dark:text-zinc-400 text-center">
              {t("community.join_failed")}
            </Text>
          ) : (
            <ActivityIndicator color={c.nexa} />
          )}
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
          {/* Le mois et son total : le même que sur la carte du classement. */}
          <Text className="text-sm font-semibold text-nexa dark:text-blue-400">
            {monthName(data.month, lang, true)} · {t("community.month_current")}
          </Text>
          <Text className="text-4xl font-bold text-gray-900 dark:text-zinc-100 mt-1">
            {t("community.pts", { count: data.total })}
          </Text>
          <Text className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
            {t("points_history.total")}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-3">
            {t("points_history.cap", { cap: data.dailyCap })}
          </Text>

          {data.pending.length > 0 && (
            <>
              <SectionTitle>{t("points_history.pending")}</SectionTitle>
              <Card>
                {data.pending.map((p, i) => (
                  <Row
                    key={p.id}
                    first={i === 0}
                    icon="time-outline"
                    iconColor={c.muted}
                    title={t(
                      p.role === "sponsor"
                        ? "points_history.pending_sponsor"
                        : "points_history.pending_referee",
                      {
                        name: p.peer,
                      },
                    )}
                    subtitle={t("points_history.progress", {
                      ...p.progress,
                      date: day(p.until),
                    })}
                    status={t("points_history.status_pending")}
                    statusTone="muted"
                    value={`+${p.points}`}
                    valueTone="muted"
                    progress={p.progress.done / Math.max(1, p.progress.needed)}
                  />
                ))}
              </Card>
            </>
          )}

          <SectionTitle>{t("points_history.history")}</SectionTitle>
          {data.items.length === 0 ? (
            <Text className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
              {t("points_history.empty")}
            </Text>
          ) : (
            <Card>
              {data.items.map((item, i) => (
                <Row
                  key={item.id}
                  first={i === 0}
                  icon={
                    item.status === "refused"
                      ? "close-circle"
                      : (ACTION_ICON[item.action] ?? "checkmark-circle")
                  }
                  iconColor={item.status === "refused" ? c.muted : c.nexa}
                  title={label(item)}
                  subtitle={when(item.at)}
                  status={statusLine(item)}
                  statusTone={item.status === "earned" ? "good" : "muted"}
                  value={
                    item.status === "refused"
                      ? `+${item.full}`
                      : `+${item.points}`
                  }
                  valueTone={item.status === "refused" ? "struck" : "strong"}
                />
              ))}
            </Card>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400 mt-6 mb-2 px-1">
      {children}
    </Text>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <View
      className="bg-gray-50 dark:bg-zinc-900 rounded-2xl px-4"
      style={{ borderCurve: "continuous" }}
    >
      {children}
    </View>
  );
}

function Row({
  first,
  icon,
  iconColor,
  title,
  subtitle,
  status,
  statusTone,
  value,
  valueTone,
  progress,
}: {
  first: boolean;
  icon: IconName;
  iconColor: string;
  title: string;
  subtitle: string;
  status: string;
  statusTone: "good" | "muted";
  value: string;
  valueTone: "strong" | "muted" | "struck";
  progress?: number;
}) {
  return (
    <View
      className={`flex-row items-center py-3 ${first ? "" : "border-t border-gray-200 dark:border-zinc-800"}`}
    >
      <Icon name={icon} size={24} color={iconColor} />
      <View className="flex-1 ml-3">
        <Text
          className="text-base font-semibold text-gray-900 dark:text-zinc-100"
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
          {subtitle}
        </Text>
        {progress !== undefined && (
          <View className="h-1.5 rounded-full bg-gray-200 dark:bg-zinc-800 mt-1.5 overflow-hidden">
            <View
              className="h-full rounded-full bg-nexa"
              style={{ width: `${Math.min(1, progress) * 100}%` }}
            />
          </View>
        )}
        <Text
          className={`text-xs font-semibold mt-1 ${statusTone === "good" ? "text-nexa dark:text-blue-400" : "text-gray-500 dark:text-zinc-400"}`}
        >
          {status}
        </Text>
      </View>
      <Text
        className={`text-base font-bold ml-3 ${
          valueTone === "strong"
            ? "text-gray-900 dark:text-zinc-100"
            : "text-gray-400 dark:text-zinc-500"
        }`}
        style={
          valueTone === "struck"
            ? { textDecorationLine: "line-through" }
            : undefined
        }
      >
        {value}
      </Text>
    </View>
  );
}
