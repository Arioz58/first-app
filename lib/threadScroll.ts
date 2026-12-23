import { useCallback, useEffect, useRef, useState } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import {
  Easing,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

/**
 * Ce que la machine attend de la liste — découplé de l'implémentation.
 *
 * ⚠️ La liste est désormais une FlashList NON inversée (ordre chronologique) : v2 n'a plus
 * de prop `inverted`, et n'en a plus besoin — `maintainVisibleContentPosition` y est actif
 * par défaut et `startRenderingFromBottom` rend le fil depuis le bas. Le bas du fil est
 * donc la FIN du contenu, plus l'offset zéro.
 */
export type ScrollableList = {
  scrollToOffset: (p: { offset: number; animated?: boolean }) => void;
  scrollToIndex: (p: {
    index: number;
    animated?: boolean;
    viewPosition?: number;
    viewOffset?: number;
  }) => void;
  scrollToEnd: (p?: { animated?: boolean }) => void;
  getNativeScrollRef: () => unknown;
};

/**
 * POSITION DANS LE FIL DE DISCUSSION — machine à états.
 *
 * ⚠️ Pourquoi ce module existe. Le défilement du chat était piloté par neuf refs
 * indépendantes (`followUntilRef`, `atBottomRef`, `openTargetRef`, `pendingScrollRef`,
 * `revealedRef`…) lues et écrites depuis seize endroits — chaque handler de la liste, l'envoi,
 * la réception, l'ouverture, les sauts. Chacune avait été ajoutée pour éteindre un symptôme
 * précis et se justifiait isolément ; ensemble, elles ne formaient pas une machine mais une
 * pile où PERSONNE NE POSSÉDAIT le défilement à un instant donné.
 *
 * Le défaut qui l'a rendu évident : à l'ouverture sur le repère de reprise, le fil se calait
 * dessus puis redescendait aussitôt en bas. `onScroll` continuait d'entretenir « suis-je en
 * bas ? » PENDANT le calage ; les cellules se montant par lots, l'offset repassait sous le
 * seuil, le drapeau basculait, et le mode « suivre le bas » reprenait la main au changement
 * de taille suivant — annulant un calage qui venait d'aboutir.
 *
 * Ici, un seul état est actif à la fois et lui seul peut déplacer le fil :
 *
 *   opening   le fil se cale (sur le repère, ou en bas) et reste MASQUÉ. Les mesures ne
 *             peuvent rien armer : elles ne font que relancer le calage.
 *   anchored  une position est tenue. Rien ne déplace le fil — ni un message qui arrive, ni
 *             une image qui finit de charger, ni une page d'historique.
 *   following collé au bas : le fil suit ce qui arrive.
 *   jumping   trajet vers un message précis, puis on tient la position.
 *
 * Les transitions sont explicites et peu nombreuses. Un handler ne « décide » plus : il
 * DEMANDE, et l'état en cours accepte ou refuse.
 */
export type ThreadScrollMode = 'opening' | 'anchored' | 'following' | 'jumping';

/** Distance au bas (px) en deçà de laquelle on considère l'utilisateur « en bas ». */
const AT_BOTTOM_PX = 100;
/** Reprise d'un `scrollToIndex` qui a échoué faute de cellule montée. */
const RETRY_MS = 120;
const MAX_TRIES = 8;
/** Durée du défilement animé, avant la passe de calage finale. */
const SMOOTH_MS = 420;
/** Fondu de dévoilement du fil, une fois calé. */
const REVEAL_MS = 140;
/**
 * Envoi d'un message : la bulle grandit et le fil monte. ⚠️ UNE seule courbe pour les deux
 * (`MessageEnter` la reprend) : c'est leur égalité, image par image, qui fait que le bas de la
 * bulle reste immobile au-dessus de la zone de saisie pendant qu'elle grandit.
 */
export const SEND_GROW = { duration: 260, easing: Easing.bezier(0.3, 0.1, 0.3, 1) };
/** La bulle n'a pas fait grandir le fil dans ce délai : on se cale en bas sans animation. */
const GROW_WAIT_MS = 250;
/** Le fil doit apparaître même si les mesures s'enchaînent sans fin. */
const REVEAL_CAP_MS = 1400;
/** Délai après la dernière mesure avant de considérer le calage terminé. */
const REVEAL_SETTLE_MS = 160;

type Target = {
  key: string;
  viewPosition: number;
  viewOffset: number;
  animated: boolean;
  tries: number;
};

export function useThreadScroll({
  listRef,
  /**
   * Lignes dans l'ordre d'AFFICHAGE (liste inversée). Une ref, pas une valeur : les reprises
   * différées doivent lire l'état au moment où elles s'exécutent, pas celui qu'elles ont
   * capturé — un fil remplacé entre-temps donnerait un index hors bornes.
   */
  rowsRef,
  /** Décalage du repère sous l'en-tête flottant (voir `focusRow`). */
  anchorOffset,
  /**
   * Le bas du contenu CHARGÉ est-il le bas de la conversation ?
   *
   * Faux après un saut au milieu de l'historique : s'y coller ramènerait l'utilisateur au
   * bout de chaque page fraîchement chargée, contre son défilement.
   */
  bottomIsLive,
}: {
  listRef: React.RefObject<ScrollableList | null>;
  rowsRef: React.RefObject<{ key: string }[]>;
  anchorOffset: number;
  bottomIsLive: () => boolean;
}) {
  // ⚠️ L'état vit dans une ref, pas dans un `useState` : il est lu et écrit depuis
  // `onContentSizeChange`, qui se déclenche plusieurs fois pendant que les cellules se
  // montent. Un état provoquerait un rendu de la liste en plein calage.
  const modeRef = useRef<ThreadScrollMode>('opening');
  /**
   * Copie RENDUE de « le fil est-il collé au bas ? ».
   *
   * ⚠️ Un état en plus de la ref, et non à sa place : la ref pilote le calage et doit
   * pouvoir changer plusieurs fois par image sans provoquer de rendu. Mais un bouton
   * « revenir en bas » doit, lui, apparaître et disparaître — il lui faut donc une valeur
   * rendue. On ne la met à jour que quand elle CHANGE, pas à chaque événement de défilement.
   */
  const [atBottom, setAtBottom] = useState(true);
  const targetRef = useRef<Target | null>(null);
  const draggingRef = useRef(false);
  /** Dernière distance au bas mesurée. Une OBSERVATION, jamais une décision. */
  const distanceRef = useRef(0);
  const smoothingRef = useRef(false);

  /** Hauteur du viewport au dernier layout — pour détecter le clavier. */
  const viewportHRef = useRef<number | null>(null);

  // --- Croissance à l'envoi (voir `send`) ---
  const contentHRef = useRef(0);
  const viewportH = useSharedValue(0);
  const growing = useSharedValue(false);
  const growFrom = useSharedValue(0);
  const growEnd = useSharedValue(0);
  const growP = useSharedValue(0);
  /** Copie JS de `growing` : tant qu'elle est vraie, RIEN d'autre ne déplace le fil. */
  const growingRef = useRef(false);
  const growBaseRef = useRef(0);
  /** Un envoi attend que sa bulle ait pris sa place dans le fil. */
  const growArmedRef = useRef(false);
  const growStartRef = useRef<(() => void) | null>(null);
  const growTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeRef = useAnimatedRef<ScrollView>();
  const heldRef = useRef<(() => void)[]>([]);

  /**
   * Le défilement est calculé sur le thread UI, à chaque image, depuis la même progression que
   * la bulle. ⚠️ Surtout pas `scrollToEnd({ animated: true })` : iOS y met sa propre durée et sa
   * propre courbe, et fige l'arrivée avant que la bulle soit mesurée — d'où l'ancien mouvement en
   * deux temps.
   */
  useAnimatedReaction(
    () => ({ on: growing.value, p: growP.value, end: growEnd.value - viewportH.value }),
    ({ on, p, end }) => {
      if (!on) return;
      const to = Math.max(0, end);
      scrollTo(nativeRef, 0, growFrom.value + (to - growFrom.value) * p, false);
    },
  );

  const stopGrow = useCallback(() => {
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    growTimerRef.current = null;
    growStartRef.current = null;
    growArmedRef.current = false;
    growingRef.current = false;
    growing.value = false;
    for (const run of heldRef.current.splice(0)) run();
  }, [growing]);

  /**
   * Exécute tout de suite, ou à la fin de la croissance en cours (un quart de seconde au plus).
   *
   * ⚠️ Pour ce qui redessine la bulle qu'on vient d'envoyer (accusé du serveur). Reanimated suspend
   * ses styles pendant qu'une mise à jour React s'installe, mais pas le défilement : la bulle
   * cessait de grandir ~70 ms pendant que le fil continuait de monter (mesuré le 23/12).
   */
  const whenStill = useCallback((run: () => void) => {
    if (growingRef.current) heldRef.current.push(run);
    else run();
  }, []);

  // --- Dévoilement ---
  const reveal = useSharedValue(0);
  const revealedRef = useRef(false);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const capTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealStyle = useAnimatedStyle(() => ({ opacity: reveal.value }));

  const finishOpening = useCallback(() => {
    if (revealedRef.current) return;
    revealedRef.current = true;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    if (capTimerRef.current) clearTimeout(capTimerRef.current);
    /**
     * ⚠️ L'état de SORTIE dépend de ce qu'on visait, et c'est tout le correctif.
     *
     * On visait une ligne → `anchored` : le fil TIENT sa position, définitivement. C'est ce
     * qui manquait — l'ancienne version effaçait simplement la cible, et le mode « suivre le
     * bas » redevenait éligible dès la mesure suivante.
     * On visait le bas → `following`.
     */
    modeRef.current = targetRef.current ? 'anchored' : 'following';
    // Ouvert sur le repère = on n'est PAS en bas : le bouton de retour doit s'afficher.
    setAtBottom(!targetRef.current);
    targetRef.current = null;
    reveal.value = withTiming(1, { duration: REVEAL_MS });
  }, [reveal]);

  /** Le calage semble terminé : on dévoile, sauf si une reprise est encore en vol. */
  const scheduleReveal = useCallback(() => {
    if (revealedRef.current) return;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    revealTimerRef.current = setTimeout(() => {
      if (targetRef.current && targetRef.current.tries > 0) {
        scheduleReveal(); // une reprise court encore : la montrer serait montrer le saut
        return;
      }
      finishOpening();
    }, REVEAL_SETTLE_MS);
  }, [finishOpening]);

  // --- Primitives de déplacement ---

  /** Bas du fil. ⚠️ Liste NON inversée (FlashList) : le bas est la FIN du contenu. */
  const toBottom = useCallback(
    (animated: boolean) => {
      if (draggingRef.current || smoothingRef.current || growingRef.current) return;
      listRef.current?.scrollToEnd({ animated });
      if (!animated) {
        // Le contenu grandit encore (cellules montées, média qui charge) : on repasse,
        // en re-testant à chaque fois que personne n'a repris la main.
        const settle = () => {
          if (draggingRef.current || growingRef.current || modeRef.current !== 'following') return;
          listRef.current?.scrollToEnd({ animated: false });
        };
        requestAnimationFrame(settle);
        setTimeout(settle, RETRY_MS);
        return;
      }
      // Animé : on laisse le mouvement se dérouler, puis UNE passe finale, animée elle aussi.
      // ⚠️ Sans condition de distance : la mesure disponible date d'avant que la nouvelle
      // bulle soit mesurée, et vaut ~0 alors qu'il reste sa hauteur à parcourir.
      smoothingRef.current = true;
      setTimeout(() => {
        smoothingRef.current = false;
        if (growingRef.current || draggingRef.current || modeRef.current !== 'following') return;
        listRef.current?.scrollToEnd({ animated: true });
      }, SMOOTH_MS);
    },
    [listRef],
  );

  /**
   * Vise une ligne précise et RETIENT la cible, pour pouvoir retenter.
   *
   * ⚠️ Sans `getItemLayout` — impossible ici, les hauteurs de bulles sont variables —
   * `scrollToIndex` échoue tant que la cellule visée n'est pas montée. Depuis l'inversion,
   * l'indice 0 est le message le plus RÉCENT : un repère ou un épinglé un peu ancien se
   * trouve loin dans la liste, donc non monté, et l'appel échouerait silencieusement.
   */
  const focusRow = useCallback(
    (key: string, viewPosition: number, viewOffset: number, animated: boolean) => {
      const index = rowsRef.current?.findIndex((r) => r.key === key) ?? -1;
      if (index < 0) return false;
      targetRef.current = { key, viewPosition, viewOffset, animated, tries: 0 };
      listRef.current?.scrollToIndex({ index, animated, viewPosition, viewOffset });
      return true;
    },
    [listRef, rowsRef],
  );

  // ⚠️ Plafond armé dès le MONTAGE, et pas seulement à l'ouverture : si `open` n'est jamais
  // appelé — chargement en échec, effet qui ne se déclenche pas — le fil resterait masqué
  // indéfiniment. Un écran vide est le pire des états.
  useEffect(() => {
    capTimerRef.current = setTimeout(finishOpening, REVEAL_CAP_MS);
    return () => {
      if (capTimerRef.current) clearTimeout(capTimerRef.current);
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      if (growTimerRef.current) clearTimeout(growTimerRef.current);
    };
  }, [finishOpening]);

  // --- Transitions ---

  /**
   * Ouverture du fil. `key` = ligne du repère de reprise, `null` = ouvrir en bas.
   * Le fil reste masqué jusqu'à ce que la position soit juste.
   */
  const open = useCallback(
    (key: string | null) => {
      modeRef.current = 'opening';
      revealedRef.current = false;
      reveal.value = 0;
      targetRef.current = key
        ? // Liste non inversée : `viewPosition: 0` = haut de l'écran, là où l'on veut le
          // repère pour lire vers le bas. Le décalage positif le dégage de la carte
          // d'en-tête flottante.
          { key, viewPosition: 0, viewOffset: anchorOffset, animated: false, tries: 0 }
        : null;
      if (capTimerRef.current) clearTimeout(capTimerRef.current);
      // Plafond dur : un écran resté vide serait bien pire que le saut qu'on corrige.
      capTimerRef.current = setTimeout(finishOpening, REVEAL_CAP_MS);
      /**
       * ⚠️ Le calage est lancé ICI, et pas seulement depuis `onContentSizeChange`.
       *
       * `open` est appelé depuis un effet, donc APRÈS le rendu — et donc après le changement
       * de taille du contenu qui suivait le chargement de l'historique, qui trouvait encore
       * la cible vide. Avant l'inversion, le contenu grandissait longtemps (cellules montées
       * par lots) et une mesure ultérieure rattrapait le coup ; inversée, la liste se
       * stabilise tout de suite et la fenêtre était simplement ratée.
       */
      const t = targetRef.current;
      if (t) focusRow(t.key, t.viewPosition, t.viewOffset, false);
      else toBottom(false);
      scheduleReveal();
    },
    [anchorOffset, finishOpening, focusRow, reveal, scheduleReveal, toBottom],
  );

  /** Le fil est vide ou déjà en place : rien à caler. */
  const revealNow = useCallback(() => {
    targetRef.current = null;
    finishOpening();
  }, [finishOpening]);

  /**
   * Saut vers une ligne d'un fil qui vient d'être REMPLACÉ (fenêtre centrée).
   *
   * ⚠️ Pas un `scrollToIndex` animé. Sur des lignes neuves, aucune n'est mesurée :
   * l'animation fige son point d'arrivée sur des hauteurs ESTIMÉES, et pendant le trajet
   * les mesures réelles déplacent la cible — on atterrit à côté, proprement, sans le
   * moindre événement d'échec. C'est le défaut que deux correctifs de visée n'ont pas
   * attrapé : ils corrigeaient où l'on VISE, pas où l'on SE POSE.
   *
   * On reprend donc la mécanique de l'ouverture, la seule qui atterrit juste sur du
   * non-mesuré : fil masqué, visée NON animée rejouée à chaque mesure jusqu'à
   * stabilisation, puis dévoilement en fondu — l'arrivée paraît instantanée, comme
   * WhatsApp sur un épinglé ancien, au lieu d'un défilement qui se trompe.
   */
  const jumpSettle = useCallback(
    (key: string) => {
      modeRef.current = 'opening';
      revealedRef.current = false;
      reveal.value = 0;
      setAtBottom(false);
      // Centré (0.5), là où l'ouverture vise le haut : on REJOINT un message, on ne
      // reprend pas une lecture — le contexte doit être visible des deux côtés.
      targetRef.current = { key, viewPosition: 0.5, viewOffset: 0, animated: false, tries: 0 };
      if (capTimerRef.current) clearTimeout(capTimerRef.current);
      capTimerRef.current = setTimeout(finishOpening, REVEAL_CAP_MS);
      focusRow(key, 0.5, 0, false);
      scheduleReveal();
    },
    [finishOpening, focusRow, reveal, scheduleReveal],
  );

  /** Saut vers un message (épinglé, favori, citation, résultat de recherche). */
  const jumpTo = useCallback(
    (key: string) => {
      modeRef.current = 'jumping';
      setAtBottom(false);
      if (!focusRow(key, 0.5, 0, true)) {
        modeRef.current = 'anchored';
      }
    },
    [focusRow],
  );

  /**
   * On veut suivre le bas : envoi d'un message, ou appui sur « revenir en bas ».
   *
   * ⚠️ Seule transition qui force `following` sans geste de défilement — c'est une INTENTION
   * de l'utilisateur, pas une mesure. C'est ce qui remplace l'ancienne « fenêtre de suivi »
   * de 2,5 s, qui laissait n'importe quelle mesure arrivée dans cet intervalle déplacer le
   * fil, y compris pendant un calage sur le repère.
   */
  const follow = useCallback(
    (animated = false) => {
      modeRef.current = 'following';
      targetRef.current = null;
      setAtBottom(true);
      toBottom(animated);
    },
    [toBottom],
  );

  /** Lance bulle et fil ensemble, dans le même tour de JavaScript donc à la même image. */
  const startGrow = useCallback(() => {
    const start = growStartRef.current;
    if (!start) return;
    growStartRef.current = null;
    growArmedRef.current = false;
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    start();
    // ⚠️ On repart de la position ATTEINTE : lors d'envois en rafale, le mouvement précédent est
    // encore en cours, et repartir de son arrivée ferait sauter le fil.
    runOnUI((end: number) => {
      'worklet';
      const was = Math.max(0, growEnd.value - viewportH.value);
      growFrom.value = growFrom.value + (was - growFrom.value) * growP.value;
      growEnd.value = end;
      growP.value = 0;
      growP.value = withTiming(1, SEND_GROW);
    })(contentHRef.current);
    growTimerRef.current = setTimeout(() => {
      stopGrow();
      // Filet : sans effet si le fil est déjà en bas (cas normal).
      if (modeRef.current === 'following') toBottom(false);
    }, SEND_GROW.duration + 60);
  }, [growEnd, growFrom, growP, stopGrow, toBottom, viewportH]);

  /**
   * J'envoie un message : à appeler juste AVANT de l'ajouter au fil. La bulle, une fois montée,
   * appelle `grow` ; le mouvement part quand le fil a réellement grandi, donc quand on connaît la
   * place qu'elle prend.
   */
  const send = useCallback(() => {
    modeRef.current = 'following';
    targetRef.current = null;
    setAtBottom(true);
    // Plusieurs bulles d'un même geste : la première a déjà tout préparé.
    if (growArmedRef.current) return;
    smoothingRef.current = false;
    const scroller = listRef.current?.getNativeScrollRef();
    if (scroller) nativeRef(scroller as ScrollView);
    const bottom = Math.max(0, contentHRef.current - (viewportHRef.current ?? 0));
    const far = distanceRef.current > (viewportHRef.current ?? 0);
    // Très haut dans l'historique : on rejoint le bas d'un coup, il n'y a rien à suivre.
    if (far) listRef.current?.scrollToOffset({ offset: bottom, animated: false });
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    growBaseRef.current = contentHRef.current;
    growArmedRef.current = true;
    if (!growingRef.current) {
      growFrom.value = far ? bottom : Math.max(0, bottom - distanceRef.current);
      growEnd.value = contentHRef.current;
      growP.value = 0;
      growingRef.current = true;
      growing.value = true;
    }
    growTimerRef.current = setTimeout(() => {
      if (growStartRef.current) return startGrow();
      stopGrow();
      toBottom(false);
    }, GROW_WAIT_MS);
  }, [growEnd, growFrom, growP, growing, listRef, nativeRef, startGrow, stopGrow, toBottom]);

  /** La bulle envoyée est montée ; `start` lance SA croissance. */
  const grow = useCallback(
    (start: () => void) => {
      if (!growingRef.current) return start(); // le fil est déjà calé : elle grandit seule
      growStartRef.current = start;
      if (growArmedRef.current && contentHRef.current > growBaseRef.current) startGrow();
    },
    [startGrow],
  );

  /** L'utilisateur est-il au bas du fil ? Observation, pour l'affichage seulement. */
  const isAtBottom = useCallback(
    () => distanceRef.current < AT_BOTTOM_PX && bottomIsLive(),
    [bottomIsLive],
  );

  const mode = useCallback(() => modeRef.current, []);

  // --- Handlers de la liste ---

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      // Liste non inversée : distance au bas = contenu − offset − hauteur visible.
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      distanceRef.current = Math.max(
        0,
        contentSize.height - contentOffset.y - layoutMeasurement.height,
      );
      // ⚠️ Pendant `opening` et `jumping`, le défilement est le NÔTRE : le lire pour en
      // déduire une intention reviendrait à réagir à notre propre mouvement. C'est
      // exactement ce qui annulait l'ouverture sur le repère.
      if (modeRef.current === 'opening' || modeRef.current === 'jumping') return;
      // Même raison à l'envoi : une grande bulle éloigne un instant le bas de plus de 100 px,
      // et le fil cessait de suivre en plein mouvement.
      if (growingRef.current) return;
      // Seul un fil réellement au bas passe en suivi ; s'en éloigner l'arrête.
      const low = distanceRef.current < AT_BOTTOM_PX && bottomIsLive();
      if (low) {
        modeRef.current = 'following';
      } else if (modeRef.current === 'following') {
        modeRef.current = 'anchored';
      }
      // ⚠️ Écrit seulement au CHANGEMENT : `onScroll` tire à chaque image, et un `setState`
      // par événement re-rendrait toute la liste pendant le défilement.
      setAtBottom((prev) => (prev === low ? prev : low));
    },
    [bottomIsLive],
  );

  const onContentSizeChange = useCallback((_w: number, h: number) => {
    contentHRef.current = h;
    if (growingRef.current) {
      if (!growArmedRef.current) growEnd.value = h; // hauteur affinée en cours de route
      else if (h > growBaseRef.current) startGrow();
      return;
    }
    const t = targetRef.current;
    if (modeRef.current === 'opening') {
      // Rejoué à chaque mesure tant que le fil n'est pas dévoilé : la position juste n'est
      // connue qu'une fois les cellules du dessus mesurées.
      if (t) focusRow(t.key, t.viewPosition, t.viewOffset, false);
      else toBottom(false);
      scheduleReveal();
      return;
    }
    if (modeRef.current === 'following') toBottom(false);
    // `anchored` / `jumping` : on ne touche à rien. Le fil grandit, la position tient.
  }, [focusRow, growEnd, scheduleReveal, startGrow, toBottom]);

  const onLayout = useCallback(
    (e?: { nativeEvent?: { layout?: { height?: number } } }) => {
      const h = e?.nativeEvent?.layout?.height;
      if (h != null) {
        /**
         * ⚠️ Viewport redimensionné (clavier qui s'ouvre ou se ferme) : en mode suivi, on
         * recolle au bas. La liste inversée l'offrait gratuitement — son bas était l'offset
         * zéro, invariant au redimensionnement ; en liste chronologique, le bas est la FIN
         * du contenu, et un viewport qui rétrécit le fait passer sous le pli. Sans ceci,
         * ouvrir le clavier depuis le bas du fil masquait les derniers messages.
         *
         * Non animé : le clavier est déjà l'animation — `KeyboardAvoidingView` (mesure
         * native image par image) redimensionne en continu, et ce recollage est rejoué à
         * chacune de ses frames, suivant le mouvement au lieu d'en ajouter un.
         */
        if (
          viewportHRef.current != null &&
          h !== viewportHRef.current &&
          modeRef.current === 'following' &&
          !draggingRef.current
        ) {
          listRef.current?.scrollToEnd({ animated: false });
        }
        viewportHRef.current = h;
        viewportH.value = h;
      }
      if (modeRef.current === 'opening' && !targetRef.current) toBottom(false);
    },
    [listRef, toBottom, viewportH],
  );

  const onScrollBeginDrag = useCallback(() => {
    draggingRef.current = true;
    if (growingRef.current) {
      // La bulle, elle, finit de grandir : on ne laisse pas une bulle invisible.
      startGrow();
      stopGrow();
    }
    // Le doigt prime sur tout : un calage encore en cours ne doit pas repasser devant.
    targetRef.current = null;
    if (modeRef.current === 'jumping') modeRef.current = 'anchored';
  }, [startGrow, stopGrow]);

  const onScrollEndDrag = useCallback(() => {
    draggingRef.current = false;
  }, []);

  const onMomentumScrollEnd = useCallback(() => {
    draggingRef.current = false;
    // Le trajet d'un saut est terminé : on tient désormais la position atteinte.
    if (modeRef.current === 'jumping') {
      modeRef.current = 'anchored';
    }
  }, []);

  const onScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      // On s'approche à l'estimation : ça force le rendu des cellules manquantes.
      listRef.current?.scrollToOffset({
        offset: info.averageItemLength * info.index,
        animated: false,
      });
      const t = targetRef.current;
      if (!t || t.tries >= MAX_TRIES) {
        targetRef.current = null;
        if (modeRef.current === 'jumping') modeRef.current = 'anchored';
        return;
      }
      t.tries += 1;
      // ⚠️ Un délai, PAS `requestAnimationFrame` : VirtualizedList monte ses cellules par
      // lots espacés d'`updateCellsBatchingPeriod` (50 ms). Repasser à l'image suivante
      // (~16 ms) retombe sur exactement le même nombre de cellules mesurées, et la reprise
      // tourne à vide.
      setTimeout(() => {
        const cur = targetRef.current;
        if (!cur) return;
        // ⚠️ On relit les lignes ACTUELLES : entre l'échec et cette reprise, le fil a pu
        // être remplacé, et un index calculé sur l'ancienne liste ferait planter la liste
        // (« scrollToIndex out of range »).
        const rows = rowsRef.current ?? [];
        const index = rows.findIndex((r) => r.key === cur.key);
        if (index < 0 || index >= rows.length) {
          targetRef.current = null;
          if (modeRef.current === 'jumping') modeRef.current = 'anchored';
          return;
        }
        listRef.current?.scrollToIndex({
          index,
          animated: cur.animated,
          viewPosition: cur.viewPosition,
          viewOffset: cur.viewOffset,
        });
      }, RETRY_MS);
    },
    [listRef, rowsRef],
  );

  return {
    revealStyle,
    mode,
    /** Valeur RENDUE : pilote le bouton « revenir en bas » et la pastille de nouveau message. */
    atBottom,
    isAtBottom,
    // transitions
    open,
    revealNow,
    jumpTo,
    jumpSettle,
    follow,
    send,
    grow,
    whenStill,
    // handlers à poser sur la liste
    onScroll,
    onContentSizeChange,
    onLayout,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollEnd,
    onScrollToIndexFailed,
  };
}
