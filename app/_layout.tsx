import { Stack, useNavigationContainerRef, useRouter, useSegments } from "expo-router";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
// Fournit la position du clavier, mesurée nativement image par image, aux écrans qui
// s'y adaptent (barre de saisie du chat).
import { StatusBar } from "expo-status-bar";
import { KeyboardProvider } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { setSessionExpiredHandler } from "../lib/api";
import { sheetRecede } from "../lib/sheetRecede";
import {
  incrementPendingFriendRequests,
  refreshPendingFriendRequests,
} from "../lib/friendRequests";
import i18n from "../lib/i18n";
import {
  REPLY_ACTION,
  registerForPushNotifications,
  registerReplyCategory,
  sendReplyFromNotification,
} from "../lib/notifications";
// ⚠️ Importé au niveau module, pas dans un effet : la tâche doit être DÉFINIE avant que le
// système ne réveille l'app pour une notification — à ce moment-là aucun composant n'a été
// rendu, et une tâche non définie est simplement perdue.
import { registerDeliveryReceiptTask } from "../lib/deliveryReceipt";
import { bindSocket, connectSocket, pauseSocket, resumeSocket, setSocketBackground } from "../lib/socket";
import { setSessionStarter } from "../lib/session";
import { hydrateLiveShares } from "../lib/liveLocation";
import { clearTokens, getAccessToken, getRefreshToken, getUserId, hydrateLocalSettings, migrateSessionAccessibility } from "../lib/storage";
import { BOOT_KEYS, hydrateCache } from "../lib/cache";
import { initOutbox, kickOutbox } from "../lib/outbox";
import { syncAfterLiveMessage, syncOnConnect } from "../lib/sync";
import { initTheme, useThemeColors } from "../lib/theme";
import { initSounds, playReceived } from "../lib/sounds";
import { initNotificationSound, refreshNotificationSound } from "../lib/notificationSounds";
import { initHeaderStyle } from "../lib/headerStyle";
import { VoiceMiniPlayer } from "../components/VoiceMiniPlayer";
import { CallOverlay } from "../components/CallOverlay";
import {
  acceptCall,
  answeredFromSystem,
  callEnded,
  hangUp,
  isCallActive,
  resyncCall,
  incomingCall,
  peerAccepted,
  setMutedFromSystem,
  audioSessionActivated,
  type CallPeer,
} from "../lib/callEngine";
import { bindCallKit, setupCallKit } from "../lib/callKit";
import { registerVoipPush } from "../lib/voipPush";
import { bindNotificationOpen, bindSystemCalls } from "../modules/nexa-calls";
import { ToastStack } from "../components/ToastStack";
import { CallBanner } from "../components/CallBanner";
import ChoicesSheet from "../components/ChoicesSheet";
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context";
import { showToast } from "../lib/toasts";
import { getActiveConversation } from "../lib/unreadMessages";
import { requestContactsSegment } from "../lib/tabsNav";
import "./globals.css";

// ⚠️ À appeler au niveau MODULE, jamais dans un composant ou un effet : sans cela, le splash
// natif se retire DÈS LE PREMIER RENDU de l'arbre React — et à cet instant ce layout rend
// encore `null`, la décision d'authentification n'étant pas prise. On découvrait donc la vue
// racine native, BLANCHE quel que soit le thème, le temps de deux lectures du trousseau.
// C'est l'éclair blanc entre le splash bleu et l'app.
SplashScreen.preventAutoHideAsync().catch(() => {});
// Fondu à la disparition plutôt qu'une coupure sèche : le splash et le premier écran n'ont ni
// la même couleur ni la même mise en page. ⚠️ `fade` est iOS uniquement ; sur Android le
// splash se retire sans transition (le correctif du blanc, lui, vaut pour les deux).
SplashScreen.setOptions({ fade: true, duration: 250 });

/**
 * Alerte de la personne qui vient d'agir (demande d'ami envoyée, acceptée).
 *
 * ⚠️ Un BANDEAU (`showToast`) et non plus une notification locale programmée
 * (`scheduleNotificationAsync`, jusqu'au 11/09) : une notification système émise alors que
 * l'application est au premier plan dépend du `setNotificationHandler`, s'empile dans le
 * centre de notifications et ne mène nulle part quand on la touche. Le bandeau, lui, ouvre
 * l'écran concerné et disparaît de lui-même.
 */
const socialToast = (actor: { id: string; name: string; photoUrl?: string | null }, body: string) =>
  showToast({
    // Rattachée à la personne et non à une conversation : rien à refermer à l'ouverture d'un
    // chat, la clé sert seulement à distinguer ces alertes des messages.
    key: `friend:${actor.id}`,
    title: actor.name,
    body,
    photoUrl: actor.photoUrl ?? null,
    isGroup: false,
    // Les demandes se traitent dans l'onglet Contacts, segment « Amis ».
    href: "/(tabs)/search",
    onOpen: () => requestContactsSegment("friends"),
  });

type Actor = { id: string; name: string; photoUrl?: string | null };

type ConversationUpdated = {
  conversationId: string;
  message: { senderId: string };
  /**
   * Présent uniquement quand il y a matière à prévenir. C'est le SERVEUR qui tranche : lui
   * seul connaît la sourdine de chaque membre, l'état d'une demande de message et le premier
   * média d'un album. Sans ce champ, l'événement ne sert qu'à la liste des conversations.
   */
  alert?: { title: string; body: string; photoUrl: string | null; isGroup: boolean };
};

/**
 * MESSAGE REÇU PENDANT QUE L'APPLICATION EST OUVERTE.
 *
 * ⚠️ Écouté au niveau de l'APPLICATION et non dans la liste des conversations : celle-ci
 * n'est montée que sur son onglet, alors qu'un message peut arriver depuis n'importe quel
 * écran — et c'est précisément le cas où il faut prévenir.
 *
 * ⚠️ `conversation_updated` (room `user:`) et non `new_message` (room `conv:`) : le second
 * n'arrive qu'à ceux qui ont déjà la conversation ouverte, donc jamais à qui regarde
 * ailleurs.
 *
 * ⚠️ Déclaré au niveau MODULE : l'identité de la fonction doit survivre aux rendus pour que
 * le `off` ciblé retrouve le bon écouteur.
 */
const onConversationUpdated = (p: ConversationUpdated) => {
  if (!p.alert) return;
  /**
   * ⚠️ Le son vient AVANT le test de la conversation ouverte : un message reçu pendant qu'on
   * la lit s'entend aussi, comme sur WhatsApp. Seul le BANDEAU n'a pas lieu d'être, puisque le
   * message s'affiche déjà sous les yeux.
   *
   * ⚠️ Un seul point d'appel, et c'est celui-ci : `alert` n'est joint QUE lorsqu'il y a matière
   * à prévenir — jamais à l'émetteur, ni sur une conversation en sourdine, ni sur une demande
   * de message, ni sur les médias suivants d'un album. Jouer le son depuis l'écran de
   * conversation obligerait à refaire ce tri, que le serveur seul peut faire.
   *
   * ⚠️ L'application est forcément À L'ÉCRAN ici : en arrière-plan le socket est fermé et
   * c'est la notification système qui sonne. Les deux ne peuvent donc pas se superposer.
   */
  playReceived();
  // Conversation déjà sous les yeux : le message s'y affiche à l'instant, et un bandeau
  // par-dessus masquerait ce qu'on est en train de lire.
  if (getActiveConversation() === p.conversationId) return;
  showToast({
    key: p.conversationId,
    title: p.alert.title,
    body: p.alert.body,
    photoUrl: p.alert.photoUrl,
    isGroup: p.alert.isGroup,
    href: `/chat/${p.conversationId}`,
  });
};

const isTokenExpired = (token: string): boolean => {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64));
    return payload.exp * 1000 < Date.now();
  } catch {
    return true;
  }
};

// Recul de l'écran quand une feuille s'ouvre (voir `lib/sheetRecede.ts`).
// Échelle : en deçà de 0.90 la barre d'onglets se décolle visiblement du bas et l'écran
// paraît « lâché » plutôt que rangé derrière.
const RECEDE_SCALE = 0.92;
// Coins de l'écran reculé. Calé sur l'arrondi d'un écran d'iPhone récent, pas sur notre
// échelle de surfaces : c'est l'appareil qu'on imite ici, pas une carte de l'app.
const RECEDE_RADIUS = 38;
// Léger enfoncement vers le bas : la feuille arrivant du bas, un recul centré laisserait
// autant de noir en haut qu'en bas et l'écran semblerait flotter.
const RECEDE_LIFT = 10;

let callKitBound = false;

/**
 * Tout ce qui suppose un utilisateur CONNECTÉ : écouteurs temps réel (appels, bandeaux),
 * jeton VoIP, écran d'appel du système, compteur des demandes d'ami.
 *
 * ⚠️ Appelé à DEUX endroits : au lancement si une session existe déjà, ET à la fin de la
 * connexion (`verify.tsx`, via `lib/session.ts`). Jusqu'au 13/10 il ne l'était qu'au
 * lancement : après s'être connecté sans relancer l'app, personne n'écoutait
 * `call_incoming` / `call_accepted` / `call_ended`. L'appelé ne voyait pas l'appel (le
 * serveur, le voyant en ligne, n'envoie pas de push VoIP), l'appelant sonnait dans le vide
 * et, ne rejoignant le canal qu'à `call_accepted`, ne voyait jamais la vidéo. Remonté par
 * Hakan, reproduit sur simulateur.
 *
 * ⚠️ Rejouable sans risque : `bindSocket` remplace l'écouteur du même nom, et les
 * enregistrements (VoIP, CallKit) ont chacun leur garde.
 *
 * ⚠️ N'y met PAS `registerForPushNotifications` : il DEMANDE l'autorisation, et à la
 * connexion c'est l'écran `/permissions` qui doit l'expliquer avant.
 */
const startSession = () => {
  connectSocket()
    .then((socket) => {
      /**
       * ⚠️ `bindSocket` et non `socket.on` : le socket survit au rechargement de ce
       * module, et un écouteur rebranché sans retirer le précédent traite l'événement
       * deux fois, puis trois (le même message affichait trois bandeaux). Voir
       * `lib/socket.ts`.
       *
       * ⚠️ Ce qui suit n'a PAS de nettoyage : ces écouteurs vivent aussi longtemps que la
       * session, comme le socket. C'est `bindSocket` qui garantit l'unicité, pas le cycle
       * de vie du composant.
       */
      // Notifications in-app temps réel (demandes d'amis) quand l'app est ouverte.
      bindSocket(socket, "friend_request_received", "root", (p: { from: Actor }) => {
        socialToast(p.from, i18n.t("notifications.friend_request"));
        incrementPendingFriendRequests();
      });
      bindSocket(socket, "friend_request_accepted", "root", (p: { by: Actor }) => {
        socialToast(p.by, i18n.t("notifications.friend_accepted"));
      });
      /**
       * FILE D'ENVOI : à chaque (re)connexion, ce qui attendait part — y compris ce qui a été
       * écrit hors ligne avant un arrêt de l'app (`lib/outbox.ts`).
       */
      bindSocket(socket, "connect", "outbox", kickOutbox);
      kickOutbox();
      // Rattrapage : la mémoire locale de chaque conversation qui a bougé (`lib/sync.ts`).
      bindSocket(socket, "connect", "sync", syncOnConnect);
      // …et à chaque message reçu en direct, sans quoi seule la conversation ouverte s'en souvient.
      bindSocket(socket, "conversation_updated", "sync", syncAfterLiveMessage);
      if (socket.connected) syncOnConnect();

      /**
       * APPELS. ⚠️ Écoutés au niveau de l'APPLICATION, comme les messages : un appel
       * arrive quel que soit l'écran affiché, et c'est justement quand on regarde
       * ailleurs qu'il doit s'imposer. L'affichage est un calque
       * (`components/CallOverlay.tsx`), pas un écran de navigation.
       */
      bindSocket(
        socket,
        "call_incoming",
        "root",
        (p: { callId: string; from: CallPeer; type?: string }) =>
          incomingCall(p.callId, p.from, p.type === 'video' ? 'video' : 'audio'),
      );
      // L'autre a décroché : c'est à cet instant que l'appelant rejoint le canal — pas
      // avant, une sonnerie sans réponse serait facturée comme une conversation.
      bindSocket(socket, "call_accepted", "root", () => peerAccepted());
      bindSocket(
        socket,
        "call_ended",
        "root",
        (p: { callId: string; status: string }) => callEnded(p.callId, p.status),
      );

      /**
       * MESSAGE REÇU PENDANT QUE L'APPLICATION EST OUVERTE.
       *
       * ⚠️ Écouté ICI, au niveau de l'application, et non dans la liste des
       * conversations : celle-ci n'est montée que sur son propre onglet, alors qu'un
       * message peut arriver depuis n'importe quel écran — et c'est précisément le cas
       * où il faut prévenir.
       *
       * ⚠️ `conversation_updated` (room `user:`) et non `new_message` (room `conv:`) :
       * le second n'arrive qu'à ceux qui ont la conversation ouverte, donc jamais à qui
       * regarde ailleurs.
       *
       * ⚠️ C'est le SERVEUR qui décide s'il y a matière à alerter (champ `alert`) : lui
       * seul connaît la sourdine de chaque membre, l'état d'une demande de message et le
       * premier média d'un album. Sans alerte, l'événement ne sert qu'à la liste.
       */
      /**
       * ⚠️ Branché sous un NOM (« root ») : la liste des conversations écoute le même
       * événement pour une autre raison, et un `socket.off('conversation_updated')` sans
       * argument détacherait TOUT — quitter l'onglet Discussion aurait emporté celui-ci
       * avec lui, sans le moindre signe.
       *
       * ⚠️ La pastille des non-lus n'est PAS touchée ici : la liste s'en charge déjà, et
       * la compter deux fois la ferait monter par pas de deux.
       */
      bindSocket(socket, "conversation_updated", "root", onConversationUpdated);
    })
    .catch(() => {});
  // ⚠️ Séparée de l'enregistrement du jeton, qui s'arrête au simulateur (pas de push
  // distant) : la catégorie, elle, sert aussi aux notifications locales, et c'est ce
  // qui permet de l'essayer sans appareil réel.
  registerReplyCategory();
  // Le son des notifications choisi sur le COMPTE : la copie locale (son joué app ouverte,
  // canal Android) peut venir d'un autre compte ou d'un autre téléphone.
  refreshNotificationSound();

  /**
   * Écran d'appel du SYSTÈME (CallKit / ConnectionService).
   *
   * ⚠️ Déclaré au DÉMARRAGE et non au premier appel : sur iOS, le système doit
   * connaître l'application avant qu'un appel arrive, sinon le premier appel de la
   * session n'affiche rien.
   *
   * ⚠️ Les actions viennent de l'écran système et non de l'application : décrocher
   * depuis l'écran verrouillé doit produire exactement le même effet que le bouton
   * vert de l'application — d'où le passage par les mêmes fonctions du moteur.
   */
  /**
   * Jeton PushKit : c'est lui qui permet au serveur de faire sonner ce téléphone même
   * verrouillé. ⚠️ Séparé de `setupCallKit` : l'un déclare l'application au système,
   * l'autre donne au serveur une adresse où pousser. L'un sans l'autre ne sonne pas.
   */
  /**
   * ⚠️ AVANT tout le reste : réécrit la session pour qu'elle reste lisible écran
   * verrouillé. Sans cela, décrocher un appel depuis l'écran verrouillé échoue — le
   * trousseau est illisible et la requête part sans authentification.
   */
  migrateSessionAccessibility();

  registerVoipPush();

  // Android : écran d'appel et sonnerie du téléphone (sans effet sur iOS).
  bindSystemCalls({
    onAnswer: answeredFromSystem,
    onHangUp: () => hangUp(),
  });

  setupCallKit().then((ok) => {
    // Trace explicite : sans elle, l'absence d'écran système est indiscernable d'un
    // appel qui n'arrive pas. ⚠️ CallKit ne s'affiche PAS sur simulateur (pas de
    // téléphonie) — l'application retombe alors sur son propre écran, ce qui est le
    // comportement voulu.
    console.log(ok ? "[callkit] Écran d'appel système actif" : '[callkit] Indisponible');
    // ⚠️ Une seule fois par lancement : `bindCallKit` AJOUTE ses écouteurs à chaque appel,
    // et une session rouverte (déconnexion puis connexion) décrocherait deux fois.
    if (!ok || callKitBound) return;
    callKitBound = true;
    bindCallKit({
      // ⚠️ L'identifiant du système est transmis : décroché depuis l'écran
      // verrouillé, c'est la SEULE trace de l'appel que l'application possède.
      onAnswer: (callId) => acceptCall(callId),
      onEnd: () => hangUp(),
      onMute: (muted) => setMutedFromSystem(muted),
      onAudioSessionActivated: () => audioSessionActivated(),
    });
  });
  refreshPendingFriendRequests();
};
setSessionStarter(startSession);

export default function RootLayout() {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const segments = useSegments();
  const [checked, setChecked] = useState(false);
  // Miroir du drapeau, lisible depuis les écouteurs de notification : eux sont posés une
  // fois pour toutes et ne verraient jamais la valeur d'état changer.
  const checkedRef = useRef(false);
  // Conversation à ouvrir dès que le navigateur existe (voir `open` ci-dessous).
  const pendingChat = useRef<Record<string, string> | null>(null);
  // Notification de récompense (13/12) : ouvre l'onglet Actus, dont le segment par défaut est
  // le Classement, où se trouve la carte de la récompense. Même mise de côté au lancement à froid.
  const pendingRewards = useRef(false);
  /**
   * « Suis-je déjà dans le parcours de connexion ? », lisible depuis le handler de session
   * expirée — lui est posé une fois pour toutes et ne verrait jamais changer une valeur
   * d'état ni les segments capturés à sa création.
   */
  const inAuthRef = useRef(false);
  useEffect(() => {
    inAuthRef.current = segments[0] === "(auth)";
  }, [segments]);

  // Ouverture depuis une notification. Sans cela, taper une notification de message
  // se contentait de lancer l'app sur son dernier écran, sans mener à la conversation.
  useEffect(() => {
    const open = (data?: Record<string, unknown>) => {
      if (data?.type === "reward") {
        if (!checkedRef.current) pendingRewards.current = true;
        else router.navigate("/(tabs)/updates" as any);
        return;
      }
      const conversationId = data?.conversationId;
      if (typeof conversationId !== "string") return;
      // La notification porte deja le nom et la photo affiches (`displayName` /
      // `avatarUrl`, poses par le serveur pour l'extension iOS) : les transmettre evite
      // que l'en-tete du chat reste vide le temps du chargement.
      // `senderName` n'est present qu'en groupe — c'est ainsi que l'extension distingue
      // les deux cas, on s'en sert pareillement.
      const name = typeof data?.displayName === "string" ? data.displayName : "";
      const photo = typeof data?.avatarUrl === "string" ? data.avatarUrl : "";
      const type = typeof data?.senderName === "string" ? "group" : "direct";
      const params = { id: conversationId, name, photo, type };

      // ⚠️ Lancement À FROID depuis une notification : cette fonction est appelée AVANT que
      // le layout ait rendu quoi que ce soit, donc avant que le navigateur existe — la
      // navigation partait dans le vide et l'app s'ouvrait sur son écran par défaut. On la
      // met de côté, l'effet ci-dessous la rejoue une fois le navigateur monté.
      if (!checkedRef.current) {
        pendingChat.current = params;
        return;
      }
      router.push({ pathname: "/chat/[id]" as any, params });
    };

    /**
     * Toucher la notification l'ouvre ; répondre dans son champ de saisie envoie le
     * message SANS rien ouvrir. Les deux arrivent par le même écouteur, et c'est
     * `actionIdentifier` qui les distingue.
     */
    const handle = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      if (response.actionIdentifier === REPLY_ACTION) {
        const conversationId = data?.conversationId;
        if (typeof conversationId === "string" && response.userText) {
          // ⚠️ Aucune navigation : on répond justement pour ne pas ouvrir l'application.
          // L'identifiant de la notification sert de garde anti-doublon (voir la fonction).
          sendReplyFromNotification(
            conversationId,
            response.userText,
            response.notification.request.identifier,
          );
        }
        return;
      }
      open(data);
    };

    // App lancée DEPUIS la notification (elle était fermée) : l'événement est déjà passé
    // quand ce composant se monte, il faut donc le récupérer a posteriori.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) handle(response);
      })
      .catch(() => {});

    // App déjà lancée (arrière-plan ou premier plan).
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    // Android : nos notifications sont affichées par `modules/nexa-calls`, pas par Expo.
    const unbind = bindNotificationOpen(open);
    return () => {
      sub.remove();
      unbind();
    };
  }, [router]);

  // Ouverture différée : le navigateur vient d'être monté, la conversation mise de côté
  // pendant le lancement peut enfin s'ouvrir.
  useEffect(() => {
    if (checked && pendingRewards.current) {
      pendingRewards.current = false;
      const openUpdates = () => router.navigate("/(tabs)/updates" as any);
      if (Platform.OS !== "android") openUpdates();
      else {
        /**
         * ⚠️ Android : à son premier affichage, la barre d'onglets native annonce elle-même
         * « Discussions sélectionné » (action `JUMP_TO`), APRÈS nous : ouvrir Actus tout de
         * suite était aussitôt annulé. On attend donc cette annonce. Le délai n'est qu'un filet,
         * si une version future de la barre ne l'envoyait plus.
         */
        const go = () => {
          stop();
          clearTimeout(fallback);
          // Après l'action en cours, pas pendant.
          setTimeout(openUpdates, 0);
        };
        const stop = navigation.addListener("__unsafe_action__", (e) => {
          if (e.data.action.type === "JUMP_TO") go();
        });
        const fallback = setTimeout(go, 3000);
      }
    }
    if (!checked || !pendingChat.current) return;
    const params = pendingChat.current;
    pendingChat.current = null;
    router.push({ pathname: "/chat/[id]" as any, params });
  }, [checked, router, navigation]);

  // Le serveur ne notifie que les utilisateurs hors ligne : on ferme donc le socket dès
  // que l'app passe en arrière-plan, plutôt que d'attendre que la coupure se voie d'elle-même
  // (quelques secondes pendant lesquelles les messages n'étaient ni affichés ni notifiés).
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      // « inactive » = bascule d'app, centre de contrôle, appel entrant : l'utilisateur
      // est encore devant l'app, on ne coupe pas pour si peu.
      if (state === "background") {
        setSocketBackground(true);
        /**
         * ⚠️ PAS pendant un appel (28/10) : c'est par le socket qu'arrivent le décroché et le
         * raccroché de l'autre. Le fermer était la cause des appels « capricieux » — un
         * raccroché jamais reçu, un décroché jamais vu. Il se ferme à la fin de l'appel
         * (`afterEnd` dans `lib/callEngine.ts`), et le serveur, prévenu de l'arrière-plan,
         * continue d'envoyer les notifications de messages.
         */
        if (!isCallActive()) pauseSocket();
      } else if (state === "active") {
        setSocketBackground(false);
        resumeSocket();
        // L'écran d'appel doit dire où en est VRAIMENT l'appel, pas ce qu'on en savait.
        resyncCall();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    /**
     * ⚠️ SANS EFFET si l'on est DÉJÀ dans le parcours de connexion.
     *
     * Une requête d'un écran qu'on vient de quitter peut échouer bien après coup : sans ce
     * garde, elle renvoyait à l'accueil quelqu'un en train de s'inscrire, et le ramenait
     * à la première étape à chaque tentative. C'est le fond du problème du 12/09 — le
     * réessai en boucle de la liste des conversations n'en était que le déclencheur.
     */
    setSessionExpiredHandler(() => {
      if (inAuthRef.current) return;
      router.replace("/(auth)/welcome");
    });
    // Un partage de position peut avoir survécu à la fermeture de l'app : on reprend le
    // suivi là où il en était, plutôt que de le laisser figé jusqu'à son échéance.
    hydrateLiveShares().catch(() => {});

    /**
     * ⚠️ L'affichage ne dépend QUE de la décision d'authentification.
     *
     * `setChecked(true)` était la DERNIÈRE instruction, après l'ouverture du socket et
     * l'enregistrement du jeton push. Tant que ces deux-là n'avaient pas répondu, le layout
     * rendait `null` — donc rien à l'écran. Et il n'y avait aucun `try` : la moindre erreur
     * de l'un d'eux empêchait `setChecked(true)` d'être atteint, et l'app restait figée sur
     * un écran vide POUR TOUJOURS.
     *
     * Invisible au démarrage normal, où l'app est déjà lancée. Mais un lancement À FROID
     * depuis une notification est précisément le moment où le réseau n'est pas encore
     * établi et où l'enregistrement du jeton peut traîner ou échouer.
     *
     * Tout ce qui n'est pas la décision d'authentification se fait donc APRÈS le rendu, et
     * chaque tâche encaisse son échec de son côté.
     */
    const init = async () => {
      let authenticated = false;
      try {
        // ⚠️ ATTENDU, et non lancé à côté : c'est une lecture du trousseau. Non attendue, le
        // premier écran se peignait en CLAIR puis basculait en sombre une image plus tard —
        // second éclair au lancement, sur les appareils en thème sombre. On est sous le
        // splash à ce moment-là, donc l'attente ne se voit pas.
        await initTheme();
        // ⏳ Temporaire — variante d'en-tête de conversation en cours d'arbitrage.
        // ⚠️ PAS attendu, contrairement au thème : cela ne concerne qu'un écran, qui n'est
        // pas encore monté. L'attendre allongerait le lancement pour rien.
        initHeaderStyle().catch(() => {});
        // ⚠️ PAS attendu non plus : un son qui n'existe pas encore ne se voit pas, et
        // personne n'envoie de message avant que l'application soit montée.
        initSounds().catch(() => {});
        initNotificationSound().catch(() => {});
        const token = await getAccessToken();
        const refreshToken = await getRefreshToken();
        const inAuth = segments[0] === "(auth)";

        if (!token) {
          if (!inAuth) router.replace("/(auth)/welcome");
        } else if (isTokenExpired(token) && (!refreshToken || isTokenExpired(refreshToken))) {
          await clearTokens();
          router.replace("/(auth)/welcome");
        } else {
          if (inAuth) router.replace("/(tabs)");
          authenticated = true;
          /**
           * MÉMOIRE LOCALE chargée ICI, sous l'écran de démarrage.
           *
           * ⚠️ ATTENDUE, comme le thème : c'est le seul moment où une lecture disque ne se
           * voit pas, puisqu'on attend déjà le trousseau. Chargée après le premier rendu,
           * elle arriverait trop tard — les écrans auraient déjà décidé d'afficher un
           * indicateur de chargement, et on n'aurait fait que déplacer l'écran vide.
           *
           * ⚠️ Cloisonnée par compte : sans l'identifiant, on risquerait de montrer les
           * conversations du compte précédent sur ce téléphone.
           */
          const me = await getUserId();
          if (me) await hydrateCache(me, [...BOOT_KEYS]).catch(() => {});
          // File d'envoi du compte : les messages écrits hors ligne avant l'arrêt de l'app
          // repartent dès la première connexion. Lue ici pour que le chat puisse les afficher.
          if (me) await initOutbox(me).catch(() => {});
          /**
           * ⚠️ Réglages locaux de conversation chargés ici aussi : ils vivent dans le
           * trousseau, dont la lecture est asynchrone. L'écran de conversation se peignait
           * donc avec le fond par défaut avant de basculer sur le fond personnalisé — défaut
           * invisible tant que le fil lui-même se faisait attendre, flagrant depuis qu'il
           * s'affiche instantanément.
           */
          await hydrateLocalSettings().catch(() => {});
        }
      } catch {
        // Trousseau illisible : mieux vaut rendre l'app, quitte à ce qu'un appel échoue
        // ensuite avec son message, que la laisser sur un écran vide.
      } finally {
        checkedRef.current = true;
        setChecked(true);
      }

      if (!authenticated) return;

      registerForPushNotifications()
        .then(() => registerDeliveryReceiptTask())
        .catch(() => {});
      startSession();
    };

    init();

    // Filet. `init` pose `checked` dans un `finally`, donc le cas ne devrait pas se produire —
    // mais une lecture du trousseau qui ne répondrait JAMAIS (ni résolution ni rejet) laisserait
    // le splash à l'écran indéfiniment, ce qui serait bien pire que l'éclair qu'on corrige.
    const safety = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 3000);
    return () => clearTimeout(safety);
  }, []);

  // ⚠️ Le fond d'écran du navigateur est BLANC par défaut, quel que soit le thème : celui
  // de React Navigation est interne et ignore complètement le `dark:` de NativeWind. Tant
  // qu'un écran n'a pas fini de se peindre, c'est ce blanc qu'on voit — un flash à chaque
  // transition en mode sombre. On le cale donc sur la palette de l'app.
  const themeColors = useThemeColors();

  // Piloté sur le thread UI par la feuille ouverte : aucun aller-retour en JS, le recul
  // suit donc le doigt pendant le glissement de fermeture.
  const recedeStyle = useAnimatedStyle(() => {
    const p = sheetRecede.value;
    return {
      transform: [
        { scale: 1 - p * (1 - RECEDE_SCALE) },
        { translateY: p * RECEDE_LIFT },
      ],
      borderRadius: p * RECEDE_RADIUS,
    };
  });

  if (!checked) return null;

  // Fond noir : c'est ce qu'on découvre autour de l'écran une fois qu'il a reculé.
  return (
    <GestureHandlerRootView
      style={{ flex: 1, backgroundColor: "#000" }}
      // ⚠️ Retrait du splash accroché à `onLayout` de la racine, et non à un effet sur
      // `checked` : un effet s'exécute après le commit React, mais rien ne garantit que la
      // vue ait été POSÉE — on rouvrirait la fenêtre blanche qu'on vient de fermer, en plus
      // court. `onLayout` ne se déclenche qu'une fois la racine mesurée et montée.
      onLayout={() => {
        SplashScreen.hideAsync().catch(() => {});
      }}
    >
    <KeyboardProvider>
    {/* Android : sans ce réglage, l'heure et la batterie restent blanches, donc invisibles en clair. */}
    {Platform.OS === "android" && <StatusBar style="auto" />}
    <View style={{ flex: 1 }}>
    {/* ⚠️ Hors du `Stack` : un vocal doit continuer d'être signalé quand on QUITTE la
        conversation où il joue — monté dans un écran, ce rappel disparaîtrait avec lui. */}
    <VoiceMiniPlayer />
    {/* ⚠️ Un appel couvre TOUT l'écran. Rendu avant le `Stack` comme les autres calques,
        il ne passe au-dessus que par son `zIndex` — sans lui, il est simplement invisible. */}
    <CallOverlay />
    {/* ⚠️ Hors du `Stack`, pour la même raison : une alerte annonce ce qui se passe
        AILLEURS que sur l'écran courant, elle ne peut donc pas appartenir à un écran. */}
    <ToastStack />
    {/* Menus de plus de trois choix sur Android (`lib/choices`). */}
    {Platform.OS === "android" && <ChoicesSheet />}
    {/* Appel réduit : bandeau vert DANS LE FLUX, qui repousse l'application vers le bas. */}
    <CallBanner />
    {/*
      ⚠️ Second `SafeAreaProvider`, TOUJOURS présent : il mesure les marges de SA propre
      zone. Quand le bandeau d'appel occupe la barre d'état, la navigation commence dessous
      et sa marge du haut tombe à zéro — sans lui, chaque écran ajouterait la hauteur de la
      barre d'état sous le bandeau. ⚠️ Jamais conditionnel : l'ajouter ou le retirer
      remonterait toute la navigation, qui perdrait sa pile d'écrans en plein appel.
      `initialWindowMetrics` évite une image vide au premier rendu, le temps de la mesure.
    */}
    <SafeAreaProvider initialMetrics={initialWindowMetrics} style={{ flex: 1 }}>
    {/* ⚠️ La feuille elle-même n'est PAS ici : elle vit dans un `Modal`, donc au-dessus de
        cette vue et hors de sa transformation — c'est justement ce qui permet de reculer
        l'écran sans reculer la feuille avec.
        ⚠️ Le recul est À L'INTÉRIEUR du `SafeAreaProvider`, jamais autour : le provider
        natif renvoie ses marges au JS dès que son CADRE À L'ÉCRAN change, et une mise à
        l'échelle le change à chaque image. Placé dans la vue qui rétrécit, il déclenchait
        un rendu de toute la navigation 60 fois par seconde — l'ouverture d'un drawer
        saccadait (régression du 25/09, quand ce second provider est apparu). */}
    <Animated.View style={[{ flex: 1, overflow: "hidden" }, recedeStyle]}>
    <Stack screenOptions={{ contentStyle: { backgroundColor: themeColors.canvas } }}>
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="chat/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="chat/new" options={{ headerShown: false }} />
      <Stack.Screen
        name="chat/live"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="chat/details"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="chat/media"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen name="user/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="calls/[id]" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen
        name="web-login"
        options={{ headerShown: false, animation: 'slide_from_right' }}
      />
      <Stack.Screen name="privacy" options={{ headerShown: false }} />
      <Stack.Screen name="blocked" options={{ headerShown: false }} />
      <Stack.Screen
        name="delete-account"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="devices"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen name="requests" options={{ headerShown: false }} />
      <Stack.Screen
        name="points-past"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="points-history"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="points-rules"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="archived"
        options={{ headerShown: false, animation: "slide_from_right" }}
      />
      <Stack.Screen name="group/new" options={{ headerShown: false }} />
      <Stack.Screen name="group/[id]" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen
        name="story/[id]"
        options={{
          headerShown: false,
          presentation: "fullScreenModal",
          animation: "slide_from_bottom",
        }}
      />
      <Stack.Screen name="story/create" options={{ headerShown: false }} />
      {/* Story sponsorisée (21/12), présentée comme une story. */}
      <Stack.Screen
        name="sponsored/[id]"
        options={{ headerShown: false, presentation: "fullScreenModal", animation: "slide_from_bottom" }}
      />
      {/* Dernière étape de l'inscription : ce que l'app demandera, et pourquoi.
          ⚠️ Pas de retour en arrière (`gestureEnabled: false`) — le compte est créé, revenir
          à la saisie du code n'aurait aucun sens. */}
      <Stack.Screen
        name="permissions"
        options={{ headerShown: false, gestureEnabled: false }}
      />
      {/* Raccourci appareil photo de l'onglet Discussion. ⚠️ Sans en-tête : la caméra est
          plein écran et porte ses propres commandes (fermer, flash, objectif). */}
      <Stack.Screen
        name="capture"
        options={{ headerShown: false, animation: "slide_from_bottom" }}
      />
    </Stack>
    </Animated.View>
    </SafeAreaProvider>
    </View>
    </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
