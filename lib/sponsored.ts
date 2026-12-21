import { Alert, Linking } from 'react-native';
import type { Router } from 'expo-router';
import type { TFunction } from 'i18next';
import { apiRequest } from './api';

/**
 * Pins sponsorisés (Mois 5, 21/12/2026) : publicités des entreprises partenaires, créées par
 * Hakan dans le tableau de bord. L'app AFFICHE ce que le serveur lui donne (`GET /sponsored`) :
 * période, pause et ciblage par ville ou pays sont décidés côté serveur.
 *
 * Deux emplacements : la liste des discussions (`SponsoredCarousel`) et la barre des stories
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

// Gardés 5 minutes : la liste des discussions et les stories se rechargent souvent, les pins
// changent rarement (le serveur les garde lui-même une minute).
const TTL = 5 * 60_000;
const cache: Partial<Record<PinPlacement, { at: number; pins: SponsoredPin[] }>> = {};

export const loadPins = async (placement: PinPlacement, force = false): Promise<SponsoredPin[]> => {
  const hit = cache[placement];
  if (hit && !force && Date.now() - hit.at < TTL) return hit.pins;
  try {
    const r = await apiRequest<{ pins: SponsoredPin[] }>(`/sponsored?placement=${placement}`);
    cache[placement] = { at: Date.now(), pins: r.pins ?? [] };
    return cache[placement]!.pins;
  } catch {
    // Hors ligne, ou serveur d'avant les pins (404) : rien à montrer, jamais une erreur.
    return hit?.pins ?? [];
  }
};

/** Un pin déjà reçu (l'écran de story le retrouve sans requête). */
export const cachedPin = (id: string): SponsoredPin | null => {
  for (const p of Object.values(cache)) {
    const found = p?.pins.find((x) => x.id === id);
    if (found) return found;
  }
  return null;
};

/**
 * Affichage ou clic, pour les statistiques de l'entreprise. Le serveur ne compte qu'une fois par
 * personne, emplacement et jour : on évite ici de le lui redemander à chaque défilement.
 */
const sent = new Set<string>();
const today = () => new Date().toISOString().slice(0, 10);

export const recordPinEvent = (pinId: string, kind: 'view' | 'click', placement: PinPlacement) => {
  const key = `${pinId}|${kind}|${placement}|${today()}`;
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
