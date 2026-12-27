import i18n from './i18n';

/**
 * Nom que le serveur donne au compte ANONYME qui porte les messages d'un compte supprimé
 * (`DELETED_NAME`, `deletion.service.ts` côté backend — à garder identiques).
 *
 * ⚠️ Le caractère invisible final (U+2060) le distingue de quelqu'un qui se nommerait vraiment
 * ainsi. Remplacé dans le TEXTE de chaque réponse (`lib/api.ts`) : les noms arrivent par une
 * vingtaine de routes, un remplacement par écran en oublierait.
 */
const DELETED_NAME = 'Compte supprimé\u2060';

/** ⚠️ Appliqué à du JSON brut : la traduction ne doit contenir ni guillemet ni barre oblique inverse. */
export const localizeDeletedName = (raw: string): string =>
  raw.includes(DELETED_NAME) ? raw.split(DELETED_NAME).join(i18n.t('delete_account.name')) : raw;
