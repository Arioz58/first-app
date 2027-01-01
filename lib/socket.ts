import { AppState } from "react-native";
import { io, Socket } from "socket.io-client";
import { refreshAccessToken, refreshSession } from "./api";
import { BASE_URL } from "./config";
import { setConnectionOffline } from "./connection";
import { getAccessToken } from "./storage";

/**
 * ⚠️ Copie locale plutôt qu'un import : `app/_layout.tsx` porte la même, et la partager
 * demanderait un module de plus pour six lignes. Un jeton illisible est traité comme expiré —
 * c'est le cas le plus sûr, il déclenche un renouvellement au lieu d'un échec muet.
 */
const isTokenExpired = (token: string): boolean => {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64)).exp * 1000 < Date.now();
  } catch {
    return true;
  }
};

let socket: Socket | null = null;
/** Fermé par nous en arrière-plan : rien ne doit le rouvrir avant `resumeSocket`. */
let paused = false;

const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = RETRY_MIN_MS;

const clearRetry = () => {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
};

/**
 * Nouvel essai après un renouvellement NON ABOUTI (serveur en peine, trop de demandes).
 *
 * ⚠️ Rien d'autre ne s'en charge : socket.io abandonne après un refus d'authentification. Le
 * direct restait coupé sans un mot, même une fois la liste revenue (01/01/2027). Délai doublé à
 * chaque échec et légèrement tiré au sort : les téléphones ne doivent pas revenir tous ensemble
 * sur un serveur qui se relève.
 *
 * ⚠️ `socket.active` : tant que socket.io retente lui-même (réseau coupé), on n'y ajoute rien.
 */
const scheduleRetry = () => {
  if (retryTimer || !socket || socket.active || paused) return;
  retryTimer = setTimeout(retrySocket, retryDelay * (0.75 + Math.random() / 2));
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
};

/** Retente tout de suite (bouton « Réessayer »). Sans effet si la connexion vit ou se rétablit déjà. */
export const retrySocket = () => {
  clearRetry();
  // Un jeton périmé est renouvelé par `connect_error`, comme à chaque tentative.
  if (socket && !socket.active) socket.connect();
};

export const connectSocket = async (): Promise<Socket> => {
  // ⚠️ Réutiliser l'instance existante même déconnectée (app en arrière-plan, handshake en
  // cours) : en créer une seconde laisserait la première vivante avec tous les écouteurs
  // déjà posés par les écrans — messages en double d'un côté, écran muet de l'autre.
  if (socket) {
    await resumeSocket();
    return socket;
  }

  const token = await getAccessToken();

  socket = io(BASE_URL, {
    // ⚠️ `platform` dit au serveur à quel type d'appareil il parle : lui seul décide
    // ensuite s'il faut pousser une notification. Un socket mobile ouvert signifie « app
    // affichée » (elle se déconnecte en arrière-plan), un socket web ne signifie rien de
    // tel — un onglet oublié rendait le téléphone muet.
    auth: { token, platform: "mobile" },
    transports: ["websocket"],
    reconnection: true,
  });

  socket.on("connect", () => {
    console.log("[Socket] Connecté");
    clearRetry();
    retryDelay = RETRY_MIN_MS;
    setConnectionOffline(false);
    // ⚠️ À CHAQUE connexion : le serveur oublie l'état d'un socket fermé. Et une app
    // réveillée écran verrouillé (appel reçu par push VoIP) se connecte déjà en arrière-plan.
    socket?.emit("app_state", { background: inBackground() });
  });

  /**
   * ⚠️ `io client disconnect` est NOTRE `pauseSocket()` au passage en arrière-plan : une
   * coupure volontaire n'est pas un incident, et l'annoncer collerait un bandeau d'erreur sur
   * une application qu'on vient à peine de rouvrir. Les autres raisons (`transport close`,
   * `ping timeout`, `transport error`) sont subies, donc réelles.
   */
  socket.on("disconnect", (reason) => {
    console.log("[Socket] Déconnecté :", reason);
    if (reason !== "io client disconnect") setConnectionOffline(true);
  });

  /**
   * Handshake refusé : on renouvelle le jeton et on RELANCE la connexion.
   *
   * ⚠️ MESURÉ le 11/09 sur le client web, qui a exactement le même défaut : socket.io ne
   * retente PAS après un refus du middleware d'authentification. Une seule tentative, puis
   * plus rien — le temps réel meurt en silence dès que le jeton d'accès expire (15 min) et
   * que quelque chose force une reconnexion : réseau, veille, ou redémarrage du serveur.
   *
   * ⚠️ `resumeSocket` ne suffit pas : il ne joue qu'au retour au PREMIER PLAN. Une coupure
   * survenue pendant que l'app est affichée n'était rattrapée par personne.
   *
   * ⚠️ On ne renouvelle QUE si le jeton est expiré. Une erreur de connexion avec un jeton
   * valide veut dire que le serveur est injoignable, et il n'y a rien à renouveler — c'est
   * aussi ce qui empêche la boucle, le second passage trouvant un jeton frais.
   */
  socket.on("connect_error", async (err) => {
    /**
     * ⚠️ Le jeton AVEC LEQUEL la tentative est partie, et non seulement celui en mémoire.
     *
     * Une requête HTTP a pu renouveler le jeton PENDANT que le handshake était en cours :
     * au lancement, `connectSocket` et le premier `GET /conversations` partent ensemble, et
     * c'est presque toujours ce qui arrive quand le jeton stocké est déjà expiré. On se
     * retrouvait alors avec un refus (tentative partie avec l'ancien) et un jeton en mémoire
     * parfaitement frais — que le test ci-dessous prenait pour « valide et pourtant refusé »,
     * donc pour une panne. Le socket restait mort et le bandeau s'affichait, alors qu'il
     * suffisait de retenter avec le jeton neuf (mesuré le 16/09).
     */
    const used = (socket?.auth as { token?: string } | undefined)?.token;
    const current = await getAccessToken();
    if (current && !isTokenExpired(current)) {
      if (socket && current !== used) {
        // Renouvelé par quelqu'un d'autre pendant la tentative : ce n'est pas une panne.
        console.log("[Socket] Jeton renouvelé entre-temps, nouvelle tentative");
        socket.auth = { token: current, platform: "mobile" };
        socket.connect();
        return;
      }
      console.warn("[Socket] Connexion refusée :", err.message);
      /**
       * Même jeton, valide, et pourtant refusé : il n'y a rien à renouveler, le serveur est
       * hors d'atteinte. C'est une vraie coupure, et elle doit se voir.
       *
       * ⚠️ Pas de boucle possible : la tentative ci-dessus repart avec `current`, donc au
       * passage suivant `used === current` et l'on tombe forcément ici.
       */
      setConnectionOffline(true);
      return;
    }
    const fresh = await refreshSession();
    // Passée en arrière-plan pendant l'attente : la rouvrir couperait les notifications.
    if (paused) return;
    if (fresh.status !== "ok" || !socket) {
      /**
       * ⚠️ C'est ICI que la coupure devient réelle, et nulle part avant : le refus du
       * handshake sur jeton expiré est attendu, seul l'échec du renouvellement prouve qu'on
       * ne peut plus joindre le serveur. Déclarer la coupure dès le refus donnait le faux
       * positif du 15/09 ; ne jamais la déclarer donnerait pire — un réseau coupé pendant
       * l'arrière-plan resterait silencieux, puisque le jeton serait expiré à chaque
       * nouvelle tentative et qu'aucune ne parlerait jamais.
       */
      setConnectionOffline(true);
      // `refused` = session fermée : retenter n'y changerait rien.
      if (fresh.status === "unreachable") scheduleRetry();
      return;
    }
    console.log("[Socket] Jeton renouvelé, reconnexion");
    socket.auth = { token: fresh.token, platform: "mobile" };
    socket.connect();
  });
  socket.on("error", (err: { message: string }) =>
    console.warn("[Socket] Erreur:", err.message),
  );

  return socket;
};

export const getSocket = (): Socket | null => socket;

/**
 * Branche un écouteur en REMPLAÇANT celui posé sous le même nom.
 *
 * ⚠️ POURQUOI ce détour plutôt qu'un `socket.off(event, handler)` : le socket est un
 * singleton qui SURVIT au rechargement des modules. Quand Fast Refresh réévalue un module, la
 * fonction qu'il exporte change d'identité — `off` ne retrouve donc plus celle qui est
 * réellement branchée, `on` en ajoute une seconde, et l'événement est traité deux fois. Puis
 * trois. Symptôme constaté le 11/09 : le même message affichait trois bandeaux d'alerte.
 *
 * ⚠️ La table des écouteurs vit sur L'INSTANCE DU SOCKET, pas dans un module : c'est le seul
 * endroit dont la durée de vie couvre celle du problème. Une variable de module serait
 * remplacée en même temps que le reste.
 *
 * ⚠️ `name` identifie le POSTE D'ÉCOUTE, pas l'événement : deux écrans peuvent écouter
 * `conversation_updated` pour des raisons différentes (la liste le compte, la racine en fait
 * un bandeau) et ne doivent pas se chasser l'un l'autre.
 */
export const bindSocket = (
  socket: Socket,
  event: string,
  name: string,
  handler: (...args: never[]) => void,
): void => {
  const bound: Map<string, (...args: never[]) => void> =
    ((socket as any).__bound ??= new Map());
  const key = `${event}:${name}`;
  const previous = bound.get(key);
  if (previous) socket.off(event, previous as never);
  bound.set(key, handler);
  socket.on(event, handler as never);
};

/**
 * Ferme la connexion quand l'app passe en arrière-plan.
 *
 * Le serveur ne pousse une notification qu'aux utilisateurs qu'il croit hors ligne. Tant
 * que le socket reste ouvert, une app en arrière-plan continue de compter comme « en
 * ligne » : les messages partent en événement socket, que personne ne reçoit, et aucune
 * notification n'est envoyée. La coupure était détectée seule, mais avec plusieurs
 * secondes de retard — d'où des messages silencieux juste après avoir quitté l'app.
 *
 * ⚠️ Ne PAS passer par `disconnectSocket()` ici : il met l'instance à `null`, alors que
 * les écrans gardent la référence obtenue à leur montage. `socket.disconnect()` conserve
 * l'instance et ses écouteurs, que `resumeSocket` réutilise tels quels.
 */
export const pauseSocket = () => {
  paused = true;
  clearRetry();
  socket?.disconnect();
};

/**
 * L'app est-elle en arrière-plan ? `inactive` (centre de contrôle, bascule d'app) n'en est pas :
 * l'utilisateur est encore devant l'écran.
 *
 * ⚠️ Relu à CHAQUE connexion, jamais mémorisé au chargement du module : avec UIScene (iOS 27),
 * une app qui s'ouvre peut démarrer « en arrière-plan » le temps que sa scène se connecte.
 */
const inBackground = () => AppState.currentState === "background";

/**
 * Passage en arrière-plan PENDANT UN APPEL : le socket reste ouvert, mais le serveur le sait.
 *
 * ⚠️ Fermer le socket pendant un appel était LA cause des appels « capricieux » (28/10) :
 * celui qui décrochait depuis l'écran verrouillé ne recevait jamais le raccroché de l'autre,
 * et l'appelant qui verrouillait pendant la sonnerie ne recevait jamais le décroché. Le
 * serveur, prévenu, continue d'envoyer les notifications de messages (`isUserOnMobile`).
 */
export const setSocketBackground = (value: boolean) => {
  if (socket?.connected) socket.emit("app_state", { background: value });
};

/** Rouvre la connexion au retour au premier plan. */
export const resumeSocket = async () => {
  paused = false;
  clearRetry();
  retryDelay = RETRY_MIN_MS;
  if (!socket || socket.connected) return;
  try {
    // Le jeton d'accès (15 min) a pu expirer pendant la veille : on relit celui en cours,
    // rafraîchi par `api.ts`, sinon le serveur rejette la connexion à l'authentification.
    // ⚠️ RÉÉCRIRE `auth` en entier : n'y remettre que le jeton effacerait `platform`, et
    // le serveur retomberait sur son défaut à chaque retour au premier plan.
    let token = await getAccessToken();
    /**
     * ⚠️ RENOUVELER AVANT DE TENTER, plutôt qu'après le refus.
     *
     * Relire le jeton ne suffit pas : `api.ts` ne l'a PAS rafraîchi pendant l'absence,
     * puisque aucune requête n'est partie. Passé quinze minutes en arrière-plan, celui qu'on
     * relit est donc expiré, et on ouvrait une connexion qu'on savait vouée au refus pour la
     * rattraper juste après. D'où un `connect_error` à chaque retour sur l'application — le
     * bandeau rouge signalé par le client le 15/09 — et une dizaine de secondes de temps réel
     * perdu pendant l'aller-retour.
     *
     * ⚠️ Un renouvellement qui échoue ne bloque pas la tentative : on repart avec le jeton
     * dont on dispose, et c'est `connect_error` qui constatera alors la coupure. Ne rien
     * tenter laisserait le socket fermé sans que personne ne le dise.
     */
    if (!token || isTokenExpired(token)) token = (await refreshAccessToken()) ?? token;
    socket.auth = { token, platform: "mobile" };
  } catch {
    // Lecture impossible : on tente avec le jeton précédent plutôt que de rester muet.
  }
  socket.connect();
};

/** Déconnexion définitive (changement de compte) : l'instance est jetée. */
export const disconnectSocket = () => {
  clearRetry();
  paused = false;
  socket?.disconnect();
  socket = null;
};
