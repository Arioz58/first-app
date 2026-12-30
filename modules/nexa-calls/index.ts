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
  leaveLockScreen(): void;
  stopRinging(callId: string): void;
  startOngoing(name: string, video: boolean): void;
  stopOngoing(): void;
  addListener(event: 'answer' | 'hangup', listener: () => void): { remove(): void };
};

const native = requireOptionalNativeModule<Native>('NexaCalls');

// Tâche ouverte le temps d'un appel : sans elle, React Native suspend les minuteries et le réseau
// écran éteint (`JsAwake.kt`). Elle ne fait rien et ne finit jamais d'elle-même : le natif la ferme.
if (native) AppRegistry.registerHeadlessTask('NexaCall', () => () => new Promise<void>(() => {}));

/** L'écran d'appel est dessiné : le cache posé par-dessus l'app peut partir. */
export const callScreenReady = () => native?.ready();
/** L'app repasse derrière le verrouillage du téléphone. ⚠️ Appel fini OU réduit. */
export const leaveLockScreen = () => native?.leaveLockScreen();
export const stopSystemRinging = (callId: string) => native?.stopRinging(callId);
export const startOngoingCall = (name: string, video: boolean) => native?.startOngoing(name, video);
export const stopOngoingCall = () => native?.stopOngoing();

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
