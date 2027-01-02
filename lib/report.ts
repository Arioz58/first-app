import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import { apiRequest } from './api';
import { showChoices } from './choices';

export const REPORT_CATEGORIES = ['spam', 'impersonation', 'inappropriate', 'other'] as const;

/** Un compte, un message ou une story. L'auteur d'un contenu est retrouvé par le serveur. */
export type ReportTarget = { userId: string } | { messageId: string } | { storyId: string };

/**
 * Signaler : motif, envoi, confirmation. Le même parcours partout dans l'app.
 *
 * ⚠️ Un message privé signalé est COPIÉ et lu par l'équipe Nexa : c'est dit avant le choix du motif.
 * `onClose` : appelé une fois, quel que soit le dénouement (une story en pause reprend).
 */
export const askReport = (t: TFunction, target: ReportTarget, onClose?: () => void) => {
  const close = { text: 'OK', onPress: onClose };
  const send = (category: string) =>
    apiRequest('/reports', { method: 'POST', body: { ...target, category } })
      .then(() => Alert.alert(t('moderation.report_done'), t('moderation.report_done_body'), [close], { onDismiss: onClose }))
      .catch(() => Alert.alert(t('error'), t('moderation.report_failed'), [close], { onDismiss: onClose }));
  showChoices(
    t('moderation.report_category'),
    'userId' in target ? undefined : t('moderation.report_content_note'),
    [
      ...REPORT_CATEGORIES.map((c) => ({ text: t(`moderation.${c}`), onPress: () => void send(c) })),
      { text: t('cancel'), style: 'cancel' as const, onPress: onClose },
    ],
  );
};
