import { useSyncExternalStore } from 'react';
import { Alert, Platform, type AlertButton } from 'react-native';

/**
 * Menu de choix à longueur variable. Même appel qu'`Alert.alert`.
 *
 * ⚠️ À utiliser dès qu'il peut y avoir PLUS DE TROIS boutons, « Annuler » compris : l'alerte
 * d'Android n'en affiche que trois et ignore les autres sans rien dire. « Annuler » étant le
 * dernier, il disparaissait, et le bouton retour ne la ferme pas : on était coincé (29/12).
 *
 * iOS garde son alerte native, inchangée ; Android ouvre la feuille de l'app (`ChoicesSheet`).
 */
export type Choices = { title: string; message?: string; buttons: AlertButton[] };

let current: Choices | null = null;
const listeners = new Set<() => void>();

const set = (next: Choices | null) => {
  current = next;
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => current;

export const showChoices = (title: string, message: string | undefined, buttons: AlertButton[]) => {
  if (Platform.OS === 'android') set({ title, message: message || undefined, buttons });
  else Alert.alert(title, message, buttons);
};

export const closeChoices = () => set(null);
export const useChoices = () => useSyncExternalStore(subscribe, snapshot, snapshot);
