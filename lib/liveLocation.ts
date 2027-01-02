import * as Location from 'expo-location';
import { useSyncExternalStore } from 'react';
import { apiRequest } from './api';
import { getSocket } from './socket';
import { getLiveShares, setLiveShares } from './storage';
import { currentPosition } from './location';

/** Durées proposées, en secondes. Le serveur les borne de son côté. */
export const LIVE_DURATIONS = [15 * 60, 60 * 60, 8 * 60 * 60] as const;

/**
 * Partages de MA position en cours : `conversationId` → échéance (ms epoch).
 *
 * Copie mémoire de ce que garde `storage`. Un seul suivi alimente toutes les conversations concernées — inutile de
 * multiplier les capteurs.
 */
let shares: Record<string, number> = {};
let hydrated = false;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

const persist = () => setLiveShares(shares).catch(() => {});

/**
 * Balayage périodique des partages échus.
 *
 * ⚠️ Indispensable, et pas seulement au moment d'un relevé : sans mouvement, aucun relevé
 * n'arrive (seuil de 25 m), donc rien ne viendrait constater l'échéance — le bandeau
 * resterait affiché jusqu'à ce qu'on rouvre la conversation. Ce battement sert aussi à
 * rafraîchir le temps restant, qui serait sinon figé à sa valeur de départ.
 */
let sweeper: ReturnType<typeof setInterval> | null = null;

const sweep = () => {
  const now = Date.now();
  const expired = Object.entries(shares).filter(([, exp]) => exp <= now);
  if (expired.length) {
    for (const [conversationId] of expired) {
      delete shares[conversationId];
      getSocket()?.emit('live_location_stop', { conversationId });
    }
    persist();
    if (!Object.keys(shares).length) stopTracking().catch(() => {});
  }
  // Notifié dans tous les cas : le compte à rebours doit avancer même sans expiration.
  notify();
};

const ensureSweeper = () => {
  if (!sweeper) sweeper = setInterval(sweep, 30_000);
};

const stopSweeper = () => {
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
};

/** Recharge l'état depuis le disque (démarrage de l'app, après un redémarrage système). */
export const hydrateLiveShares = async () => {
  if (hydrated) return;
  hydrated = true;
  const stored = await getLiveShares();
  const now = Date.now();
  shares = Object.fromEntries(Object.entries(stored).filter(([, exp]) => exp > now));
  if (Object.keys(shares).length !== Object.keys(stored).length) persist();
  if (Object.keys(shares).length) {
    await ensureTracking().catch((e) => console.warn('[live] suivi indisponible :', e));
    notify();
  }
};

/**
 * Envoi d'un relevé à toutes les conversations concernées.
 *
 * En HTTP et non par socket, que l'app ferme en arrière-plan. Le serveur rediffuse aux autres.
 *
 * Un 410 signifie que le partage est terminé côté serveur : on cesse d'émettre plutôt que
 * de réveiller le téléphone pour rien.
 */
const publish = async (latitude: number, longitude: number) => {
  const current = await getLiveShares();
  const now = Date.now();
  let changed = false;

  for (const [conversationId, expiresAt] of Object.entries(current)) {
    if (expiresAt <= now) {
      delete current[conversationId];
      changed = true;
      continue;
    }
    try {
      await apiRequest(`/conversations/${conversationId}/live-location`, {
        method: 'POST',
        body: { latitude, longitude },
      });
    } catch (e: any) {
      // 410 : le serveur a clos le partage (expiré, ou arrêté depuis un autre appareil).
      // Toute autre erreur est tenue pour passagère — on garde le partage, le relevé
      // suivant réessaiera.
      if (e?.status === 410) {
        delete current[conversationId];
        changed = true;
      }
    }
  }

  if (changed) {
    shares = current;
    await setLiveShares(current);
    notify();
    if (!Object.keys(current).length) await stopTracking();
  }
};

/**
 * Suivi, tant que l'app est À L'ÉCRAN seulement.
 *
 * ⚠️ L'arrière-plan a été RETIRÉ de la première version publiée (02/01/2027) : Google exige un
 * formulaire et une vidéo de démonstration, Apple une justification, et il n'a jamais été validé
 * téléphone verrouillé. À refaire plus tard (voir `todo`) : l'ancienne version, avec sa tâche de
 * fond, est dans git au commit ad1447c. `publish` passe déjà par HTTP, comme il le faudra.
 */
let watcher: Location.LocationSubscription | null = null;

const ensureTracking = async () => {
  ensureSweeper();
  if (watcher) return;
  watcher = await Location.watchPositionAsync(
    // Une position toutes les ~15 s, et seulement au-delà de 25 m : suivre quelqu'un d'immobile
    // au mètre près ne dit rien de plus.
    { accuracy: Location.Accuracy.Balanced, timeInterval: 15_000, distanceInterval: 25 },
    (position) => publish(position.coords.latitude, position.coords.longitude),
  );
};

const stopTracking = async () => {
  stopSweeper();
  watcher?.remove();
  watcher = null;
};

export type StartOutcome =
  | { ok: true }
  | { ok: false; reason: 'denied'; canAskAgain: boolean };

/** Démarre le partage dans une conversation (ou en repousse l'échéance). */
export const startLiveShare = async (
  conversationId: string,
  durationSec: number,
): Promise<StartOutcome> => {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    return { ok: false, reason: 'denied', canAskAgain: foreground.canAskAgain };
  }

  const position = await currentPosition();

  shares = { ...shares, [conversationId]: Date.now() + durationSec * 1000 };
  // ⚠️ Attendu : `publish` relit la liste depuis le disque.
  // Sans cette attente, un premier relevé rapide n'y trouvait aucune conversation à servir.
  await setLiveShares(shares);

  // Le démarrage passe par le socket : l'app est au premier plan à cet instant, et cela
  // évite un aller-retour HTTP supplémentaire.
  getSocket()?.emit('live_location_start', {
    conversationId,
    durationSec,
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
  });

  await ensureTracking().catch((e) => console.warn('[live] suivi indisponible :', e));
  notify();
  return { ok: true };
};

export const stopLiveShare = async (conversationId: string) => {
  if (!(conversationId in shares)) return;
  const next = { ...shares };
  delete next[conversationId];
  shares = next;
  persist();

  getSocket()?.emit('live_location_stop', { conversationId });
  if (!Object.keys(shares).length) await stopTracking();
  notify();
};

/** Tout arrêter (déconnexion) : aucun partage ne doit survivre au changement de compte. */
export const stopAllLiveShares = async () => {
  for (const conversationId of Object.keys(shares)) {
    getSocket()?.emit('live_location_stop', { conversationId });
  }
  shares = {};
  persist();
  await stopTracking();
  notify();
};

/** Échéance de MON partage dans cette conversation, ou null si je ne partage pas. */
export const myShareExpiry = (conversationId: string) => shares[conversationId] ?? null;

/**
 * Échéance de mon partage, réactive.
 *
 * ⚠️ La valeur DOIT être celle que renvoie `useSyncExternalStore`, et non un appel externe
 * fait juste après : le compilateur React (activé sur ce projet) est en droit de mémoïser
 * un tel appel sur ses arguments — `conversationId`, qui ne change jamais — et l'affichage
 * restait alors figé jusqu'au remontage de l'écran. Même forme que `friendRequests` et
 * `unreadMessages`.
 */
export const useMyLiveShare = (conversationId: string) => {
  const snapshot = () => shares[conversationId] ?? null;
  return useSyncExternalStore(subscribe, snapshot, snapshot);
};

/** « 12 min » — temps restant, pour l'afficher sans recalcul côté écran. */
export const remainingLabel = (expiresAt: number) => {
  const minutes = Math.max(0, Math.round((expiresAt - Date.now()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
};
