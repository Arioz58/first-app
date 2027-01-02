import * as Location from 'expo-location';
import { apiRequest } from './api';
import { currentPosition } from './location';

/**
 * Nexa Points (Mois 5, 09/12/2026) : l'app AFFICHE, le serveur décide de tout
 * (`first-app-backend/src/modules/points/points.service.ts`). Aucun gain n'est calculé ici.
 */

export type MyPoints = {
  total: number;
  today: { earned: number; cap: number };
  month: { key: string; points: number };
  rules: {
    daily_login: number;
    profile_complete: number;
    referral_sponsor: number;
    referral_referee: number;
    dailyCap: number;
    referralActiveDays: number;
    /** Absents d'un serveur d'avant le 02/01/2027. */
    referralWindowDays?: number;
    rewards?: { countryCode: string; winners: number; amountCents: number }[];
  };
  referralCode: string;
  referrals: { pending: number; validated: number };
  referredBy: 'pending' | 'validated' | 'expired' | null;
  leaderboard: {
    cityName: string;
    countryCode: string;
    optOut: boolean;
    rewardsEligible: boolean;
  } | null;
};

export type LeaderboardScope = 'city' | 'country';
export type LeaderboardRow = {
  rank: number;
  points: number;
  /**
   * `id` = vrai identifiant pour moi et mes amis seulement ; `anon-<rang>` pour un inconnu (le
   * classement ne sert pas à contacter des inconnus). `friend` absent = serveur d'avant le 21/12.
   */
  user: { id: string; name: string; photoUrl: string | null; friend?: boolean };
};
export type Leaderboard =
  | { enrolled: false; month: string }
  | {
      enrolled: true;
      month: string;
      scope: LeaderboardScope;
      cityName: string;
      countryCode: string;
      rewardsEligible: boolean;
      /** Taille du top récompensé (réglage serveur). Absent d'un serveur plus ancien. */
      rewardWinners?: number;
      optOut: boolean;
      top: LeaderboardRow[];
      me: { points: number; rank: number | null };
    };

export const fetchMyPoints = () => apiRequest<MyPoints>('/points/me');

export const fetchLeaderboard = (scope: LeaderboardScope) =>
  apiRequest<Leaderboard>(`/points/leaderboard?scope=${scope}`);

export const setLeaderboardOptOut = (optOut: boolean) =>
  apiRequest<{ optOut: boolean }>('/points/leaderboard/opt-out', { method: 'PATCH', body: { optOut } });

export const applyReferralCode = (code: string) =>
  apiRequest<{ ok: true }>('/points/referrals/code', { method: 'POST', body: { code } });

/**
 * Note le numéro invité par SMS (et lui seul) pour rattacher le filleul à son inscription.
 * Sans effet visible : un échec ne doit jamais empêcher l'envoi du SMS.
 */
export const recordInvite = (phone: string) =>
  apiRequest('/points/referrals/invite', { method: 'POST', body: { phone } }).catch(() => {});

export type JoinOutcome =
  | { ok: true; cityName: string; countryCode: string; appliesFrom: 'now' | 'next_month' }
  | { ok: false; reason: 'denied'; canAskAgain: boolean }
  | { ok: false; reason: 'unavailable' | 'not_found' };

/**
 * Rejoindre le classement : un relevé GPS PONCTUEL, envoyé au serveur qui en déduit la ville
 * (en anglais, la même pour tous quelle que soit la langue du téléphone) et ne garde pas les
 * coordonnées.
 */
export const joinLeaderboard = async (): Promise<JoinOutcome> => {
  let permission: Location.LocationPermissionResponse;
  try {
    permission = await Location.requestForegroundPermissionsAsync();
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (permission.status !== 'granted') {
    return { ok: false, reason: 'denied', canAskAgain: permission.canAskAgain };
  }
  try {
    const { coords } = await currentPosition();
    const r = await apiRequest<{ cityName: string; countryCode: string; appliesFrom: 'now' | 'next_month' }>(
      '/points/leaderboard/join',
      { method: 'POST', body: { lat: coords.latitude, lon: coords.longitude } },
    );
    return { ok: true, ...r };
  } catch (e) {
    const status = (e as { status?: number })?.status;
    return { ok: false, reason: status === 422 ? 'not_found' : 'unavailable' };
  }
};

/** Drapeau emoji d'un code pays ISO (« TR » → 🇹🇷). */
export const flagOf = (cc: string) =>
  /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '';

// ─── Récompenses du classement (13/12/2026) ────────────────────────────────────────────────
// Désignées par le serveur à la clôture du mois ; demande du 1er au 10 du mois suivant.

export type MyReward = {
  id: string;
  month: string;
  countryCode: string;
  rank: number;
  amountCents: number;
  currency: string;
  status: 'available' | 'requested' | 'paid';
  deadline: string; // « 2027-01-10 », dernier jour inclus (heure de Paris)
  /** Jours restants pour demander, aujourd'hui compris (1 = dernier jour). Absent d'un serveur ancien. */
  daysLeft?: number;
  requestedAt: string | null;
  paidAt: string | null;
};

/** ⚠️ Jamais bloquant : un serveur qui ne connaît pas encore la route = pas de récompense. */
export const fetchMyReward = () =>
  apiRequest<{ reward: MyReward | null }>('/points/rewards/me')
    .then((r) => r.reward ?? null)
    .catch(() => null);

export const requestReward = (
  id: string,
  body: { firstName: string; lastName: string; iban: string; residenceCountry: string },
) => apiRequest<{ ok: true }>(`/points/rewards/${id}/request`, { method: 'POST', body });

/** Contrôle local de l'IBAN (clé modulo 97), pour prévenir AVANT l'envoi. Le serveur revérifie. */
export const isValidIban = (raw: string) => {
  const iban = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
};

/** « FR7630006000… » → « FR76 3000 6000 … » (groupes de 4, comme sur un RIB). */
export const formatIban = (raw: string) =>
  raw
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .replace(/(.{4})/g, '$1 ')
    .trim();

// ─── Mois en cours / mois écoulé (13/12/2026) ──────────────────────────────────────────────
// But : que personne ne confonde le mois qui se joue et celui qui vient de finir.

/** « 2026-12 » → « décembre 2026 » (milieu de phrase) ou « Décembre 2026 » (titre). */
export const monthName = (key: string, lang: string, title = false) => {
  const s = new Date(`${key}-15T12:00:00`).toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  return title ? s.charAt(0).toLocaleUpperCase(lang) + s.slice(1) : s;
};

export type FinalBoard =
  | { open: false; month: string }
  | { open: true; month: string; enrolled: false }
  | {
      open: true;
      month: string;
      enrolled: true;
      countryCode: string;
      rewardWinners: number;
      top: LeaderboardRow[];
      me: { points: number; rank: number | null };
    };

/** Classement final du mois écoulé (du 1er au 10). Serveur ancien ou erreur = pas d'onglet. */
export const fetchFinalBoard = () =>
  apiRequest<FinalBoard>('/points/leaderboard/final').catch(() => null);

export type PointsItem = {
  id: string;
  action: 'daily_login' | 'profile_complete' | 'referral_sponsor' | 'referral_referee' | string;
  points: number;
  full: number;
  status: 'earned' | 'partial' | 'refused';
  reason: 'daily_cap' | 'referral_expired' | null;
  at: string;
  peer: string | null;
  progress: { done: number; needed: number } | null;
};
export type PointsPending = {
  id: string;
  role: 'sponsor' | 'referee';
  peer: string;
  points: number;
  progress: { done: number; needed: number };
  until: string;
};
export type PointsHistory = {
  month: string;
  total: number;
  dailyCap: number;
  items: PointsItem[];
  pending: PointsPending[];
};

export const fetchPointsHistory = () => apiRequest<PointsHistory>('/points/history');
