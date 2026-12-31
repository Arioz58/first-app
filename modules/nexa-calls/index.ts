import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppRegistry } from 'react-native';

/**
 * Appels sur ANDROID : sonnerie app fermée, écran d'appel par-dessus le verrouillage, appel
 * maintenu écran éteint (code natif dans `android/`). Remplace `react-native-callkeep`, que la
 * New Architecture refuse sur Android.
 *
 * ⚠️ Absent sur iOS (CallKit, `lib/callKit.ts`) et dans les builds antérieurs : tout est alors
 * sans effet.
 */
export type AnsweredCall = {
  callId: string;
  callerId: string;
  name: string;
  photoUrl: string | null;
  video: boolean;
};

type Native = {
  takeAnswer(): AnsweredCall | null;
  ready(): void;
  leaveLockScreen(ended: boolean): void;
  stopRinging(callId: string): void;
  startOngoing(name: string, video: boolean): void;
  stopOngoing(): void;
  takeOpened(): string | null;
  clearMessages(conversationId: string): void;
  clearAllMessages(): void;
  finishReply(replyId: string): void;
  messageChannel(sound: string): string | null;
  addListener(event: 'answer' | 'hangup' | 'open', listener: () => void): { remove(): void };
};

const native = requireOptionalNativeModule<Native>('NexaCalls');

// Tâche ouverte le temps d'un appel : sans elle, React Native suspend les minuteries et le réseau
// écran éteint (`JsAwake.kt`). Elle ne fait rien et ne finit jamais d'elle-même : le natif la ferme.
if (native) AppRegistry.registerHeadlessTask('NexaCall', () => () => new Promise<void>(() => {}));

/** L'écran d'appel est dessiné : le cache posé par-dessus l'app peut partir. */
export const callScreenReady = () => native?.ready();
/** L'app repasse derrière le verrouillage du téléphone : appel fini (`ended`) ou réduit. */
export const leaveLockScreen = (ended: boolean) => native?.leaveLockScreen(ended);
export const stopSystemRinging = (callId: string) => native?.stopRinging(callId);
export const startOngoingCall = (name: string, video: boolean) => native?.startOngoing(name, video);
export const stopOngoingCall = () => native?.stopOngoing();

/** Conversation lue : sa notification disparaît. */
export const clearMessageNotifications = (conversationId: string) => native?.clearMessages(conversationId);
/** Déconnexion : notifications et raccourcis du compte quitté. */
export const clearAllMessageNotifications = () => native?.clearAllMessages();
/** Réponse depuis une notification traitée : le service qui tenait l'app éveillée se ferme. */
export const finishReply = (replyId: string) => native?.finishReply(replyId);
/** Le canal Android du son choisi (créé au besoin, les autres supprimés). */
export const messageChannel = (sound: string) => native?.messageChannel(sound) ?? null;

/** Notification de message touchée (Android). Rend de quoi se désabonner. */
export const bindNotificationOpen = (open: (data: Record<string, unknown>) => void) => {
  if (!native) return () => {};
  const take = () => {
    const raw = native.takeOpened();
    if (raw) open(JSON.parse(raw));
  };
  const sub = native.addListener('open', take);
  // Touchée avant le démarrage du JavaScript.
  take();
  return () => sub.remove();
};

let bound = false;
export const bindSystemCalls = (h: {
  onAnswer: (call: AnsweredCall) => void;
  onHangUp: () => void;
}) => {
  if (!native) return;
  const take = () => {
    const call = native.takeAnswer();
    if (call) h.onAnswer(call);
  };
  if (!bound) {
    bound = true;
    native.addListener('answer', take);
    native.addListener('hangup', h.onHangUp);
  }
  // Décroché avant le démarrage du JavaScript.
  take();
};
