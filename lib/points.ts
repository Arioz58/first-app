import * as Location from 'expo-location';
import { apiRequest } from './api';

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
  user: { id: string; name: string; photoUrl: string | null };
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
    const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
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
