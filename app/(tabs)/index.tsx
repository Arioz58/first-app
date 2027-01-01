import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { ActivityIndicator, Alert, FlatList, RefreshControl, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../components/Icon';
import { apiRequest, clearConversation } from '../../lib/api';
import { CACHE_CONVERSATIONS, readCache, writeCache } from '../../lib/cache';
import { useConnectionOffline } from '../../lib/connection';
import { requestScrollToMessage } from '../../lib/chatNav';
import { ROUND } from '../../lib/radius';
import { TAB_BAR_CLEARANCE } from '../../lib/layout';
import { getSocket, retrySocket } from '../../lib/socket';
import {
  bumpUnread,
  clearUnread,
  setConversationUnread,
  setUnreadCounts,
} from '../../lib/unreadMessages';
import { getUserId } from '../../lib/storage';
import {
  createCustomFilter,
  deleteCustomFilter,
  fetchCustomFilters,
  updateCustomFilter,
  type CustomFilter,
} from '../../lib/customFilters';
import { FilterEditorSheet } from '../../components/FilterEditorSheet';
import { FilterManagerSheet } from '../../components/FilterManagerSheet';
import { requestContactsSegment } from '../../lib/tabsNav';
import { useThemeColors } from '../../lib/theme';
import BottomSheet from '../../components/BottomSheet';
import { UserAvatar } from '../../components/UserAvatar';
import { ConversationRow } from '../../components/ConversationRow';
import { isMissedCall, type CallInfo } from '../../lib/callHistory';
import { ConversationSwipe } from '../../components/ConversationSwipe';
import { SponsoredPinRow } from '../../components/SponsoredPinRow';
import { useSponsoredPin } from '../../lib/sponsored';
import { showChoices } from '../../lib/choices';

const NEXA = '#1E40AF';


/**
 * Sourdine « toujours » — même sentinelle que dans le chat (`app/chat/[id].tsx`).
 *
 * ⚠️ Une date lointaine plutôt qu'une valeur spéciale : le serveur compare simplement à
 * maintenant, et un troisième état serait à gérer partout où la sourdine est lue.
 */
const MUTE_FOREVER = new Date('2999-12-31T00:00:00Z').toISOString();
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600 * 1000).toISOString();
/** En sourdine à cet instant ? (une échéance passée ne compte plus). */
const isMuted = (conv: { mutedUntil?: string | null }) =>
  !!conv.mutedUntil && new Date(conv.mutedUntil) > new Date();

// Ombre portée du FAB (iOS + Android).
const FAB_SHADOW = {
  shadowColor: '#000',
  shadowOpacity: 0.25,
  shadowRadius: 6,
  shadowOffset: { width: 0, height: 3 },
  elevation: 6,
};

// Actions du FAB. Défini hors du composant : ne dépend que du router.
const FAB_ACTIONS: {
  key: 'new_group' | 'new_chat' | 'add_contact';
  icon: IconName;
  run: (router: ReturnType<typeof useRouter>) => void;
}[] = [
  { key: 'new_chat', icon: 'chatbubble-ellipses', run: (r) => r.push('/chat/new' as any) },
  { key: 'new_group', icon: 'people', run: (r) => r.push('/group/new' as any) },
  {
    key: 'add_contact',
    icon: 'person-add',
    run: (r) => {
      // Le segment est transmis par relais mémoire, pas par paramètre de route.
      requestContactsSegment('directory');
      r.navigate('/(tabs)/search' as any);
    },
  },
];

/** ⚠️ Référence STABLE : un `[]` littéral serait une nouvelle valeur à chaque rendu,
 *  ce qui ferait échouer la mémoïsation des lignes. */
const EMPTY_TAGS: { name: string; color: string }[] = [];

const FILTERS = ['all', 'unread', 'favorites', 'groups'] as const;
type BuiltinFilter = (typeof FILTERS)[number];
/**
 * Filtre actif : l'un des quatre intégrés, ou l'identifiant d'un filtre personnalisé.
 *
 * ⚠️ Un seul état pour les deux : ce sont des puces d'une même barre, dont une seule est
 * active à la fois. Deux états séparés autoriseraient « Non lues » ET « Boulot » ensemble,
 * ce que la barre ne sait pas montrer.
 */
type Filter = BuiltinFilter | { customId: string };
const isBuiltin = (f: Filter): f is BuiltinFilter => typeof f === 'string';

// Résultat de recherche dans le contenu des messages (backend).
type SearchMsg = {
  id: string;
  content: string | null;
  createdAt: string;
  conversationId: string;
  conversation: {
    type: 'direct' | 'group';
    name: string | null;
    photoUrl: string | null; // groupes
    members: { userId: string; user: { id: string; name: string; photoUrl: string | null } }[];
  };
};
type FriendLite = { id: string; name: string; photoUrl: string | null };

type Message = {
  id: string;
  senderId: string;
  content: string | null;
  type: string;
  mediaType: string | null;
  createdAt: string;
  conversationId?: string;
  /** Médias d'un même envoi : plusieurs messages, une seule bulle chez le destinataire. */
  batchId?: string | null;
  /** Bulle d'appel : l'appel lui-même (aperçu, et non-lu seulement s'il est manqué). */
  call?: CallInfo | null;
};
type Member = { userId: string; user: { id: string; name: string; photoUrl: string | null } };
/**
 * Pin sponsorisé (21/12) : la ligne prend place APRÈS les `SPONSORED_SLOT` premières
 * conversations (comme sur la maquette validée par Hakan), sur le filtre « Toutes » seulement.
 */
const SPONSORED_SLOT = 2;
const SPONSORED_ROW = { id: '__sponsored__', sponsored: true as const };
type SponsoredRow = typeof SPONSORED_ROW;

type Conversation = {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  photoUrl: string | null; // groupes
  members: Member[];
  messages: Message[];
  unreadCount: number;
  manualUnread: boolean; // remise en non lu à la main : pastille sans nombre
  pinnedAt: string | null;
  favoritedAt: string | null;
  archivedAt: string | null; // rangée dans les archives (hors de cette liste)
  mutedUntil: string | null;
  lastMessageAt: string;
};

// Même ordre que le backend : épinglées d'abord (plus récemment épinglée en tête),
// puis par date du dernier message. Rejoué côté client après chaque event socket.
const sortConversations = (list: Conversation[]) =>
  [...list].sort((a, b) => {
    if (a.pinnedAt && b.pinnedAt) return +new Date(b.pinnedAt) - +new Date(a.pinnedAt);
    if (a.pinnedAt) return -1;
    if (b.pinnedAt) return 1;
    return +new Date(b.lastMessageAt) - +new Date(a.lastMessageAt);
  });

/**
 * Durée d'affichage de la confirmation « connexion rétablie ».
 * Assez pour être lue, assez court pour ne pas encombrer la liste — elle annonce un retour
 * à la normale, pas un problème.
 */
const BACK_ONLINE_MS = 3000;

export default function ConversationsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  /**
   * MÉMOIRE LOCALE : la liste s'affiche AVANT que le serveur ait répondu.
   *
   * ⚠️ Lue une seule fois, à l'initialisation de l'état (fonction passée à `useState`, donc
   * évaluée au premier rendu et jamais rejouée). C'est tout l'intérêt : l'écran a quelque
   * chose à peindre dès sa première image, là où il affichait un indicateur pendant tout
   * l'aller-retour réseau — ~250 ms depuis Railway, davantage sur un réseau mobile chargé.
   *
   * ⚠️ L'indicateur de chargement ne subsiste que pour le PREMIER lancement, quand rien n'a
   * encore été mis en cache (`null`). Avec un cache vide mais connu (`[]`), c'est l'écran
   * « aucune conversation » qu'il faut montrer, pas une attente.
   */
  const cachedConversations = readCache<Conversation[]>(CACHE_CONVERSATIONS);
  const [conversations, setConversations] = useState<Conversation[]>(cachedConversations ?? []);
  const sponsoredPin = useSponsoredPin('list');
  const isFocused = useIsFocused();
  // La rangée sponsorisée est-elle à l'écran ? (un affichage ne compte que si elle l'est)
  const [pinsOnScreen, setPinsOnScreen] = useState(false);
  const onListViewable = useRef(({ viewableItems }: { viewableItems: { item: unknown }[] }) => {
    setPinsOnScreen(viewableItems.some((v) => (v.item as SponsoredRow).id === SPONSORED_ROW.id));
  }).current;
  const [loading, setLoading] = useState(cachedConversations === null);
  const [refreshing, setRefreshing] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [requestCount, setRequestCount] = useState(0);
  const [fabOpen, setFabOpen] = useState(false);
  /**
   * Action de feuille différée jusqu'au DÉMONTAGE de celle-ci.
   *
   * Partagée par les deux feuilles de l'écran (« … » d'une conversation et FAB) : elles ne
   * peuvent pas être ouvertes en même temps, chacune étant un `Modal`.
   *
   * ⚠️ Ces actions présentent toutes un écran (une `Alert` native, une navigation). Les
   * lancer au tap revient à présenter par-dessus une feuille encore en cours de fermeture :
   * l'animation se voit mal, et iOS peut laisser un modal fantôme qui capte les touches.
   * Même motif que `AttachmentSheet`, et exactement ce que le prop `onClosed` de
   * `BottomSheet` existe pour permettre.
   */
  const pendingActionRef = useRef<(() => void) | null>(null);
  /**
   * ⚠️ `useThemeColors()` et non la constante `NEXA` du fichier pour les icônes d'en-tête :
   * elles sont posées sur `bg-blue-950` en mode sombre, où `#1E40AF` n'aurait presque aucun
   * contraste. Le hook éclaircit l'accent en sombre, c'est précisément son rôle.
   */
  const colors = useThemeColors();
  const [filter, setFilter] = useState<Filter>('all');
  // --- Filtres personnalisés ---
  const [customFilters, setCustomFilters] = useState<CustomFilter[]>([]);
  const [filterEditorOpen, setFilterEditorOpen] = useState(false);
  /**
   * ⚠️ Conservé jusqu'au DÉMONTAGE de la feuille, comme la cible des actions : la feuille
   * tire son contenu de cette valeur, et la lâcher pour fermer escamoterait l'animation.
   */
  const [editingFilter, setEditingFilter] = useState<CustomFilter | null>(null);
  const [filterManagerOpen, setFilterManagerOpen] = useState(false);
  /**
   * Editeur a ouvrir une fois le gestionnaire DEMONTE.
   *
   * ⚠️ Meme differe que les actions de la feuille « … » : ouvrir une feuille pendant qu'une
   * autre se ferme laisse un modal fantome. Ici on ne les IMBRIQUE pas (le gestionnaire
   * s'efface au profit de l'editeur), donc il faut attendre sa fermeture.
   */
  const pendingFilterRef = useRef<CustomFilter | null | 'none'>('none');
  /**
   * Conversation affichée par la feuille « … », et ouverture de celle-ci.
   *
   * ⚠️ DEUX états et non un seul. La feuille épouse la hauteur de son contenu : si celui-ci
   * dépend de `actionTarget`, le passer à `null` pour fermer le fait disparaître AVANT
   * l'animation — la hauteur tombe à zéro et la feuille s'escamote au lieu de redescendre.
   * C'est ce qui la rendait plus brusque que les autres (celle du FAB rend ses actions sans
   * condition, et glisse donc normalement).
   *
   * La cible n'est donc effacée qu'une fois la feuille DÉMONTÉE (`onClosed`).
   */
  const [actionTarget, setActionTarget] = useState<Conversation | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const openActions = (conv: Conversation) => {
    setActionTarget(conv);
    setActionsOpen(true);
  };
  // Recherche (barre toujours visible)
  const [query, setQuery] = useState('');
  const [msgResults, setMsgResults] = useState<SearchMsg[]>([]);
  const [friendResults, setFriendResults] = useState<FriendLite[]>([]);
  const [searching, setSearching] = useState(false);
  const searchReq = useRef(0);
  // L'écouteur socket est monté une seule fois : il lit l'id via une ref, pas via le state.
  const currentUserIdRef = useRef<string | null>(null);
  /**
   * Miroir de la liste, pour l'écouteur socket.
   *
   * ⚠️ Il est monté une seule fois : sans cette ref, il lirait indéfiniment la liste du
   * premier rendu. Et c'est elle qui permet de décider AVANT l'updater, plutôt que dedans.
   */
  const convRef = useRef<Conversation[]>([]);
  useEffect(() => {
    convRef.current = conversations;
  }, [conversations]);

  /** Albums déjà comptés — voir le handler `conversation_updated`. */
  const seenBatchesRef = useRef<Set<string>>(new Set());
  // Appels déjà comptés comme manqués : un même appel ne doit monter la pastille qu'une fois.
  const countedCallsRef = useRef<Set<string>>(new Set());

  /**
   * Dernière mise à jour en échec.
   *
   * ⚠️ Jusqu'au 11/09, l'échec était avalé par un `catch` vide : la liste gardait ses données
   * — c'est bien — mais SANS rien réessayer ni le dire. Elle pouvait donc rester périmée
   * jusqu'au prochain passage sur l'onglet, sans que l'utilisateur comprenne pourquoi ses
   * nouveaux messages n'apparaissaient pas. C'était le dernier chemin par lequel il fallait
   * encore « rafraîchir à la main ».
   */
  /**
   * Bandeau de connexion : `offline` (rouge) → `back` (vert, bref) → rien.
   *
   * ⚠️ Trois états et non un booléen : « tout va bien » et « la connexion vient de revenir »
   * ne s'affichent pas pareil, et la confirmation doit s'effacer d'elle-même. Un booléen
   * n'aurait pas su distinguer un chargement réussi ORDINAIRE — qui ne doit RIEN afficher —
   * d'un retour après coupure.
   */
  const [banner, setBanner] = useState<'offline' | 'back' | null>(null);
  /**
   * ⚠️ Une ref en plus de l'état : les écouteurs du socket sont posés une seule fois et ne
   * verraient jamais l'état changer. C'est elle qui dit s'il y a eu coupure, donc s'il y a
   * lieu d'afficher la confirmation verte.
   */
  const wasOfflineRef = useRef(false);
  const backTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ⚠️ Annulé au démontage : un minuteur qui survit à son écran est exactement ce qui a
  // rendu l'onboarding impraticable le 12/09.
  useEffect(
    () => () => {
      if (backTimerRef.current) clearTimeout(backTimerRef.current);
      backTimerRef.current = null;
    },
    [],
  );

  /** Coupure constatée : bandeau rouge, et la confirmation en attente est annulée. */
  const showOffline = useCallback(() => {
    if (backTimerRef.current) {
      clearTimeout(backTimerRef.current);
      backTimerRef.current = null;
    }
    wasOfflineRef.current = true;
    setBanner('offline');
  }, []);

  /**
   * Coupure constatée par le SOCKET (`lib/connection`), par opposition à un échec de requête.
   *
   * ⚠️ On lit un verdict, on ne l'établit pas : `lib/socket` a déjà écarté les refus de
   * handshake qui ne font qu'annoncer un renouvellement de jeton — le cas ordinaire au retour
   * d'arrière-plan, et la cause du faux bandeau rouge du 15/09.
   *
   * ⚠️ Le retour à `false` ne fait rien ici : c'est `onReconnect` qui recharge, et le succès
   * du chargement qui bascule le bandeau au vert puis l'efface. Effacer le bandeau dès la
   * reconnexion le ferait disparaître avant que la liste soit à jour, donc annoncer une
   * fraîcheur qui n'existe pas encore.
   */
  const socketOffline = useConnectionOffline();
  useEffect(() => {
    if (socketOffline) showOffline();
  }, [socketOffline, showOffline]);

  /**
   * ⚠️ Mémoïsée : elle est utilisée par deux effets, qui la réclament en dépendance. Sa seule
   * dépendance est `showOffline`, elle-même stable — l'ajouter ne rejoue donc aucun effet.
   * (Jusqu'au 13/09, une ref `fetchRef` tenait ce rôle ; elle n'existait que pour le réessai
   * automatique, supprimé depuis.)
   */
  const fetchConversations = useCallback(async () => {
    try {
      const data = await apiRequest<Conversation[]>('/conversations');
      /**
       * ⚠️ La confirmation verte n'est montrée QUE si l'on revenait d'une coupure : sinon
       * elle clignoterait à chaque chargement réussi — au démarrage, à chaque retour sur
       * l'onglet — pour annoncer une bonne nouvelle que personne n'attendait.
       */
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setBanner('back');
        if (backTimerRef.current) clearTimeout(backTimerRef.current);
        backTimerRef.current = setTimeout(() => {
          backTimerRef.current = null;
          setBanner(null);
        }, BACK_ONLINE_MS);
      } else {
        setBanner(null);
      }
      setConversations(sortConversations(data));
      // Le badge de l'onglet suit la liste : le serveur fait foi à chaque rechargement.
      // Les archives en sont exclues, et un « non lu » posé à la main compte pour un.
      setUnreadCounts(
        Object.fromEntries(
          data
            .filter((c) => !c.archivedAt)
            .map((c) => [c.id, c.unreadCount || (c.manualUnread ? 1 : 0)]),
        ),
      );
    } catch {
      /**
       * AUCUN réessai automatique : on affiche le bandeau, et c'est l'utilisateur qui
       * relance (décision du 12/09).
       *
       * ⚠️ Une relance périodique s'acharnerait précisément quand il ne faut pas : si c'est
       * le SERVEUR qui faiblit, chaque client le rappellerait toutes les quelques secondes —
       * et `GET /conversations` fait un COUNT par conversation. Une panne se transformerait
       * en martèlement par ses propres clients, au pire moment.
       *
       * ⚠️ Le rattrapage, lui, est déclenché par un ÉVÉNEMENT et non par une interrogation
       * répétée : quand le socket se reconnecte, une seule requête part (`onReconnect`). Et
       * si elle n'aboutit pas, le bandeau reste — appuyer dessus, tirer la liste ou revenir
       * sur l'écran relance à la main.
       */
      showOffline();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    apiRequest<unknown[]>('/conversations/requests')
      .then((r) => setRequestCount(r.length))
      .catch(() => {});
  }, [showOffline]);

  /**
   * Pastilles posées depuis le cache, au montage.
   *
   * ⚠️ Sans cela, le badge de l'onglet et celui de l'icône restaient à zéro le temps de
   * l'aller-retour, puis sautaient à leur valeur : la liste s'affichait instantanément mais
   * les compteurs, eux, trahissaient l'attente.
   */
  useEffect(() => {
    if (!cachedConversations) return;
    setUnreadCounts(
      Object.fromEntries(
        cachedConversations
          .filter((c) => !c.archivedAt)
          .map((c) => [c.id, c.unreadCount || (c.manualUnread ? 1 : 0)]),
      ),
    );
    // ⚠️ Au MONTAGE seulement : `cachedConversations` ne change jamais (lu une fois), et
    // rejouer ceci écraserait les compteurs tenus à jour par le socket.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Le cache suit la liste AFFICHÉE, et pas seulement les réponses du serveur.
   *
   * ⚠️ C'était le défaut du premier jet : le cache n'était écrit que par
   * `fetchConversations`, si bien qu'un message reçu par socket faisait avancer le compteur à
   * l'écran mais pas sur le disque. Au lancement suivant, la mémoire locale annonçait donc
   * « rien à lire » pour une conversation qui avait des non-lus — et le fil s'ouvrait en bas
   * au lieu du repère de reprise.
   *
   * ⚠️ Rien n'est écrit tant que le premier chargement n'a pas eu lieu : on écraserait le
   * cache avec la liste vide du tout premier rendu.
   */
  useEffect(() => {
    if (loading) return;
    writeCache(CACHE_CONVERSATIONS, conversations);
  }, [conversations, loading]);

  useFocusEffect(
    useCallback(() => {
      getUserId().then((id) => {
        setCurrentUserId(id);
        currentUserIdRef.current = id;
      });
      fetchConversations();
      // ⚠️ Rechargés au focus comme la liste : un filtre créé depuis un autre appareil doit
      // apparaître ici. Échec silencieux — sans filtres, la barre garde ses quatre puces
      // intégrées et l'écran reste utilisable.
      fetchCustomFilters()
        .then(setCustomFilters)
        .catch(() => {});
    }, [fetchConversations]),
  );

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    // `conversation_updated` (room `user:`) et non `new_message` (room `conv:`) :
    // seul le premier arrive pour une conversation qu'on n'a pas ouverte.
    /**
     * ⚠️ Écouteur NOMMÉ, retiré nommément au démontage. `socket.off('conversation_updated')`
     * sans argument détache TOUS les écouteurs de l'événement — y compris celui de
     * `app/_layout.tsx`, qui affiche les bandeaux d'alerte : quitter cet onglet rendait
     * alors l'application muette jusqu'à son prochain lancement.
     */
    const onConversationUpdated = (
      { conversationId, message }: { conversationId: string; message: Message },
    ) => {
        /**
         * ⚠️ Un ALBUM ne compte qu'UNE fois. L'envoi de N médias émet N événements (un
         * message ne porte qu'une pièce jointe) alors que le destinataire ne verra qu'une
         * bulle : la pastille montait à N et la liste se réordonnait N fois. On retient le
         * `batchId` déjà vu — même jeton, même unité.
         *
         * Le `Set` n'est jamais purgé : un `batchId` porte l'horodatage de son envoi, il
         * n'est jamais réémis, et l'écran est démonté bien avant que sa taille compte.
         */
        const known = message.batchId && seenBatchesRef.current.has(message.batchId);
        if (message.batchId) seenBatchesRef.current.add(message.batchId);

        /**
         * ⚠️ LES EFFETS DE BORD SONT SORTIS DE L'UPDATER (11/09).
         *
         * `fetchConversations()` et `bumpUnread()` étaient appelés à l'intérieur du
         * `setConversations(prev => …)`. React se réserve le droit de rejouer un updater
         * pendant un rendu : le compteur de non-lus était alors modifié PENDANT le rendu
         * d'un autre composant, et React le signalait — « Cannot update a component while
         * rendering a different component », avec la barre d'onglets en cause puisque c'est
         * elle qui affiche la pastille. Apparu sous une rafale de messages, là où plusieurs
         * mises à jour se bousculent dans la même image.
         *
         * Un updater doit être PUR : il calcule le prochain état à partir du précédent, rien
         * d'autre. Ce qui déclenche un ailleurs se décide avant lui.
         */
        const exists = convRef.current.some((c) => c.id === conversationId);
        const fromMe = message.senderId === currentUserIdRef.current;
        // Conversation inconnue (créée à l'instant) : on recharge la liste.
        if (!exists) {
          fetchConversations();
          return;
        }
        /**
         * Une bulle d'appel ne compte comme non lue que MANQUÉE (règle du serveur, voir
         * `CALL_UNREAD_SQL`). Or elle arrive ici dès la SONNERIE, donc jamais manquée à cet
         * instant : c'est `call_message_updated`, plus bas, qui la comptera si elle le devient.
         */
        const countable =
          message.type !== 'call' || (!!message.call && isMissedCall(message.call, currentUserIdRef.current));
        if (countable && message.type === 'call' && message.call) countedCallsRef.current.add(message.call.id);
        if (!fromMe && !known && countable) bumpUnread(conversationId);

        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.id === conversationId);
          if (idx === -1) return prev;
          const updated = [...prev];
          updated[idx] = {
            ...updated[idx],
            messages: [message],
            lastMessageAt: message.createdAt,
            // Mes propres messages ne comptent jamais comme non lus. Si la
            // conversation est ouverte, le chat la remarque lue et le refetch
            // au retour sur cet écran remettra le compteur à zéro.
            unreadCount:
              fromMe || known || !countable ? updated[idx].unreadCount : updated[idx].unreadCount + 1,
          };
          return sortConversations(updated);
        });
    };
    socket.on('conversation_updated', onConversationUpdated);

    /**
     * Un appel a changé d'état : l'aperçu suit (« Appel en cours… » → « Appel manqué »), et
     * la pastille monte s'il vient de devenir MANQUÉ pour moi.
     *
     * ⚠️ Compté UNE fois par appel (`countedCallsRef`) : l'événement peut arriver plusieurs
     * fois pour le même appel (reconnexion, deux appareils qui raccrochent ensemble).
     * ⚠️ Écouteur NOMMÉ, pour la même raison que `conversation_updated` : l'écran de
     * conversation écoute aussi cet événement.
     */
    const onCallMessageUpdated = (d: { conversationId: string; messageId: string; call: CallInfo }) => {
      const conv = convRef.current.find((c) => c.id === d.conversationId);
      if (!conv) return;
      const newlyMissed =
        isMissedCall(d.call, currentUserIdRef.current) && !countedCallsRef.current.has(d.call.id);
      if (newlyMissed) {
        countedCallsRef.current.add(d.call.id);
        bumpUnread(d.conversationId);
      }
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== d.conversationId) return c;
          const last = c.messages[0];
          return {
            ...c,
            messages: last?.id === d.messageId ? [{ ...last, call: d.call }] : c.messages,
            unreadCount: newlyMissed ? c.unreadCount + 1 : c.unreadCount,
          };
        }),
      );
    };
    socket.on('call_message_updated', onCallMessageUpdated);

    socket.on('added_to_group', () => fetchConversations());

    // Reconnexion (retour au premier plan, réseau retrouvé) : les `conversation_updated`
    // émis pendant la coupure sont perdus. `useFocusEffect` ne rejoue pas au retour
    // d'arrière-plan — l'écran n'a jamais perdu le focus — d'où ce rechargement.
    /**
     * ⚠️ ÉCOUTEUR NOMMÉ, retiré nommément. `socket.off('connect')` sans argument détache TOUS
     * les écouteurs de l'événement — et `connect` est le seul qu'écoutent trois endroits à la
     * fois (cet écran, l'écran de conversation, `lib/socket`). Quitter une conversation
     * emportait donc celui-ci, et la liste cessait de se recharger à la reconnexion : c'est le
     * « parfois je dois rafraîchir pour voir les nouveaux messages » signalé le 11/09. Le
     * « parfois » tenait à ce qu'il fallait avoir ouvert puis quitté une conversation.
     */
    /**
     * RECONNEXION — on recharge, quelle qu'ait été la cause de la coupure.
     *
     * ⚠️ Ce n'est PAS du polling, et la distinction est tout l'objet de la décision du
     * 12/09 : on n'interroge jamais le serveur pour savoir s'il répond. Le socket, lui,
     * retente de lui-même (c'est son fonctionnement, avec un délai qui s'allonge jusqu'à
     * 5 s) — on se contente d'écouter son succès. Le coût ajouté est UNE requête, au moment
     * exact où elle a une chance d'aboutir.
     *
     * Ce rattrapage est nécessaire dans les deux cas de coupure : les `conversation_updated`
     * émis pendant l'absence sont perdus, et `useFocusEffect` ne rejoue pas au retour
     * d'arrière-plan — l'écran n'a jamais perdu le focus. C'est le « je dois rafraîchir pour
     * voir les nouveaux messages » signalé le 11/09.
     *
     * ⚠️ PAS de garde « ne pas recharger si on vient de le faire » : un délai arbitraire
     * ferait SAUTER un rattrapage légitime, laissant un trou dans la liste — cette fois sans
     * bandeau pour le dire. Il causerait le défaut qu'il prétend éviter, pour économiser une
     * requête. Si des rafales apparaissaient vraiment, la réponse serait un delta côté
     * serveur, pas une temporisation.
     *
     * → Le bandeau passe au VERT (« connexion rétablie ») puis s'efface de lui-même. S'il
     *   échoue (serveur revenu mais en erreur), le rouge reste et la main revient à
     *   l'utilisateur.
     */
    const onReconnect = () => {
      fetchConversations();
    };
    socket.on('connect', onReconnect);

    /**
     * ⚠️ PLUS D'ÉCOUTE DIRECTE de `disconnect` / `connect_error` ici.
     *
     * Cet écran en tirait lui-même ses conclusions, et se trompait : un `connect_error` sur
     * jeton expiré — le cas ORDINAIRE au retour d'arrière-plan, le jeton d'accès ne vivant que
     * quinze minutes — était compté comme une coupure, alors que `lib/socket` le renouvelle et
     * se reconnecte dans la foulée. D'où le bandeau rouge que le client voyait à chaque retour
     * sur l'application, disparaissant seul une dizaine de secondes plus tard (15/09).
     *
     * La distinction demande de savoir si un renouvellement a été tenté et s'il a abouti :
     * seul `lib/socket` le sait. Il publie désormais son verdict dans `lib/connection`, que
     * l'effet ci-dessous se contente de lire. Les échecs de requête HTTP, eux, restent traités
     * ici — c'est cet écran qui les provoque, et lui seul sait ce qu'il demandait.
     */

    return () => {
      socket.off('conversation_updated', onConversationUpdated);
      socket.off('call_message_updated', onCallMessageUpdated);
      socket.off('added_to_group');
      socket.off('connect', onReconnect);
    };
    // ⚠️ `fetchConversations` et `showOffline` sont STABLES (mémoïsées sans dépendance
    // changeante) : les déclarer ici ne rebranche donc pas les écouteurs à chaque rendu.
  }, [fetchConversations, showOffline]);

  const getConvName = (conv: Conversation) => {
    if (conv.type === 'group') return conv.name ?? t('chat.group');
    const other = conv.members.find((m) => m.userId !== currentUserId);
    return other?.user.name ?? t('chat.unknown');
  };

  const getOtherMember = (conv: Conversation) =>
    conv.members.find((m) => m.userId !== currentUserId);

  // L'aperçu du dernier message vit désormais dans `ConversationRow`, avec le reste du
  // rendu d'une ligne — les archives affichent exactement la même chose.

  // Aujourd'hui → heure, hier → « Hier », au-delà → date courte.
  const formatDate = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    if (sameDay) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return t('time.yesterday');
    return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
  };

  // Les archives sortent de la liste et de tous ses filtres : elles ont leur propre écran.
  const active = conversations.filter((c) => !c.archivedAt);
  const archived = conversations.filter((c) => c.archivedAt);
  const archivedUnread = archived.reduce((n, c) => n + c.unreadCount, 0);

  const unreadTotal = active.filter((c) => c.unreadCount > 0 || c.manualUnread).length;

  /**
   * Étiquettes de filtre par conversation.
   *
   * ⚠️ Un index construit UNE fois, pas une recherche par ligne : sans lui chaque ligne
   * parcourrait tous les filtres à chaque rendu, dans une liste recyclée au défilement.
   */
  const tagsByConversation = useMemo(() => {
    const map = new Map<string, { name: string; color: string }[]>();
    for (const f of customFilters) {
      const tag = { name: f.name, color: f.color };
      for (const id of f.conversationIds) {
        const list = map.get(id);
        if (list) list.push(tag);
        else map.set(id, [tag]);
      }
    }
    return map;
  }, [customFilters]);

  const visible = active.filter((conv) => {
    /**
     * ⚠️ Filtre personnalisé = INTERSECTION avec la liste chargée. Un identifiant qui ne
     * correspond à rien (conversation quittée, supprimée) ne désigne personne et s'ignore de
     * lui-même — inutile de nettoyer la liste stockée en base.
     */
    if (!isBuiltin(filter)) {
      const f = customFilters.find((x) => x.id === filter.customId);
      return !!f && f.conversationIds.includes(conv.id);
    }
    if (filter === 'unread') return conv.unreadCount > 0 || conv.manualUnread;
    if (filter === 'favorites') return !!conv.favoritedAt;
    if (filter === 'groups') return conv.type === 'group';
    return true;
  });

  const rows: (Conversation | SponsoredRow)[] =
    filter === 'all' && sponsoredPin && visible.length > 0
      ? [...visible.slice(0, SPONSORED_SLOT), SPONSORED_ROW, ...visible.slice(SPONSORED_SLOT)]
      : visible;

  // --- Recherche ---
  const trimmed = query.trim();
  const searchActive = trimmed.length > 0;

  // Conversations : filtrées en local sur la liste déjà chargée (nom du contact/groupe).
  const convMatches = searchActive
    ? conversations.filter((c) => getConvName(c).toLowerCase().includes(trimmed.toLowerCase()))
    : [];

  // Messages + amis : côté serveur, débouncés (≥2 caractères).
  useEffect(() => {
    if (trimmed.length < 2) {
      setMsgResults([]);
      setFriendResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const id = ++searchReq.current;
    const handle = setTimeout(async () => {
      try {
        const [msgs, friends] = await Promise.all([
          apiRequest<SearchMsg[]>(`/conversations/search-messages?q=${encodeURIComponent(trimmed)}`),
          apiRequest<FriendLite[]>(`/friends?q=${encodeURIComponent(trimmed)}`),
        ]);
        if (id !== searchReq.current) return; // réponse périmée (anti-race)
        setMsgResults(msgs);
        setFriendResults(friends);
      } catch {
        if (id === searchReq.current) {
          setMsgResults([]);
          setFriendResults([]);
        }
      } finally {
        if (id === searchReq.current) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(handle);
  }, [trimmed]);

  // Nom d'affichage d'une conversation issue d'un résultat de recherche.
  const searchConvName = (conv: SearchMsg['conversation']) => {
    if (conv.type === 'group') return conv.name ?? t('chat.group');
    const other = conv.members.find((m) => m.userId !== currentUserId);
    return other?.user.name ?? t('chat.unknown');
  };
  const searchConvAvatar = (conv: SearchMsg['conversation']) =>
    conv.members.find((m) => m.userId !== currentUserId)?.user ?? null;

  // Amis déjà présents dans une conversation directe → on ne les propose pas en « démarrer ».
  const directPeerIds = new Set(
    conversations
      .filter((c) => c.type === 'direct')
      .map((c) => c.members.find((m) => m.userId !== currentUserId)?.userId)
      .filter(Boolean) as string[],
  );
  const friendMatches = friendResults.filter((f) => !directPeerIds.has(f.id));

  const openFriendChat = async (friend: FriendLite) => {
    try {
      const conv = await apiRequest<{ id: string }>('/conversations/direct', {
        method: 'POST',
        body: { targetUserId: friend.id },
      });
      setQuery('');
      router.push({
        pathname: '/chat/[id]' as any,
        params: { id: conv.id, name: friend.name, photo: friend.photoUrl ?? '' },
      });
    } catch {
      // silencieux
    }
  };

  // Mise à jour optimiste puis appel serveur : le toggle doit répondre à l'instant.
  const toggleFlag = async (conv: Conversation, flag: 'pinnedAt' | 'favoritedAt') => {
    const active = !!conv[flag];
    const path = flag === 'pinnedAt' ? 'pin' : 'favorite';
    const body = flag === 'pinnedAt' ? { pinned: !active } : { favorite: !active };
    setConversations((prev) =>
      sortConversations(
        prev.map((c) =>
          c.id === conv.id ? { ...c, [flag]: active ? null : new Date().toISOString() } : c,
        ),
      ),
    );
    try {
      await apiRequest(`/conversations/${conv.id}/${path}`, { method: 'PATCH', body });
    } catch {
      fetchConversations(); // le serveur fait foi
    }
  };

  const markRead = async (conv: Conversation) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0, manualUnread: false } : c)),
    );
    clearUnread(conv.id);
    try {
      await apiRequest(`/conversations/${conv.id}/read`, { method: 'POST' });
    } catch {
      fetchConversations();
    }
  };

  /** Bascule lu / non lu. Le « non lu » posé à la main n'attend aucun message réel. */
  const toggleUnread = async (conv: Conversation) => {
    if (conv.unreadCount > 0 || conv.manualUnread) return markRead(conv);
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, manualUnread: true } : c)),
    );
    bumpUnread(conv.id);
    try {
      await apiRequest(`/conversations/${conv.id}/unread`, { method: 'POST' });
    } catch {
      fetchConversations();
    }
  };

  const toggleArchive = async (conv: Conversation) => {
    const archived = !!conv.archivedAt;
    setConversations((prev) =>
      sortConversations(
        prev.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                archivedAt: archived ? null : new Date().toISOString(),
                // Archiver déclasse : le serveur retire l'épinglage, l'affichage suit.
                pinnedAt: archived ? c.pinnedAt : null,
              }
            : c,
        ),
      ),
    );
    // Une conversation archivée sort des pastilles ; désarchivée, elle y revient.
    if (archived) setConversationUnread(conv.id, conv.unreadCount || (conv.manualUnread ? 1 : 0));
    else clearUnread(conv.id);
    try {
      await apiRequest(`/conversations/${conv.id}/archive`, {
        method: 'PATCH',
        body: { archived: !archived },
      });
    } catch {
      fetchConversations();
    }
  };

  // --- Actions demandées par le client (feuille « … » d'une conversation) ---

  /** Sourdine : mêmes durées que dans le chat, la sentinelle « toujours » comprise. */
  const muteMenu = (conv: Conversation) => {
    const apply = (mutedUntil: string | null) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, mutedUntil } : c)),
      );
      apiRequest(`/conversations/${conv.id}/mute`, { method: 'PATCH', body: { mutedUntil } })
        .catch(() => fetchConversations());
    };
    if (isMuted(conv)) {
      apply(null);
      return;
    }
    showChoices(t('details.mute'), undefined, [
      { text: t('mute.8h'), onPress: () => apply(hoursFromNow(8)) },
      { text: t('mute.week'), onPress: () => apply(hoursFromNow(24 * 7)) },
      { text: t('mute.always'), onPress: () => apply(MUTE_FOREVER) },
      { text: t('cancel'), style: 'cancel' },
    ]);
  };

  /**
   * Infos du contact ou du groupe.
   *
   * ⚠️ Deux écrans distincts : `chat/details` ne traite que les conversations directes
   * (profil, blocage, personnalisation), les groupes ont le leur avec les rôles et les
   * membres. Y envoyer un groupe afficherait un écran vide.
   */
  const openInfo = (conv: Conversation) => {
    if (conv.type === 'group') {
      router.push({ pathname: '/group/[id]' as any, params: { id: conv.id } });
      return;
    }
    const other = getOtherMember(conv);
    router.push({
      pathname: '/chat/details' as any,
      // ⚠️ Exactement les paramètres attendus par l'écran (`conversationId`, `userId`,
      // `name`) : il recharge le profil lui-même, une photo passée ici serait ignorée.
      params: { conversationId: conv.id, userId: other?.userId ?? '', name: getConvName(conv) },
    });
  };

  /**
   * Effacer la discussion : vide l'historique POUR MOI, la conversation reste dans la liste.
   *
   * Enregistré sur le COMPTE (`ConversationMember.clearedAt`) : survit à une réinstallation et
   * vaut sur tous les appareils.
   */
  const clearChat = (conv: Conversation) => {
    Alert.alert(t('details.clear_chat'), t('details.clear_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('details.clear_chat'),
        style: 'destructive',
        onPress: () => {
          // ⚠️ Côté SERVEUR depuis le 13/09 : l'effacement suit le compte, pas l'appareil.
          // On recharge ensuite, le serveur faisant foi sur ce qui reste visible.
          clearConversation(conv.id)
            .then(() => fetchConversations())
            .catch(() => {});
        },
      },
    ]);
  };

  const blockContact = (conv: Conversation) => {
    const other = getOtherMember(conv);
    if (!other) return;
    Alert.alert(t('moderation.block_confirm'), '', [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('moderation.block'),
        style: 'destructive',
        onPress: () =>
          apiRequest('/blocks', { method: 'POST', body: { userId: other.userId } })
            .then(() => fetchConversations())
            .catch((e: any) => Alert.alert(t('error'), e.message)),
      },
    ]);
  };

  /**
   * Supprimer la discussion : elle quitte MA liste et son historique m'est masqué.
   *
   * ⚠️ Côté SERVEUR (`DELETE /conversations/:id`), contrairement à « Effacer » : une
   * conversation qui réapparaît après une réinstallation serait lue comme un bug, là où des
   * messages qui reviennent passent pour une resynchronisation.
   * ⚠️ Rien n'est supprimé chez l'autre participant, et la conversation REMONTE s'il écrit
   * ensuite — c'est le comportement WhatsApp.
   */
  const deleteConversation = (conv: Conversation) => {
    Alert.alert(t('conv_actions.delete'), t('conv_actions.delete_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('conv_actions.delete'),
        style: 'destructive',
        onPress: () => {
          // Optimiste : elle disparaît tout de suite, le serveur confirme derrière.
          setConversations((prev) => prev.filter((c) => c.id !== conv.id));
          clearUnread(conv.id);
          apiRequest(`/conversations/${conv.id}`, { method: 'DELETE' })
            .catch(() => fetchConversations());
        },
      },
    ]);
  };

  const openChat = (conv: Conversation) => {
    // Remise à zéro immédiate : le chat marque la conversation lue à l'ouverture.
    if (conv.unreadCount > 0) {
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c)),
      );
      clearUnread(conv.id);
    }
    router.push({
      pathname: '/chat/[id]' as any,
      params: {
        id: conv.id,
        name: getConvName(conv),
        // Déjà connus ici : les passer évite à l'en-tête du chat d'afficher l'initiale
        // avant de basculer sur la photo une fois le profil chargé.
        photo: (conv.type === 'group' ? conv.photoUrl : getOtherMember(conv)?.user.photoUrl) ?? '',
        type: conv.type,
      },
    });
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator size="large" color={NEXA} />
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-zinc-950">
      <View className="flex-row items-center justify-between px-4 py-4">
        <Text className="text-4xl font-bold text-nexa">{t('messages')}</Text>

        {/* Raccourcis d'en-tête : capture, puis « + ». */}
        <View className="flex-row items-center gap-2">
          <TouchableOpacity
            accessibilityLabel={t('media.camera')}
            className="w-10 h-10 rounded-full bg-blue-50 dark:bg-blue-950 items-center justify-center"
            activeOpacity={0.8}
            onPress={() => router.push('/capture' as any)}
          >
            <Icon name="camera-outline" size={22} color={colors.nexa} />
          </TouchableOpacity>

          {/* ⚠️ Ouvre la MÊME feuille que le FAB, et ne double pas ses actions : deux
              chemins vers un même choix, pas deux choix différents selon l'endroit
              où l'on a appuyé. */}
          <TouchableOpacity
            accessibilityLabel={t('fab.new_chat')}
            className="w-10 h-10 rounded-full bg-blue-50 dark:bg-blue-950 items-center justify-center"
            activeOpacity={0.8}
            onPress={() => setFabOpen(true)}
          >
            <Icon name="add" size={24} color={colors.nexa} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Barre de recherche — toujours visible. */}
      <View className="px-4 pb-3">
        <View style={ROUND.inner} className="flex-row items-center bg-gray-100 dark:bg-zinc-800 px-3">
          <Icon name="search" size={18} color="#6B7280" />
          <TextInput
            className="flex-1 py-2.5 px-2 text-lg text-gray-900 dark:text-zinc-100"
            placeholder={t('search.placeholder')}
            placeholderTextColor="#6B7280"
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <Icon name="close-circle" size={18} color="#9CA3AF" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {searchActive ? (
        <SearchResults
          searching={searching}
          convMatches={convMatches}
          msgResults={msgResults}
          friendMatches={friendMatches}
          getConvName={getConvName}
          getOtherMember={getOtherMember}
          searchConvName={searchConvName}
          searchConvAvatar={searchConvAvatar}
          formatDate={formatDate}
          onOpenConv={openChat}
          onOpenMessage={(m) => {
            /**
             * Ouvre la conversation SUR le message trouvé (item B2).
             *
             * ⚠️ Le relais passe par la mémoire (`chatNav`) et non par un paramètre de route :
             * un paramètre identique ne redéclencherait rien au deuxième passage sur le même
             * message, et c'est justement ce qu'on fait en parcourant des résultats.
             *
             * Le fil sait désormais atteindre une cible absente de sa mémoire — il charge une
             * fenêtre centrée dessus. C'est ce qui manquait pour livrer cet item.
             */
            requestScrollToMessage(m.conversationId, m.id);
            router.push({
              pathname: '/chat/[id]' as any,
              params: { id: m.conversationId, name: searchConvName(m.conversation) },
            });
          }}
          onOpenFriend={openFriendChat}
          t={t}
        />
      ) : (
      <>
      {/* Filtres façon WhatsApp : les quatre intégrés, puis ceux de l'utilisateur, puis « + ».
          ⚠️ Défilable horizontalement : le nombre de puces n'est plus borné, et sans cela les
          filtres personnalisés seraient poussés hors de l'écran, sans moyen de les atteindre. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        /**
         * ⚠️ `flexGrow: 0` INDISPENSABLE. Un `ScrollView` grandit par défaut pour occuper
         * l'espace disponible de son parent ; en horizontal dans une colonne, il s'étire donc
         * en HAUTEUR. La liste en dessous n'ayant pas de `flex`, il récupérait tout le reste :
         * une bande vide sous les puces, d'autant plus grande que la liste était courte — le
         * gap grandissait donc en passant sur un filtre qui montre moins de conversations.
         * ⚠️ `flexShrink: 0` aussi (21/12) : un `ScrollView` RÉTRÉCIT aussi par défaut. Quand la
         * liste dessous déborde de l'écran (la ligne du pin sponsorisé suffisait à la faire
         * déborder), la colonne reprenait sa place sur les deux, et les puces s'écrasaient.
         */
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, alignItems: 'center' }}
      >
        {FILTERS.map((f) => {
          const active = filter === f;
          const badge = f === 'unread' && unreadTotal > 0 ? unreadTotal : null;
          return (
            <TouchableOpacity
              key={f}
              className={`flex-row items-center rounded-full px-4 py-2 mr-2 ${
                active ? 'bg-nexa' : 'bg-gray-100 dark:bg-zinc-800'
              }`}
              onPress={() => setFilter(f)}
            >
              <Text
                className={`text-base font-semibold ${active ? 'text-white' : 'text-gray-600 dark:text-zinc-300'}`}
              >
                {t(`filters.${f}`)}
              </Text>
              {badge !== null && (
                <Text
                  className={`text-base font-bold ml-1 ${active ? 'text-white' : 'text-nexa'}`}
                >
                  {badge}
                </Text>
              )}
            </TouchableOpacity>
          );
        })}

        {customFilters.map((f) => {
          const active = !isBuiltin(filter) && filter.customId === f.id;
          return (
            <TouchableOpacity
              key={f.id}
              className={`rounded-full px-4 py-2 mr-2 ${active ? 'bg-nexa' : 'bg-gray-100 dark:bg-zinc-800'}`}
              onPress={() => setFilter({ customId: f.id })}
              // ⚠️ Modifier/supprimer se fait à l'APPUI LONG, pas par une croix sur la puce :
              // une cible de suppression collée à une cible de sélection se touche par
              // erreur, et il n'y a pas d'annulation.
              onLongPress={() => {
                setEditingFilter(f);
                setFilterEditorOpen(true);
              }}
            >
              <View className="flex-row items-center">
                {/* Pastille reprise sur la ligne de conversation : c'est elle qui fait le
                    lien entre la puce et les conversations qu'elle designe.
                    ⚠️ Affichee AUSSI quand la puce est active : la masquer faisait perdre le
                    repere couleur au moment precis ou l'on consulte ce filtre. Un lisere
                    blanc la detache du fond bleu, ou elle se confondrait sinon. */}
                <View
                  className="w-2.5 h-2.5 rounded-full mr-2"
                  style={{
                    backgroundColor: f.color,
                    borderWidth: active ? 1.5 : 0,
                    borderColor: '#fff',
                  }}
                />
                <Text
                  className={`text-base font-semibold ${active ? 'text-white' : 'text-gray-600 dark:text-zinc-300'}`}
                  numberOfLines={1}
                >
                  {f.name}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}

        <TouchableOpacity
          accessibilityLabel={t('filters.add')}
          className="w-9 h-9 rounded-full bg-gray-100 dark:bg-zinc-800 items-center justify-center"
          onPress={() => {
            // ⚠️ Pas de gestionnaire quand il n'y a rien a gerer : une liste vide surmontee
            // d'un seul bouton serait une etape pour rien.
            if (customFilters.length === 0) {
              setEditingFilter(null);
              setFilterEditorOpen(true);
              return;
            }
            setFilterManagerOpen(true);
          }}
        >
          <Icon name="add" size={20} color={colors.nexa} />
        </TouchableOpacity>
      </ScrollView>

      <FlatList<Conversation | SponsoredRow>
        data={rows}
        keyExtractor={(item) => item.id}
        viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
        onViewableItemsChanged={onListViewable}
        // ⚠️ Sans ce retrait, la dernière conversation se glisse sous la pilule flottante.
        contentContainerStyle={{ paddingBottom: TAB_BAR_CLEARANCE }}
        ListHeaderComponent={
          <>
            {/* Les stories ont migré vers l'onglet Actus (updates.tsx). */}
            {/* ⚠️ Un bandeau et non un écran d'erreur : la liste affichée reste juste et
                utilisable, seule sa FRAÎCHEUR est en cause. La remplacer par une erreur
                ferait perdre l'accès aux conversations pour un défaut de mise à jour. */}
            {banner && (
              <TouchableOpacity
                className={
                  banner === 'offline'
                    ? 'flex-row items-center gap-2 px-4 py-2.5 bg-red-50 dark:bg-red-950/40'
                    : 'flex-row items-center gap-2 px-4 py-2.5 bg-green-50 dark:bg-green-950/40'
                }
                /**
                 * ⚠️ Le bandeau rouge N'EST PAS masqué avant la tentative : il ne part qu'au
                 * succès. L'effacer d'abord le faisait clignoter hors ligne — disparu puis
                 * revenu aussitôt, l'échec étant immédiat — ce qui se lit comme un bug plutôt
                 * que comme un essai.
                 *
                 * ⚠️ Le vert n'est PAS actionnable : il annonce un retour à la normale, il n'y
                 * a rien à réessayer. Il s'efface seul au bout de `BACK_ONLINE_MS`.
                 */
                disabled={banner === 'back'}
                onPress={() => {
                  fetchConversations();
                  retrySocket();
                }}
              >
                <Icon
                  name={banner === 'offline' ? 'cloud-offline-outline' : 'cloud-done-outline'}
                  size={16}
                  color={banner === 'offline' ? '#B91C1C' : '#15803D'}
                />
                <Text
                  className={
                    banner === 'offline'
                      ? 'flex-1 text-[13px] text-red-800 dark:text-red-200'
                      : 'flex-1 text-[13px] text-green-800 dark:text-green-200'
                  }
                >
                  {banner === 'offline'
                    ? t('conversations_stale.message')
                    : t('conversations_stale.reconnected')}
                </Text>
                {banner === 'offline' && (
                  <Text className="text-[13px] font-semibold text-red-900 dark:text-red-100">
                    {t('conversations_stale.retry')}
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {filter === 'all' && requestCount > 0 && (
              <TouchableOpacity
                className="flex-row items-center px-4 py-3.5 border-b border-gray-100 dark:border-zinc-800"
                onPress={() => router.push('/requests' as any)}
              >
                <View className="w-14 h-14 rounded-full bg-blue-50 dark:bg-blue-950 items-center justify-center mr-3.5">
                  <Icon name="mail-unread-outline" size={26} color={NEXA} />
                </View>
                <Text className="flex-1 font-semibold text-gray-900 dark:text-zinc-100">
                  {t('message_requests.title')}
                </Text>
                <View className="bg-red-500 rounded-full min-w-[24px] h-[24px] items-center justify-center px-1.5">
                  <Text className="text-white text-sm font-bold">{requestCount}</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Entrée « Archivées » — seulement s'il y a quelque chose dedans, et seulement
                sur « Toutes » : les filtres portent sur la liste visible, pas sur ce qui en
                est rangé. Le compteur de non-lus reste ici, puisqu'il ne compte plus dans la
                pastille de l'onglet. */}
            {filter === 'all' && archived.length > 0 && (
              <TouchableOpacity
                className="flex-row items-center px-4 py-3.5 border-b border-gray-100 dark:border-zinc-800"
                onPress={() => router.push('/archived' as any)}
              >
                <View className="w-14 h-14 rounded-full bg-gray-100 dark:bg-zinc-800 items-center justify-center mr-3.5">
                  <Icon name="archive" size={24} color="#6B7280" />
                </View>
                <Text className="flex-1 font-semibold text-gray-900 dark:text-zinc-100">
                  {t('archived.title')}
                </Text>
                {archivedUnread > 0 ? (
                  <Text className="text-nexa font-semibold mr-1">{archivedUnread}</Text>
                ) : (
                  <Text className="text-gray-400 dark:text-zinc-500 mr-1">{archived.length}</Text>
                )}
                <Icon name="chevron-forward" size={18} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </>
        }
        alwaysBounceVertical
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              fetchConversations();
            }}
          />
        }
        ListEmptyComponent={
          <View className="items-center justify-center mt-20 px-8">
            <Text className="text-gray-400 dark:text-zinc-500 text-center">
              {filter === 'all' ? t('chat.no_conversations') : t(`filters.empty_${filter}`)}
            </Text>
          </View>
        }
        renderItem={({ item }) =>
          'sponsored' in item ? (
            // L'onglet caché garde sa liste : sans `isFocused`, un pin jamais vu serait compté.
            sponsoredPin && <SponsoredPinRow pin={sponsoredPin} onScreen={pinsOnScreen && isFocused} />
          ) : (
          <ConversationSwipe
            // Glissé vers la droite : ce qui touche à l'état de lecture et au rangement en tête.
            left={[
              {
                key: 'unread',
                icon: item.unreadCount > 0 || item.manualUnread ? 'mail-open' : 'mail-unread',
                label: t(
                  item.unreadCount > 0 || item.manualUnread
                    ? 'conv_actions.mark_read'
                    : 'conv_actions.mark_unread',
                ),
                color: '#2563EB',
                onPress: () => toggleUnread(item),
              },
              {
                key: 'pin',
                icon: 'pin',
                label: t(item.pinnedAt ? 'conv_actions.unpin' : 'conv_actions.pin'),
                color: '#64748B',
                onPress: () => toggleFlag(item, 'pinnedAt'),
              },
            ]}
            // Glissé vers la gauche : ranger, ou ouvrir le reste des actions.
            right={[
              {
                key: 'archive',
                icon: 'archive',
                label: t('conv_actions.archive'),
                color: NEXA,
                onPress: () => toggleArchive(item),
              },
              {
                key: 'more',
                icon: 'ellipsis-horizontal',
                label: t('conv_actions.more'),
                color: '#475569',
                onPress: () => openActions(item),
              },
            ]}
          >
            <ConversationRow
              conv={item}
              currentUserId={currentUserId}
              filterTags={tagsByConversation.get(item.id) ?? EMPTY_TAGS}
              onPress={() => openChat(item)}
              onLongPress={() => openActions(item)}
            />
          </ConversationSwipe>
          )
        }
      />
      </>
      )}

      {/* FAB « + » — remplace l'ancienne icône « nouveau groupe » du header. */}
      <TouchableOpacity
        className="absolute right-5 w-14 h-14 rounded-full bg-nexa items-center justify-center"
        style={[FAB_SHADOW, { bottom: TAB_BAR_CLEARANCE }]}
        activeOpacity={0.85}
        onPress={() => setFabOpen(true)}
      >
        <Icon name="add" size={30} color="#fff" />
      </TouchableOpacity>

      <FilterManagerSheet
        visible={filterManagerOpen}
        filters={customFilters}
        onClose={() => setFilterManagerOpen(false)}
        onEdit={(f) => {
          pendingFilterRef.current = f;
          setFilterManagerOpen(false);
        }}
        onCreate={() => {
          pendingFilterRef.current = null;
          setFilterManagerOpen(false);
        }}
        // ⚠️ L'editeur n'est ouvert qu'une fois CETTE feuille demontee, sinon les deux se
        // presentent en meme temps et iOS en laisse une fantome.
        onClosed={() => {
          if (pendingFilterRef.current === 'none') return;
          setEditingFilter(pendingFilterRef.current);
          pendingFilterRef.current = 'none';
          requestAnimationFrame(() => setFilterEditorOpen(true));
        }}
      />

      <FilterEditorSheet
        visible={filterEditorOpen}
        initial={editingFilter}
        // La liste déjà chargée, ramenée au strict nécessaire pour la ligne de choix.
        conversations={active.map((c) => ({
          id: c.id,
          name: getConvName(c),
          photoUrl: (c.type === 'group' ? c.photoUrl : getOtherMember(c)?.user.photoUrl) ?? null,
          isGroup: c.type === 'group',
        }))}
        onClose={() => setFilterEditorOpen(false)}
        onSubmit={async (name, ids, color) => {
          try {
            if (editingFilter) {
              const updated = await updateCustomFilter(editingFilter.id, {
                name,
                conversationIds: ids,
                color,
              });
              setCustomFilters((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
            } else {
              const created = await createCustomFilter(name, ids, color);
              setCustomFilters((prev) => [...prev, created]);
              // On bascule sur le filtre qu'on vient de créer : c'est ce qu'on voulait voir.
              setFilter({ customId: created.id });
            }
            setFilterEditorOpen(false);
          } catch (e: any) {
            Alert.alert(t('error'), e.message);
          }
        }}
        onDelete={
          editingFilter
            ? () => {
                const target = editingFilter;
                Alert.alert(t('filters.delete'), t('filters.delete_confirm'), [
                  { text: t('cancel'), style: 'cancel' },
                  {
                    text: t('filters.delete'),
                    style: 'destructive',
                    onPress: () => {
                      setFilterEditorOpen(false);
                      setCustomFilters((prev) => prev.filter((f) => f.id !== target.id));
                      // Le filtre supprimé était peut-être actif : on retombe sur « Toutes »,
                      // sinon la liste resterait vide sans puce sélectionnée.
                      setFilter((cur) =>
                        !isBuiltin(cur) && cur.customId === target.id ? 'all' : cur,
                      );
                      deleteCustomFilter(target.id).catch(() =>
                        fetchCustomFilters()
                          .then(setCustomFilters)
                          .catch(() => {}),
                      );
                    },
                  },
                ]);
              }
            : undefined
        }
        // ⚠️ La cible n'est lâchée qu'au DÉMONTAGE : la feuille en tire son contenu, et la
        // vider pour fermer escamoterait l'animation (même leçon que la feuille d'actions).
        onClosed={() => setEditingFilter(null)}
      />

      {/* ⚠️ Même différé que la feuille « … » : ces actions NAVIGUENT, et pousser un écran
          pendant que la feuille se referme superpose deux transitions. */}
      <BottomSheet
        visible={fabOpen}
        onClose={() => setFabOpen(false)}
        onClosed={() => {
          const run = pendingActionRef.current;
          pendingActionRef.current = null;
          if (run) requestAnimationFrame(run);
        }}
      >
        <View className="pb-6 pt-2">
          {FAB_ACTIONS.map(({ key, icon, run }) => (
            <TouchableOpacity
              key={key}
              className="flex-row items-center px-5 py-4"
              onPress={() => {
                pendingActionRef.current = () => run(router);
                setFabOpen(false);
              }}
            >
              <View className="w-11 h-11 rounded-full bg-blue-50 dark:bg-blue-950 items-center justify-center mr-4">
                <Icon name={icon} size={22} color={NEXA} />
              </View>
              <Text className="text-lg font-semibold text-gray-900 dark:text-zinc-100">{t(`fab.${key}`)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </BottomSheet>

      {/* Actions sur une conversation (appui long). */}
      <BottomSheet
        visible={actionsOpen}
        onClose={() => setActionsOpen(false)}
        onClosed={() => {
          // La cible n'est lâchée qu'ici : elle a servi à rendre le contenu pendant toute
          // l'animation de fermeture.
          setActionTarget(null);
          const run = pendingActionRef.current;
          pendingActionRef.current = null;
          if (!run) return;
          // Une frame de marge : le Modal vient d'être démonté côté React, iOS termine son
          // retrait au run loop suivant.
          requestAnimationFrame(run);
        }}
      >
        <View className="pb-6 pt-2">
          {actionTarget && (
            <>
              <Text className="px-5 pb-2 text-base text-gray-400 dark:text-zinc-500" numberOfLines={1}>
                {getConvName(actionTarget)}
              </Text>
              <ConvAction
                icon="pin"
                label={t(actionTarget.pinnedAt ? 'conv_actions.unpin' : 'conv_actions.pin')}
                onPress={() => {
                  toggleFlag(actionTarget, 'pinnedAt');
                  setActionsOpen(false);
                }}
              />
              <ConvAction
                icon="star"
                label={t(
                  actionTarget.favoritedAt
                    ? 'conv_actions.unfavorite'
                    : 'conv_actions.favorite',
                )}
                onPress={() => {
                  toggleFlag(actionTarget, 'favoritedAt');
                  setActionsOpen(false);
                }}
              />
              <ConvAction
                icon="archive"
                label={t(
                  actionTarget.archivedAt ? 'conv_actions.unarchive' : 'conv_actions.archive',
                )}
                onPress={() => {
                  toggleArchive(actionTarget);
                  setActionsOpen(false);
                }}
              />
              {actionTarget.unreadCount > 0 && (
                <ConvAction
                  icon="checkmark-done"
                  label={t('conv_actions.mark_read')}
                  onPress={() => {
                    markRead(actionTarget);
                    setActionsOpen(false);
                  }}
                />
              )}

              {/* Actions demandées par le client. Séparées d'un filet : les précédentes
                  rangent la conversation, celles-ci la modifient ou la quittent. */}
              <View className="h-px bg-gray-100 dark:bg-zinc-800 mx-5 my-2" />

              <ConvAction
                icon={isMuted(actionTarget) ? 'notifications' : 'notifications-off'}
                label={t(isMuted(actionTarget) ? 'conv_actions.unmute' : 'conv_actions.mute')}
                onPress={() => {
                  const target = actionTarget;
                  pendingActionRef.current = () => muteMenu(target);
                  setActionsOpen(false);
                }}
              />
              <ConvAction
                icon="information-circle"
                label={t(
                  actionTarget.type === 'group'
                    ? 'conv_actions.info_group'
                    : 'conv_actions.info_contact',
                )}
                onPress={() => {
                  const target = actionTarget;
                  pendingActionRef.current = () => openInfo(target);
                  setActionsOpen(false);
                }}
              />
              <ConvAction
                icon="brush"
                label={t('conv_actions.clear')}
                onPress={() => {
                  const target = actionTarget;
                  pendingActionRef.current = () => clearChat(target);
                  setActionsOpen(false);
                }}
              />
              {/* ⚠️ Bloquer n'a de sens qu'en conversation DIRECTE : on ne bloque pas un
                  groupe, et il n'y aurait pas d'utilisateur à désigner au serveur. */}
              {actionTarget.type === 'direct' && (
                <ConvAction
                  icon="ban"
                  danger
                  label={t('moderation.block')}
                  onPress={() => {
                    const target = actionTarget;
                    pendingActionRef.current = () => blockContact(target);
                    setActionsOpen(false);
                  }}
                />
              )}
              <ConvAction
                icon="trash"
                danger
                label={t('conv_actions.delete')}
                onPress={() => {
                  const target = actionTarget;
                  pendingActionRef.current = () => deleteConversation(target);
                  setActionsOpen(false);
                }}
              />
            </>
          )}
        </View>
      </BottomSheet>
    </SafeAreaView>
  );
}

function ConvAction({
  icon,
  label,
  onPress,
  danger,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** Action destructrice (bloquer, supprimer) : rouge, comme partout ailleurs dans l'app. */
  danger?: boolean;
}) {
  return (
    <TouchableOpacity className="flex-row items-center px-5 py-4" onPress={onPress}>
      <View
        className={`w-11 h-11 rounded-full items-center justify-center mr-4 ${
          danger ? 'bg-red-50 dark:bg-red-950' : 'bg-blue-50 dark:bg-blue-950'
        }`}
      >
        <Icon name={icon} size={22} color={danger ? '#DC2626' : NEXA} />
      </View>
      <Text
        className={`text-lg font-semibold ${
          danger ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-zinc-100'
        }`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text className="text-sm font-semibold text-gray-400 dark:text-zinc-500 uppercase px-4 pt-4 pb-1">{children}</Text>
  );
}

function SearchResults({
  searching,
  convMatches,
  msgResults,
  friendMatches,
  getConvName,
  getOtherMember,
  searchConvName,
  searchConvAvatar,
  formatDate,
  onOpenConv,
  onOpenMessage,
  onOpenFriend,
  t,
}: {
  searching: boolean;
  convMatches: Conversation[];
  msgResults: SearchMsg[];
  friendMatches: FriendLite[];
  getConvName: (c: Conversation) => string;
  getOtherMember: (c: Conversation) => Conversation['members'][number] | undefined;
  searchConvName: (c: SearchMsg['conversation']) => string;
  searchConvAvatar: (c: SearchMsg['conversation']) => { name: string; photoUrl: string | null } | null;
  formatDate: (iso: string) => string;
  onOpenConv: (c: Conversation) => void;
  onOpenMessage: (m: SearchMsg) => void;
  onOpenFriend: (f: FriendLite) => void;
  t: (k: string) => string;
}) {
  const nothing = convMatches.length === 0 && msgResults.length === 0 && friendMatches.length === 0;

  return (
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {/* Conversations (local) */}
      {convMatches.length > 0 && (
        <>
          <SectionTitle>{t('search.conversations')}</SectionTitle>
          {convMatches.map((c) => {
            const other = getOtherMember(c);
            return (
              <TouchableOpacity
                key={c.id}
                className="flex-row items-center px-4 py-3 border-b border-gray-50 dark:border-zinc-800"
                onPress={() => onOpenConv(c)}
              >
                {c.type === 'group' ? (
                  <UserAvatar photoUrl={c.photoUrl} size={48} group />
                ) : (
                  <UserAvatar photoUrl={other?.user.photoUrl} name={other?.user.name} size={48} />
                )}
                <Text className="flex-1 ml-3 font-semibold text-gray-900 dark:text-zinc-100" numberOfLines={1}>
                  {getConvName(c)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </>
      )}

      {/* Messages (backend) */}
      {msgResults.length > 0 && (
        <>
          <SectionTitle>{t('search.messages')}</SectionTitle>
          {msgResults.map((m) => {
            const avatar = m.conversation.type === 'group' ? null : searchConvAvatar(m.conversation);
            return (
              <TouchableOpacity
                key={m.id}
                className="flex-row items-center px-4 py-3 border-b border-gray-50 dark:border-zinc-800"
                onPress={() => onOpenMessage(m)}
              >
                {m.conversation.type === 'group' ? (
                  <UserAvatar photoUrl={m.conversation.photoUrl} size={48} group />
                ) : (
                  <UserAvatar photoUrl={avatar?.photoUrl} name={avatar?.name} size={48} />
                )}
                <View className="flex-1 ml-3">
                  <Text className="font-semibold text-gray-900 dark:text-zinc-100" numberOfLines={1}>
                    {searchConvName(m.conversation)}
                  </Text>
                  <Text className="text-base text-gray-500 dark:text-zinc-400" numberOfLines={1}>
                    {m.content}
                  </Text>
                </View>
                <Text className="text-sm text-gray-400 dark:text-zinc-500 ml-2">{formatDate(m.createdAt)}</Text>
              </TouchableOpacity>
            );
          })}
        </>
      )}

      {/* Amis — démarrer une discussion */}
      {friendMatches.length > 0 && (
        <>
          <SectionTitle>{t('search.friends')}</SectionTitle>
          {friendMatches.map((f) => (
            <TouchableOpacity
              key={f.id}
              className="flex-row items-center px-4 py-3 border-b border-gray-50 dark:border-zinc-800"
              onPress={() => onOpenFriend(f)}
            >
              <UserAvatar photoUrl={f.photoUrl} name={f.name} size={48} />
              <Text className="flex-1 ml-3 font-semibold text-gray-900 dark:text-zinc-100" numberOfLines={1}>
                {f.name}
              </Text>
              <Icon name="chatbubble-ellipses-outline" size={20} color={NEXA} />
            </TouchableOpacity>
          ))}
        </>
      )}

      {searching && nothing ? (
        <View className="items-center mt-10">
          <ActivityIndicator color={NEXA} />
        </View>
      ) : null}
      {!searching && nothing ? (
        <View className="items-center mt-16 px-10">
          <Icon name="search-outline" size={44} color="#D1D5DB" />
          <Text className="text-gray-400 dark:text-zinc-500 text-center mt-3">{t('search.no_results')}</Text>
        </View>
      ) : null}
      <View className="h-24" />
    </ScrollView>
  );
}
