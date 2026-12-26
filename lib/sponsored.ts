import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { Router } from 'expo-router';
import type { TFunction } from 'i18next';
import { apiRequest } from './api';

/**
 * Pins sponsorisés (Mois 5, 21/12/2026) : publicités des entreprises partenaires, créées par
 * Hakan dans le tableau de bord. L'app AFFICHE ce que le serveur lui donne (`GET /sponsored`) :
 * période, pause et ciblage par ville ou pays sont décidés côté serveur.
 *
 * Deux emplacements : la liste des discussions (`SponsoredPinRow`) et la barre des stories
 * (`StoriesBar` → `app/sponsored/[id].tsx`). Jamais dans une conversation (décision de Hakan).
 */

export type PinPlacement = 'list' | 'stories';
export type SponsoredPin = {
  id: string;
  sponsorName: string;
  title: string;
  body: string | null;
  imageUrl: string;
  cta:
    | { kind: 'url'; label: string | null; url: string }
    | { kind: 'chat'; label: string | null; userId: string }
    | null;
};

/**
 * Un seul pin par emplacement, choisi par le serveur à tour de rôle (27/12). Il change à chaque
 * OUVERTURE de l'app (retour d'arrière-plan compris), jamais pendant qu'on regarde l'écran : un
 * pin remplacé sous le doigt ferait ouvrir la mauvaise entreprise.
 */
const REOPEN_MIN = 60_000; // aller-retour rapide vers une autre app : on garde le même
const MAX_AGE = 30 * 60_000; // app restée ouverte longtemps : redemandé au retour sur l'écran
const cache: Partial<Record<PinPlacement, { at: number; pins: SponsoredPin[] }>> = {};

const loadPins = async (placement: PinPlacement, maxAge: number): Promise<SponsoredPin[]> => {
  const hit = cache[placement];
  if (hit && Date.now() - hit.at < maxAge) return hit.pins;
  try {
    const r = await apiRequest<{ pins: SponsoredPin[] }>(`/sponsored?placement=${placement}`);
    cache[placement] = { at: Date.now(), pins: r.pins ?? [] };
    return cache[placement]!.pins;
  } catch {
    // Hors ligne, ou serveur d'avant les pins (404) : rien à montrer, jamais une erreur.
    return hit?.pins ?? [];
  }
};

/** Le pin à montrer à cet emplacement (`null` = aucun). */
export const useSponsoredPin = (placement: PinPlacement): SponsoredPin | null => {
  const [pin, setPin] = useState<SponsoredPin | null>(null);

  const load = useCallback(
    (maxAge: number) => loadPins(placement, maxAge).then((pins) => setPin(pins[0] ?? null)),
    [placement],
  );

  useFocusEffect(useCallback(() => { load(MAX_AGE); }, [load]));

  useEffect(() => {
    // `inactive` seul (centre de contrôle, appel entrant) n'est pas une nouvelle ouverture.
    let left = false;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') left = true;
      else if (state === 'active' && left) {
        left = false;
        load(REOPEN_MIN);
      }
    });
    return () => sub.remove();
  }, [load]);

  return pin;
};

/** À la déconnexion. */
export const clearPins = () => {
  delete cache.list;
  delete cache.stories;
};

/** Pour l'écran de story ouvert sans passer par la barre (rare). */
export const loadStoryPins = () => loadPins('stories', 0);

/** Un pin déjà reçu (l'écran de story le retrouve sans requête). */
export const cachedPin = (id: string): SponsoredPin | null => {
  for (const p of Object.values(cache)) {
    const found = p?.pins.find((x) => x.id === id);
    if (found) return found;
  }
  return null;
};

/**
 * Affichage ou clic, pour les statistiques de l'entreprise (le serveur n'en compte qu'un par
 * personne, emplacement et jour), et `shown` : la bulle des stories a été vue sans être ouverte.
 * Affichage et `shown` font avancer le tour de rôle : envoyés UNE fois par passage du pin (d'où
 * l'heure de réception dans la clé), et non une fois par jour.
 */
const sent = new Set<string>();

export const recordPinEvent = (pinId: string, kind: 'view' | 'click' | 'shown', placement: PinPlacement) => {
  const key = `${pinId}|${kind}|${placement}|${cache[placement]?.at ?? 0}`;
  if (sent.has(key)) return;
  sent.add(key);
  apiRequest(`/sponsored/${pinId}/events`, { method: 'POST', body: { kind, placement } }).catch(() => {
    sent.delete(key); // réessayé au prochain affichage
  });
};

/** Le bouton du pin : site web dans le navigateur, ou conversation avec le compte de l'entreprise. */
export const openPinCta = async (pin: SponsoredPin, placement: PinPlacement, router: Router, t: TFunction) => {
  if (!pin.cta) return;
  recordPinEvent(pin.id, 'click', placement);
  if (pin.cta.kind === 'url') {
    Linking.openURL(pin.cta.url).catch(() => {});
    return;
  }
  try {
    const conv = await apiRequest<{ id: string }>('/conversations/direct', {
      method: 'POST',
      body: { targetUserId: pin.cta.userId },
    });
    router.push({ pathname: '/chat/[id]' as any, params: { id: conv.id, name: pin.sponsorName, photo: '' } });
  } catch {
    Alert.alert(pin.sponsorName, t('sponsored.chat_unavailable'));
  }
};
