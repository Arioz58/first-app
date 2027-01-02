import i18n from "i18next";
import { threadCacheKey, writeCache } from "./cache";
import { requestClearThread } from "./chatNav";
import { BASE_URL } from "./config";
import { localizeDeletedName } from "./deletedAccount";
import { deviceInfo } from "./device";
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  getUserId,
  saveAccessToken,
  saveTokens,
} from "./storage";

/**
 * Le serveur n'a pas pu être joint pour renouveler la session. ⚠️ À traiter comme une panne
 * réseau ordinaire — surtout PAS comme une déconnexion : la session est peut-être intacte.
 */
/**
 * Effacer la discussion POUR MOI — l'historique est masqué côté SERVEUR, la conversation reste.
 *
 * ⚠️ Remplace l'horodatage local du 30 juillet (`setConversationClearedAt`) : celui-ci vivait
 * dans le trousseau, donc une réinstallation ou un second appareil faisait réapparaître toute
 * la conversation — alors qu'« effacer » promet le contraire. Le web n'avait rien non plus.
 */
export const clearConversation = async (conversationId: string) => {
  await apiRequest(`/conversations/${conversationId}/clear`, { method: 'POST' });
  // ⚠️ La mémoire locale AUSSI (23/12) : sans cela, le fil effacé se réaffichait un instant à
  // l'ouverture suivante, et pour de bon hors ligne.
  writeCache(threadCacheKey(conversationId), []);
  // L'effacement peut venir du panneau de détails, le fil étant encore monté derrière.
  requestClearThread(conversationId);
};

export const NETWORK_UNAVAILABLE = "NETWORK_UNAVAILABLE";

let sessionExpiredHandler: (() => void) | null = null;

export const setSessionExpiredHandler = (handler: () => void) => {
  sessionExpiredHandler = handler;
};

/**
 * Renouvelle le jeton d'accès à partir de celui de rafraîchissement.
 *
 * ⚠️ LA PROMESSE EN VOL EST PARTAGÉE. Plusieurs requêtes partent en parallèle au lancement
 * d'un écran ; si le jeton vient d'expirer, elles reçoivent toutes un 401 en même temps et
 * déclencheraient chacune leur propre renouvellement — autant d'allers-retours inutiles, au
 * pire moment, celui où l'écran attend déjà.
 *
 * ⚠️ CE N'EST PAS une protection contre la déconnexion, contrairement à ce que laissaient
 * entendre les commentaires des deux clients : `POST /auth/refresh` se contente de VÉRIFIER la
 * signature du jeton de rafraîchissement et de renvoyer un nouvel accès. Il ne le fait pas
 * tourner et n'invalide pas l'ancien — deux renouvellements simultanés réussissent donc tous
 * les deux (vérifié dans `auth.service.ts` le 11/09). Ne pas se fier à une rotation qui
 * n'existe pas : elle reste à faire, et elle est notée au `todo` pour le Mois 5.
 *
 * ⚠️ Exporté pour le socket, qui porte son jeton dans son handshake et doit pouvoir le
 * renouveler lui-même — voir `lib/socket.ts`.
 *
 * ⚠️ Renvoie `null` sans effacer la session : un réseau coupé n'est pas une session expirée,
 * et c'est à l'appelant de décider quoi en faire.
 */
/**
 * Pourquoi un renouvellement a échoué — la distinction qui évite de déconnecter à tort.
 *
 * ⚠️ `refused` et `unreachable` ne veulent PAS dire la même chose et n'appellent pas la même
 * réaction. Jusqu'au 13/09 les deux renvoyaient `null`, et l'appelant effaçait la session dans
 * les deux cas : une requête de renouvellement qui n'aboutissait pas — réseau coupé, serveur
 * en train de redémarrer — déconnectait pour de bon un utilisateur dont la session était
 * parfaitement valide, l'obligeant à refaire un code SMS.
 */
type RefreshResult =
  | { status: "ok"; token: string }
  | { status: "refused" }
  | { status: "unreachable" };

let refreshing: Promise<RefreshResult> | null = null;

export const refreshSession = async (): Promise<RefreshResult> => {
  if (refreshing) return refreshing;

  refreshing = (async () => {
    /**
     * ⚠️ TOUT est dans le `try`, y compris ce premier retour : le `finally` doit TOUJOURS vider
     * `refreshing`. Sorti avant lui (jusqu'au 24/12), le « refused » d'une requête partie sans
     * compte (app ouverte déconnectée) restait en mémoire : on se connectait, et au premier
     * renouvellement, 15 min plus tard, cette vieille réponse déconnectait l'utilisateur sans
     * même interroger le serveur — à chaque connexion, tant que l'app n'était pas tuée.
     */
    try {
      const refreshToken = await getRefreshToken();
      // Pas de jeton du tout : il n'y a rien à renouveler, et rien à attendre d'un réessai.
      if (!refreshToken) return { status: "refused" as const };
      const res = await fetch(`${BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // L'appareil voyage avec : les sessions d'avant l'écran « Appareils connectés » se
        // décrivent ainsi au premier renouvellement.
        body: JSON.stringify({ refreshToken, device: deviceInfo() }),
      });
      if (!res.ok) {
        /**
         * ⚠️ SEUL un 401 dit que la session est fermée (`refreshToken`, `auth.controller.ts`).
         * Tout le reste ne dit rien d'elle : serveur en peine (5xx), trop de demandes (429),
         * pare-feu ou passerelle (403, 404…). Le traiter comme une session morte déconnecterait
         * à tort, jusqu'à tout le monde à la fois pendant une mise en production.
         */
        return { status: res.status === 401 ? "refused" : "unreachable" } as const;
      }
      const data = await res.json();
      /**
       * ⚠️ N'ÉCRIRE LE JETON DE RAFRAÎCHISSEMENT QUE SI LE SERVEUR EN RENVOIE UN.
       *
       * `POST /auth/refresh` ne renvoyait alors QUE `accessToken` (rotation ajoutée le 23/10).
       * `data.refreshToken` valait donc TOUJOURS `undefined`, et l'appel à `saveTokens` le
       * poussait tel quel dans le trousseau — `SecureStore.setItemAsync` refuse une valeur
       * qui n'est pas une chaîne, l'exception partait dans le `catch` ci-dessous, et le
       * renouvellement était rapporté comme `unreachable` ALORS QUE LE SERVEUR AVAIT RÉPONDU.
       *
       * Conséquences mesurées le 15/09 : plus AUCUN renouvellement n'aboutissait sur mobile.
       * Le socket ne se reconnectait donc jamais après un passage en arrière-plan — d'où le
       * bandeau « Mise à jour impossible » signalé par le client et le temps réel muet — et
       * la session finissait effacée.
       *
       * ⚠️ Le client web faisait DÉJÀ ce test (`src/lib/api.ts`) : seul le mobile était
       * touché. Ne pas « harmoniser » les deux en supprimant la condition.
       */
      if (data.refreshToken) {
        await saveTokens(data.accessToken, data.refreshToken, (await getUserId()) ?? "");
      } else {
        await saveAccessToken(data.accessToken);
      }
      return { status: "ok" as const, token: data.accessToken as string };
    } catch {
      // La requête n'a pas abouti : on ne sait RIEN de la validité de la session.
      return { status: "unreachable" as const };
    } finally {
      refreshing = null;
    }
  })();

  return refreshing;
};

/**
 * Façade pour le socket, qui n'a besoin que du jeton.
 *
 * ⚠️ Il n'a pas à distinguer les deux échecs : en cas d'échec il ne touche à rien et laisse
 * sa propre mécanique de reconnexion réessayer plus tard.
 */
export const refreshAccessToken = async (): Promise<string | null> => {
  const result = await refreshSession();
  return result.status === "ok" ? result.token : null;
};

type RequestOptions = {
  method?: string;
  body?: object;
  auth?: boolean;
};

/** Corps JSON d'une réponse, « Compte supprimé » traduit au passage (`lib/deletedAccount.ts`). */
const readJson = async (res: Response) => JSON.parse(localizeDeletedName(await res.text()));

export const apiRequest = async <T>(
  path: string,
  { method = "GET", body, auth = true }: RequestOptions = {},
): Promise<T> => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (auth) {
    const token = await getAccessToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }

  const send = () =>
    fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

  let res = await send();

  // Tenter un refresh uniquement pour les requêtes authentifiées.
  const refreshed = res.status === 401 && auth ? await refreshSession() : null;
  if (refreshed?.status === "ok") {
    headers["Authorization"] = `Bearer ${refreshed.token}`;
    // ⚠️ Vérifiée plus bas comme n'importe quelle réponse : rendue telle quelle (jusqu'au
    // 01/01/2027), une erreur du serveur passait pour une vraie réponse.
    res = await send();
  } else if (refreshed) {
    /**
     * ⚠️ RENOUVELLEMENT NON ABOUTI : on n'efface RIEN.
     *
     * On ne sait pas si la session est morte — la requête n'est simplement jamais arrivée.
     * Effacer les jetons ici déconnectait pour de bon un utilisateur parfaitement valide,
     * qui devait refaire un code SMS : il suffisait que le serveur redémarre pendant le
     * renouvellement. L'appel échoue donc comme n'importe quelle panne réseau, et la
     * prochaine requête retentera avec la session intacte.
     */
    if (refreshed.status === "unreachable") {
      throw new Error(NETWORK_UNAVAILABLE);
    }
    // Refus explicite du serveur : la session est bel et bien morte.
    await clearTokens();
    sessionExpiredHandler?.();
    throw new Error("SESSION_EXPIRED");
  }

  const data = await readJson(res);
  if (!res.ok) {
    // Le code HTTP est attaché à l'erreur : certains appelants doivent distinguer un refus
    // métier d'une panne réseau (410 = partage de position terminé, par exemple), ce que
    // le seul message ne permet pas de faire sans se fier à son texte.
    // Filtre de contenu : les écrans affichent `message` tel quel, autant qu'il soit traduit ici.
    const message = data.code === "CONTENT_REFUSED" ? i18n.t("moderation.content_refused") : data.message;
    const error = new Error(message || "Erreur serveur") as Error & { status?: number; code?: string };
    error.status = res.status;
    error.code = data.code;
    throw error;
  }
  return data;
};
