import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import BottomSheet from "./BottomSheet";
import { Icon } from "./Icon";
import { RulesLink } from "./PointsSheets";
import { COUNTRIES } from "../lib/countries";
import {
  formatIban,
  isValidIban,
  monthName,
  requestReward,
  type MyReward,
} from "../lib/points";
import { useThemeColors } from "../lib/theme";

/**
 * Récompense du classement (13/12/2026) : carte en tête du segment Classement, puis formulaire
 * de demande (nom, prénom, IBAN, pays de résidence — règles de Hakan). Le serveur désigne les
 * gagnants et vérifie tout ; l'app n'affiche que ce qu'il renvoie.
 * ⚠️ Vocabulaire : « récompense », jamais « gain », « lot » ni « jeu ».
 */

/** Podium du RÉSULTAT d'un mois (13/12) : le trophée reste au mois en cours. 96 × 57 pt, @2x / @3x à côté. */
const PODIUM_IMG = require("../assets/images/podium.png");

const useFormats = (reward: MyReward) => {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const lang = i18n.language;
    const amount = new Intl.NumberFormat(lang, {
      style: "currency",
      currency: reward.currency,
      maximumFractionDigits: reward.amountCents % 100 ? 2 : 0,
    }).format(reward.amountCents / 100);
    const day = (iso: string) =>
      new Date(iso).toLocaleDateString(lang, { day: "numeric", month: "long" });
    return {
      amount,
      // « novembre 2026 » : l'ANNÉE aussi, pour ne jamais confondre avec le mois qui se joue.
      month: monthName(reward.month, lang),
      deadline: day(`${reward.deadline}T12:00:00`),
      paidOn: reward.paidAt ? day(reward.paidAt) : "",
      country: COUNTRIES.find((c) => c.code === reward.countryCode),
    };
  }, [i18n.language, reward]);
};

/**
 * `onPress` = la carte entière ; `onClaim` = le bouton « Recevoir » (par défaut, le même geste).
 * `showDaysLeft` : badge « X jours restants ! » épinglé sur la carte (en tête du Classement).
 */
export function RewardCard({
  reward,
  onPress,
  onClaim,
  showDaysLeft,
}: {
  reward: MyReward;
  onPress: () => void;
  onClaim?: () => void;
  showDaysLeft?: boolean;
}) {
  const { t } = useTranslation();
  const c = useThemeColors();
  const f = useFormats(reward);

  if (reward.status !== "available") {
    const paid = reward.status === "paid";
    return (
      <TouchableOpacity
        disabled={!onClaim}
        onPress={onPress}
        className="flex-row items-center bg-blue-50 dark:bg-blue-950 rounded-2xl px-4 py-3.5 mb-3"
        style={{ borderCurve: "continuous" }}
      >
        <Icon
          name={paid ? "checkmark-circle" : "time-outline"}
          size={26}
          color={c.nexa}
        />
        <View className="flex-1 ml-3">
          <Text className="text-base font-semibold text-gray-900 dark:text-zinc-100">
            {t(paid ? "rewards.paid_title" : "rewards.requested_title", {
              month: f.month,
            })}
          </Text>
          <Text className="text-sm text-gray-600 dark:text-zinc-300 mt-0.5">
            {paid
              ? t("rewards.paid_body", { amount: f.amount, date: f.paidOn })
              : t("rewards.requested_body", { amount: f.amount })}
          </Text>
        </View>
        {onClaim && <Icon name="chevron-forward" size={18} color={c.nexa} />}
      </TouchableOpacity>
    );
  }

  const daysLeft = showDaysLeft ? (reward.daysLeft ?? 0) : 0;
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      className={daysLeft > 0 ? "mt-3 mb-3" : "mb-3"}
    >
      <LinearGradient
        colors={["#E5A50A", "#9A6410"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: 24, borderCurve: "continuous", padding: 18 }}
      >
        <View className="flex-row items-center">
          <View className="flex-1">
            {/* « Récompense de novembre 2026 » en tête : c'est le mois ÉCOULÉ, pas celui qui se joue. */}
            <Text className="text-white/90 text-sm font-semibold">
              {t("rewards.card_kicker", { month: f.month })}
            </Text>
            <Text className="text-white text-3xl font-bold mt-1">
              {t("rewards.card_title", { amount: f.amount })}
            </Text>
            <Text className="text-white text-sm font-semibold mt-1">
              {/* Ordinal écrit à la main : « 1re » en français, que la règle générale « {{rank}}e » donnerait mal. */}
              {t(
                reward.rank === 1
                  ? "rewards.card_rank_first"
                  : "rewards.card_rank",
                {
                  rank: reward.rank,
                  country: f.country
                    ? `${f.country.flag} ${f.country.name}`
                    : reward.countryCode,
                },
              )}
            </Text>
            <Text className="text-white/90 text-sm mt-0.5">
              {t("rewards.card_deadline", { date: f.deadline })}
            </Text>
          </View>
          <Image
            source={PODIUM_IMG}
            style={{ width: 96, height: 57, marginLeft: 4 }}
            contentFit="contain"
          />
        </View>
        <TouchableOpacity
          onPress={onClaim ?? onPress}
          className="bg-white rounded-xl py-3 mt-4 items-center"
          style={{ borderCurve: "continuous" }}
        >
          <Text className="text-base font-bold" style={{ color: "#9A6410" }}>
            {t("rewards.cta")}
          </Text>
        </TouchableOpacity>
      </LinearGradient>
      {/* Badge épinglé sur le bord : le délai du 10 se voit sans lire la carte. */}
      {daysLeft > 0 && (
        <View
          className="absolute flex-row items-center rounded-full px-3 py-1"
          style={{ top: -11, right: 16, backgroundColor: "#DC2626" }}
        >
          <Icon name="time-outline" size={14} color="#FFFFFF" />
          <Text className="text-white text-xs font-bold ml-1">
            {t("rewards.days_left", { count: daysLeft })}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const ERRORS: Record<string, string> = {
  INVALID_IBAN: "rewards.error_iban",
  TOO_LATE: "rewards.error_too_late",
  ALREADY_REQUESTED: "rewards.error_already",
};

export function RewardSheet({
  reward,
  visible,
  onClose,
  onDone,
}: {
  reward: MyReward;
  visible: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const c = useThemeColors();
  const f = useFormats(reward);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [iban, setIban] = useState("");
  const [residence, setResidence] = useState(reward.countryCode);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const ibanComplete = iban.replace(/\s/g, "").length >= 15;
  const ibanOk = isValidIban(iban);
  const ready = firstName.trim() && lastName.trim() && ibanOk && !busy;
  const country = COUNTRIES.find((x) => x.code === residence);
  const filtered = COUNTRIES.filter((x) =>
    x.name.toLowerCase().includes(search.toLowerCase()),
  );

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await requestReward(reward.id, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        iban: iban.replace(/\s/g, ""),
        residenceCountry: residence,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {},
      );
      setIban("");
      onDone();
    } catch (e) {
      const msg = (e as Error).message;
      Alert.alert(t(ERRORS[msg] ?? "rewards.error_failed"));
      if (msg === "TOO_LATE" || msg === "ALREADY_REQUESTED") onDone();
    } finally {
      setBusy(false);
    }
  };

  const input =
    "border border-gray-300 dark:border-zinc-700 rounded-xl px-4 py-3 text-base text-gray-900 dark:text-zinc-100 bg-white dark:bg-zinc-900";

  return (
    <BottomSheet visible={visible} onClose={onClose} avoidKeyboard>
      <View className="px-5 pt-1 pb-10">
        <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100">
          {t("rewards.form_title", { amount: f.amount })}
        </Text>
        <Text className="text-sm text-gray-600 dark:text-zinc-300 mt-1.5 mb-4">
          {t("rewards.form_intro")}
        </Text>

        <View className="flex-row gap-2">
          <TextInput
            value={firstName}
            onChangeText={setFirstName}
            placeholder={t("rewards.first_name")}
            placeholderTextColor={c.faint}
            autoComplete="given-name"
            textContentType="givenName"
            className={`${input} flex-1`}
          />
          <TextInput
            value={lastName}
            onChangeText={setLastName}
            placeholder={t("rewards.last_name")}
            placeholderTextColor={c.faint}
            autoComplete="family-name"
            textContentType="familyName"
            className={`${input} flex-1`}
          />
        </View>

        <TextInput
          value={iban}
          onChangeText={(v) => setIban(formatIban(v))}
          placeholder={t("rewards.iban_placeholder")}
          placeholderTextColor={c.faint}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={42}
          className={`${input} mt-2 font-mono`}
          style={
            ibanComplete && !ibanOk ? { borderColor: "#DC2626" } : undefined
          }
        />
        {ibanComplete && !ibanOk && (
          <Text className="text-xs text-red-600 mt-1">
            {t("rewards.error_iban")}
          </Text>
        )}

        <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-4 mb-1.5">
          {t("rewards.residence")}
        </Text>
        <TouchableOpacity
          onPress={() => setPicking((p) => !p)}
          className={`${input} flex-row items-center`}
        >
          <Text className="text-xl mr-2">{country?.flag ?? "🏳️"}</Text>
          <Text className="flex-1 text-base text-gray-900 dark:text-zinc-100">
            {country?.name ?? residence}
          </Text>
          <Icon
            name={picking ? "chevron-up" : "chevron-down"}
            size={16}
            color={c.muted}
          />
        </TouchableOpacity>
        {picking && (
          <View
            className="border border-gray-200 dark:border-zinc-800 rounded-xl mt-1.5"
            style={{ height: 220 }}
          >
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={t("rewards.search_country")}
              placeholderTextColor={c.faint}
              className="px-4 py-2.5 text-base text-gray-900 dark:text-zinc-100 border-b border-gray-200 dark:border-zinc-800"
            />
            <FlatList
              data={filtered}
              keyExtractor={(x) => x.code}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <TouchableOpacity
                  onPress={() => {
                    setResidence(item.code);
                    setPicking(false);
                    setSearch("");
                  }}
                  className="flex-row items-center px-4 py-2.5"
                >
                  <Text className="text-lg mr-2">{item.flag}</Text>
                  <Text className="text-base text-gray-900 dark:text-zinc-100">
                    {item.name}
                  </Text>
                </TouchableOpacity>
              )}
            />
          </View>
        )}

        <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-4">
          {t("rewards.privacy_note", { date: f.deadline })}
        </Text>
        <View className="-mx-5">
          <RulesLink onPress={onClose} />
        </View>

        <TouchableOpacity
          onPress={submit}
          disabled={!ready}
          className={`rounded-xl py-3.5 mt-4 items-center ${ready ? "bg-nexa" : "bg-gray-300 dark:bg-zinc-700"}`}
          style={{ borderCurve: "continuous" }}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text className="text-white text-base font-semibold">
              {t("rewards.submit")}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </BottomSheet>
  );
}
