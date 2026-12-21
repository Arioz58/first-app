import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Pressable, Text, TouchableOpacity, View } from "react-native";
import { Icon } from "./Icon";
import { RewardCard } from "./RewardClaim";
import { UserAvatar } from "./UserAvatar";
import {
  flagOf,
  monthName,
  type FinalBoard,
  type LeaderboardRow,
  type MyReward,
} from "../lib/points";
import { useThemeColors } from "../lib/theme";

/** Couleurs du podium (or, argent, bronze) — le reste du classement reste en gris. */
const PODIUM = ["#D97706", "#64748B", "#B45309"];

/** Lignes affichées avant « Afficher le classement complet » (12/12) ; le serveur en renvoie 100. */
const TOP_PREVIEW = 10;

/** Petit trophée au-dessus du 1er (même dessin que la carte du mois en cours). */
const CUP_SMALL = require("../assets/images/cup.png");

type OpenFinal = Extract<FinalBoard, { open: true }>;

/**
 * Où mène l'appui sur une ligne du classement (21/12, retour de Hakan : « on n'est pas un site
 * de rencontre »). Ma ligne → mon profil, un AMI → son profil, un inconnu → nulle part : le
 * classement montre des gens de sa ville qu'on ne connaît pas, il ne doit pas servir à les
 * ajouter, leur écrire ou les appeler. Le serveur ne rend d'ailleurs plus leur identifiant
 * (`anon-<rang>`, `rankedRows` côté backend) : ce test n'est que l'affichage.
 */
const profileHref = (row: LeaderboardRow, mine: boolean) =>
  mine ? "/(tabs)/profile" : row.user.friend ? `/user/${row.user.id}` : null;

/**
 * Lignes d'un classement (mois en cours ou final du mois écoulé) : top 10, puis les 100.
 * Ma ligne est surlignée en bleu (12/12) : dans un top 100, on se retrouve d'un coup d'œil.
 */
export function RankList({
  rows,
  myId,
}: {
  rows: LeaderboardRow[];
  myId: string | null;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  const [open, setOpen] = useState(false);
  return (
    <View className="mt-2">
      {(open ? rows : rows.slice(0, TOP_PREVIEW)).map((row) => {
        const mine = row.user.id === myId;
        return (
          <TouchableOpacity
            key={row.user.id}
            className={`flex-row items-center py-2.5 -mx-2 px-2 rounded-2xl ${mine ? "bg-nexa dark:bg-blue-700" : ""}`}
            style={{ borderCurve: "continuous" }}
            disabled={!profileHref(row, mine)}
            onPress={() => {
              const href = profileHref(row, mine);
              if (href) router.push(href as any);
            }}
          >
            <Text
              className="w-9 text-center text-base font-bold"
              style={{
                color: mine ? "#FFFFFF" : (PODIUM[row.rank - 1] ?? c.muted),
              }}
            >
              {row.rank}
            </Text>
            {/* Liseré blanc sur ma ligne : l'avatar par défaut (initiale sur bleu) s'y fondrait. */}
            <View
              style={
                mine
                  ? {
                      borderWidth: 2,
                      borderColor: "#FFFFFF",
                      borderRadius: 999,
                    }
                  : undefined
              }
            >
              <UserAvatar
                photoUrl={row.user.photoUrl}
                name={row.user.name}
                size={mine ? 36 : 40}
              />
            </View>
            <Text
              numberOfLines={1}
              className={`flex-1 ml-3 text-base ${mine ? "font-bold text-white" : "text-gray-900 dark:text-zinc-100"}`}
            >
              {mine
                ? t("community.you", { name: row.user.name })
                : row.user.name}
            </Text>
            <Text
              className={`text-base font-semibold ${mine ? "text-white" : "text-gray-700 dark:text-zinc-300"}`}
            >
              {row.points}
            </Text>
          </TouchableOpacity>
        );
      })}
      {!open && rows.length > TOP_PREVIEW && (
        <TouchableOpacity
          onPress={() => setOpen(true)}
          className="mt-2 py-3 items-center rounded-2xl bg-gray-100 dark:bg-zinc-800"
          style={{ borderCurve: "continuous" }}
        >
          <Text className="text-nexa dark:text-blue-400 text-base font-semibold">
            {t("community.show_full")}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

/** « Tu as fini 32ᵉ en novembre 2026 » (ou « pas classé »). */
const resultLine = (t: TFunction, final: OpenFinal, month: string) =>
  final.enrolled && final.me.rank
    ? t(
        final.me.rank === 1
          ? "community.final_rank_first"
          : "community.final_rank",
        {
          rank: final.me.rank,
          month,
        },
      )
    : t("community.final_unranked", { month });

/**
 * EN TÊTE DU CLASSEMENT, du 1er au 10 (13/12) : le résultat du mois écoulé, AU-DESSUS du mois
 * en cours (une colonne, pas d'onglets). Récompensé = la carte dorée et son badge « X jours
 * restants » ; sinon une ligne simple. Un appui ouvre la page du mois écoulé (`points-past`).
 */
export function PastMonthSummary({
  final,
  reward,
  onClaim,
}: {
  final: OpenFinal;
  reward: MyReward | null;
  onClaim: () => void;
}) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  const open = () => router.push("/points-past" as any);
  const month = monthName(final.month, i18n.language);

  if (reward && reward.month === final.month) {
    return (
      <RewardCard
        reward={reward}
        onPress={open}
        onClaim={onClaim}
        showDaysLeft
      />
    );
  }
  return (
    <TouchableOpacity
      onPress={open}
      className="flex-row items-center bg-gray-100 dark:bg-zinc-900 rounded-2xl px-4 py-3.5 mb-3"
      style={{ borderCurve: "continuous" }}
    >
      <View className="flex-1">
        <Text className="text-base font-semibold text-gray-900 dark:text-zinc-100">
          {resultLine(t, final, month)}
        </Text>
        <Text className="text-sm text-nexa dark:text-blue-400 mt-0.5">
          {t("community.see_final")}
        </Text>
      </View>
      <Icon name="chevron-forward" size={18} color={c.muted} />
    </TouchableOpacity>
  );
}

/** Ma place finale, sur la page du mois écoulé, quand je n'ai pas de récompense. */
export function PastMonthResult({ final }: { final: OpenFinal }) {
  const { t, i18n } = useTranslation();
  const month = monthName(final.month, i18n.language);
  return (
    <View
      className="bg-gray-100 dark:bg-zinc-900 rounded-3xl p-5 mb-3"
      style={{ borderCurve: "continuous" }}
    >
      <Text className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
        {resultLine(t, final, month)}
      </Text>
      {final.enrolled && final.me.points > 0 && (
        <Text className="text-base text-gray-700 dark:text-zinc-300 mt-1">
          {t("community.final_points", { points: final.me.points })}
        </Text>
      )}
      {final.enrolled && (
        <Text className="text-sm text-gray-500 dark:text-zinc-400 mt-2">
          {final.rewardWinners > 0
            ? t("community.final_winners", { count: final.rewardWinners })
            : t("community.final_no_rewards", { month })}
        </Text>
      )}
    </View>
  );
}

/** Titre « Classement final de novembre 2026 🇫🇷 ». */
export function FinalTitle({ final }: { final: OpenFinal }) {
  const { t, i18n } = useTranslation();
  if (!final.enrolled) return null;
  return (
    <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 mt-2 px-1">
      {t("community.final_title", {
        month: monthName(final.month, i18n.language),
      })}{" "}
      {flagOf(final.countryCode)}
    </Text>
  );
}

// ─── Classement final avec podium (13/12) ─────────────────────────────────────────────────

/** Hauteur des blocs (dessus compris) : le 1er domine, comme sur un vrai podium. */
const BLOCK_HEIGHT = [150, 116, 96];
const BLOCK_TOP = 16; // épaisseur du dessus en perspective

/** Blocs « verre fumé » (13/12, sur le modèle fourni par Berke) : clair et sombre. */
const BLOCK = {
  dark: {
    top: "#5B5C66",
    body: ["#3B3C45", "#25262C", "#09090B"] as [string, string, string],
    digit: "#C7C8D0",
    pill: "#1F1F23",
    pillBorder: "#34343B",
  },
  light: {
    top: "#E9E9EE",
    body: ["#D6D6DC", "#E9E9ED", "#FFFFFF"] as [string, string, string],
    digit: "#8B8B96",
    pill: "#F4F4F5",
    pillBorder: "#E4E4E7",
  },
};

/**
 * LE CLASSEMENT FINAL DU MOIS ÉCOULÉ (page `points-past`) : podium des 3 premiers (2 · 1 · 3),
 * places 4 à 10 en grand, la suite en taille normale, dans une carte arrondie.
 * ⚠️ Photos : déjà filtrées par le serveur selon `privacyPhoto` (`maskPhotos`) — `null` = initiale.
 * Le profil ouvert au toucher est lui aussi filtré par le serveur (`GET /users/:id/profile`).
 */
export function FinalPodiumBoard({
  rows,
  myId,
}: {
  rows: LeaderboardRow[];
  myId: string | null;
}) {
  const top3 = rows.slice(0, 3);
  // Ordre visuel : 2ᵉ à gauche, 1ᵉʳ au centre, 3ᵉ à droite. Blocs JOINTIFS (pas d'espace).
  const slots = [top3[1], top3[0], top3[2]];
  const rest = rows.slice(3);
  return (
    <View>
      {/* Hauteur réservée d'avance : les blocs montent sans pousser la liste en dessous. */}
      <View
        className="flex-row items-end mt-6 -mx-1"
        style={{ minHeight: 330 }}
      >
        {slots.map((row, i) => (
          <View key={row?.user.id ?? `empty-${i}`} className="flex-1">
            {row && <PodiumColumn row={row} mine={row.user.id === myId} />}
          </View>
        ))}
      </View>
      {rest.length > 0 && (
        <View
          className="bg-gray-50 dark:bg-zinc-900 rounded-3xl px-4 py-2 -mt-2"
          style={{ borderCurve: "continuous" }}
        >
          {rest.slice(0, 7).map((row) => (
            <BoardRow
              key={row.user.id}
              row={row}
              mine={row.user.id === myId}
              big
            />
          ))}
          {rest.slice(7).map((row) => (
            <BoardRow key={row.user.id} row={row} mine={row.user.id === myId} />
          ))}
        </View>
      )}
    </View>
  );
}

/** Points qui défilent de 0 à `target` (pendant la montée du bloc). */
function useCountUp(target: number, delay: number, duration: number) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = Date.now() + delay;
    const tick = () => {
      const p = Math.min(1, Math.max(0, (Date.now() - start) / duration));
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3)))); // même courbe que les blocs
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, delay, duration]);
  return value;
}

/** Ordre d'entrée : 3ᵉ, puis 2ᵉ, puis 1ᵉʳ — le suspense jusqu'au gagnant. */
const RISE_DELAY = [520, 260, 0];
const RISE_MS = 750;
const EASE = Easing.out(Easing.cubic);

function PodiumColumn({ row, mine }: { row: LeaderboardRow; mine: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  const k = c.canvas === "#FFFFFF" ? BLOCK.light : BLOCK.dark;
  const i = row.rank - 1;
  const delay = RISE_DELAY[i];
  const points = useCountUp(row.points, delay, RISE_MS);

  // Le bloc sort du sol (hauteur 0 → finale), puis la personne apparaît dessus.
  const height = useSharedValue(0);
  const person = useSharedValue(0);
  const float = useSharedValue(0);
  useEffect(() => {
    height.value = withDelay(
      delay,
      withTiming(BLOCK_HEIGHT[i], { duration: RISE_MS, easing: EASE }),
    );
    person.value = withDelay(
      delay + RISE_MS * 0.6,
      withTiming(1, { duration: 420, easing: EASE }),
    );
    if (i === 0) {
      // Arrivée du 1er : petit retour haptique, puis le trophée flotte (sans fin, très doux).
      const timer = setTimeout(
        () =>
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
            () => {},
          ),
        delay + RISE_MS,
      );
      float.value = withDelay(
        delay + RISE_MS,
        withRepeat(
          withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.sin) }),
          -1,
          true,
        ),
      );
      return () => clearTimeout(timer);
    }
  }, [delay, i, height, person, float]);

  const blockStyle = useAnimatedStyle(() => ({ height: height.value }));
  const personStyle = useAnimatedStyle(() => ({
    opacity: person.value,
    transform: [{ translateY: (1 - person.value) * 14 }],
  }));
  const cupStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -3 * float.value }],
  }));
  // Appui (13/12, demande de Berke) : toute la colonne s'enfonce un peu, puis revient avec un
  // LÉGER rebond. ⚠️ Exception voulue à la règle « pas de rebond » : ici, c'est elle qui donne
  // la sensation d'un objet qu'on touche. Rester discret (0,95 et un ressort amorti).
  const press = useSharedValue(1);
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: press.value }],
  }));
  const href = profileHref(row, mine);

  return (
    <Pressable
      disabled={!href}
      onPress={() => {
        if (href) router.push(href as any);
      }}
      onPressIn={() => {
        press.value = withTiming(0.95, { duration: 110, easing: EASE });
        Haptics.selectionAsync().catch(() => {});
      }}
      onPressOut={() => {
        press.value = withSpring(1, { damping: 11, stiffness: 260, mass: 0.8 });
      }}
    >
      <Animated.View style={pressStyle}>
        <Animated.View style={personStyle}>
          <View className="items-center px-1 mb-3">
            {i === 0 && (
              <View
                style={{
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 6,
                }}
              >
                <Animated.Image
                  source={CUP_SMALL}
                  style={[{ width: 34, height: 31 }, cupStyle]}
                  resizeMode="contain"
                />
              </View>
            )}
            <UserAvatar
              photoUrl={row.user.photoUrl}
              name={row.user.name}
              size={64}
            />
            <Text
              numberOfLines={1}
              className={`text-base mt-2 ${mine ? "font-bold text-nexa dark:text-blue-400" : "text-gray-900 dark:text-zinc-100"}`}
            >
              {mine
                ? t("community.you", { name: row.user.name })
                : row.user.name}
            </Text>
            <View
              className="rounded-xl px-3 py-1 mt-1.5"
              style={{
                backgroundColor: k.pill,
                borderWidth: 1,
                borderColor: k.pillBorder,
                borderCurve: "continuous",
              }}
            >
              <Text
                className="text-sm font-semibold text-gray-900 dark:text-zinc-100"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {t("community.pts", { count: points })}
              </Text>
            </View>
          </View>
        </Animated.View>
        {/* Le bloc : un dessus en trapèze (perspective), puis un corps qui se fond dans le fond.
          Contenu à hauteur FINALE dans une boîte qui grandit : le bloc semble sortir du sol. */}
        <Animated.View style={[{ overflow: "hidden" }, blockStyle]}>
          <View style={{ height: BLOCK_HEIGHT[i] }}>
            <View
              style={{
                height: 0,
                borderBottomWidth: BLOCK_TOP,
                borderBottomColor: k.top,
                borderLeftWidth: 10,
                borderRightWidth: 10,
                borderLeftColor: "transparent",
                borderRightColor: "transparent",
              }}
            />
            <LinearGradient
              colors={k.body}
              locations={[0, 0.55, 1]}
              style={{ flex: 1, alignItems: "center" }}
            >
              <Text
                className="font-bold"
                style={{
                  fontSize: i === 0 ? 56 : 46,
                  color: k.digit,
                  marginTop: i === 0 ? 18 : 10,
                }}
              >
                {row.rank}
              </Text>
            </LinearGradient>
          </View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

/** Ligne du classement final : `big` pour les places 4 à 10. Ma ligne en bleu, comme ailleurs. */
function BoardRow({
  row,
  mine,
  big,
}: {
  row: LeaderboardRow;
  mine: boolean;
  big?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const c = useThemeColors();
  return (
    <TouchableOpacity
      className={`flex-row items-center -mx-2 px-2 rounded-2xl ${big ? "py-3" : "py-2"} ${mine ? "bg-nexa dark:bg-blue-700" : ""}`}
      style={{ borderCurve: "continuous" }}
      disabled={!profileHref(row, mine)}
      onPress={() => {
        const href = profileHref(row, mine);
        if (href) router.push(href as any);
      }}
    >
      <Text
        className={`${big ? "w-10 text-xl" : "w-9 text-base"} text-center font-bold`}
        style={{ color: mine ? "#FFFFFF" : c.muted }}
      >
        {row.rank}
      </Text>
      <View
        style={
          mine
            ? { borderWidth: 2, borderColor: "#FFFFFF", borderRadius: 999 }
            : undefined
        }
      >
        <UserAvatar
          photoUrl={row.user.photoUrl}
          name={row.user.name}
          size={big ? 52 : 40}
        />
      </View>
      <Text
        numberOfLines={1}
        className={`flex-1 ml-3 ${big ? "text-lg" : "text-base"} ${mine ? "font-bold text-white" : big ? "font-semibold text-gray-900 dark:text-zinc-100" : "text-gray-900 dark:text-zinc-100"}`}
      >
        {mine ? t("community.you", { name: row.user.name }) : row.user.name}
      </Text>
      <Text
        className={`${big ? "text-lg font-bold" : "text-base font-semibold"} ${mine ? "text-white" : "text-gray-700 dark:text-zinc-300"}`}
      >
        {row.points}
      </Text>
    </TouchableOpacity>
  );
}
