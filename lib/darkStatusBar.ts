import { useLayoutEffect } from 'react';
import { Platform, StatusBar } from 'react-native';

/**
 * Android : heure et batterie en blanc tant que quelque chose de noir occupe le haut de l'écran.
 *
 * ⚠️ À appeler AVANT d'ouvrir le `Modal` : sa fenêtre copie la couleur de celle de l'app au moment
 * où elle s'ouvre, puis ne la suit plus. Un `<StatusBar>` posé dedans arrive donc trop tard.
 * Rend la fonction qui remet la couleur d'avant.
 */
export const darkenStatusBar = (): (() => void) => {
  if (Platform.OS !== 'android') return () => {};
  const entry = StatusBar.pushStackEntry({ barStyle: 'light-content' });
  return () => StatusBar.popStackEntry(entry);
};

export const useDarkStatusBar = (on: boolean) => {
  useLayoutEffect(() => (on ? darkenStatusBar() : undefined), [on]);
};
