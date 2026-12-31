import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native';
import {
  cancelAnimation,
  Easing,
  runOnUI,
  type SharedValue,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { ThreadLiftHandle } from '../components/ThreadLift';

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
  getLayout: (index: number) => { y: number; height: number } | undefined;
  getFirstItemOffset: () => number;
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
/** Mouvement du fil pendant un envoi (voir `send`). */
export type ThreadSlide = {
  growing: SharedValue<boolean>;
  /** Chemin parcouru par le fil, défilement et montée d'un fil court confondus. */
  travelled: SharedValue<number>;
  /** Numéro de l'envoi (ou de la rafale) en cours : les bulles plus anciennes l'ignorent. */
  series: SharedValue<number>;
};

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
 * Envoi d'un message, relevé image par image sur WhatsApp (enregistrement du 23/12) : le fil part
 * le premier, départ et arrivée doux ; la bulle éclot 75 ms après, à sa place DÉFINITIVE, depuis
 * son coin bas droit qui ne bouge jamais. (WhatsApp dépasse de 0,6 % à la fin : non repris.)
 */
const SEND_SLIDE = { duration: 250, easing: Easing.bezier(0.42, 0, 0.58, 1) };
export const SEND_POP_DELAY = 75;
export const SEND_POP = { duration: 180, easing: Easing.out(Easing.cubic) };
/** Fin de tout le mouvement, bulle comprise. */
const SEND_MS = 300;
/** La bulle ne s'est pas montée dans ce délai : on se cale en bas sans animation. */
const GROW_WAIT_MS = 250;
/**
 * Au-delà, la bulle dépasserait du bas de la liste (qui déborde de cette place sous la zone de
 * saisie) tant que le fil n'a pas réellement défilé : on défile alors pour de bon à chaque image.
 */
const MAX_SHIFT = 280;
/** Le fil doit apparaître même si les mesures s'enchaînent sans fin. */
const REVEAL_CAP_MS = 1400;
/** Délai après la dernière mesure avant de considérer le calage terminé. */
const REVEAL_SETTLE_MS = 160;
/** Corrections de la position avant de dévoiler le fil (voir `missedBy`). */
const MAX_FIXES = 4;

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
  const fixesRef = useRef(0);
  const draggingRef = useRef(false);
  /** Dernière distance au bas mesurée. Une OBSERVATION, jamais une décision. */
  const distanceRef = useRef(0);
  const smoothingRef = useRef(false);

  /** Hauteur du viewport au dernier layout — pour détecter le clavier. */
  const viewportHRef = useRef<number | null>(null);

  // --- Glissement à l'envoi (voir `send`) ---
  const contentHRef = useRef(0);
  const offsetRef = useRef(0);
  /** Tant qu'elle est vraie, RIEN d'autre ne déplace le fil. */
  const growingRef = useRef(false);
  /** Un envoi attend que sa bulle soit montée. */
  const growArmedRef = useRef(false);
  /** Hauteur des lignes juste avant l'envoi. */
  const rowsHRef = useRef(0);
  /** Hauteur qui quitte le pied du fil au même instant (bulle « en train d'écrire »). */
  const leavingRef = useRef(0);
  /** La retire pour de bon, à l'instant où la bulle du message prend sa place. */
  const leaveRef = useRef<(() => void) | null>(null);
  /** La bulle est montée ; la liste n'a pas encore fini de la mesurer. */
  const popRef = useRef<((restsAt: number, series: number, delay: number) => void) | null>(null);
  const liftRef = useRef<ThreadLiftHandle>(null);
  const growTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldRef = useRef<(() => void)[]>([]);
  const nativeRef = useAnimatedRef<ScrollView>();

  const growing = useSharedValue(false);
  const slideP = useSharedValue(0);
  const slideFrom = useSharedValue(0);
  const slideTo = useSharedValue(0);
  /** Position RÉELLE de la liste. L'écart avec la position voulue est rendu par translation. */
  const scrolled = useSharedValue(0);
  /** Fil plus court que l'écran : ses lignes sont calées en bas, elles montent sans défiler. */
  const lift = useSharedValue(0);
  const direct = useSharedValue(false);

  /**
   * ⚠️ Le fil GLISSE PAR TRANSLATION, et ne défile réellement qu'à la fin. Défilement natif et
   * styles Reanimated n'arrivent pas à l'écran à la même image : la bulle, qui doit rester
   * immobile pendant que le fil bouge, tremblait. Deux translations, elles, sont posées ensemble.
   */
  const threadY = useDerivedValue(
    () => slideFrom.value + (slideTo.value - slideFrom.value) * slideP.value,
  );
  const threadLift = useDerivedValue(() => lift.value * (1 - slideP.value));
  /** Somme des montées depuis l'ouverture : rend `travelled` continu d'un envoi à l'autre. */
  const liftSumRef = useRef(0);
  const liftSum = useSharedValue(0);
  const travelled = useDerivedValue(() => threadY.value + liftSum.value - threadLift.value);
  const seriesRef = useRef(0);
  const series = useSharedValue(0);
  const slideStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY:
          (growing.value ? scrolled.value - threadY.value : 0) +
          // Annule peu à peu le décalage posé par `ThreadLift`.
          (threadLift.value - liftSum.value),
      },
    ],
  }));
  useAnimatedReaction(
    () => (growing.value && direct.value ? threadY.value : null),
    (y) => {
      if (y === null) return;
      scrolled.value = y;
      scrollTo(nativeRef, 0, y, false);
    },
  );

  const slide = useMemo(() => ({ growing, travelled, series }), [growing, travelled, series]);

  const stopGrow = useCallback(() => {
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    growTimerRef.current = null;
    growArmedRef.current = false;
    growingRef.current = false;
    // Jamais lancée (rien n'a été mesuré) : elle apparaît quand même.
    popRef.current?.(0, -1, 0);
    popRef.current = null;
    leavingRef.current = 0;
    leaveRef.current?.();
    leaveRef.current = null;
    for (const run of heldRef.current.splice(0)) run();
  }, []);

  /** Glissement en cours : d'où il est parti, où il arrive, et s'il défile pour de bon. */
  const glideRef = useRef<{ start: number; to: number; direct: boolean } | null>(null);

  /**
   * Fin du glissement : la translation est convertie en vrai défilement.
   *
   * ⚠️ Côté React (`ThreadLift`) et non Reanimated : le défilement et le décalage demandés dans la
   * même tâche arrivent à l'écran dans la MÊME image. Reanimated, lui, attend quand React
   * s'installe — le fil sautait alors d'une bulle pendant une à cinq images (mesuré le 23/12, une
   * rafale sur deux). Son style ne change donc PAS ici : `growing` retombe et `liftSum` monte
   * d'autant.
   */
  const land = useCallback(() => {
    const g = glideRef.current;
    if (!g) return;
    glideRef.current = null;
    offsetRef.current = g.to;
    const shift = g.direct ? 0 : g.to - g.start;
    liftSumRef.current += shift;
    runOnUI((sum: number, to: number) => {
      'worklet';
      liftSum.value = sum;
      lift.value = 0;
      scrolled.value = to;
      growing.value = false;
    })(liftSumRef.current, g.to);
    if (!shift) return;
    liftRef.current?.set(liftSumRef.current, g.to);
  }, [growing, lift, liftSum, scrolled]);

  /** Hauteur occupée par les lignes, d'après la mise en page de la liste. */
  const rowsHeight = useCallback(() => {
    const last = listRef.current?.getLayout((rowsRef.current?.length ?? 0) - 1);
    return last ? last.y + last.height : 0;
  }, [listRef, rowsRef]);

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

  /**
   * Où le fil devrait être pour montrer la ligne visée, s'il n'y est pas déjà.
   *
   * ⚠️ `scrollToIndex` ne suffit pas : FlashList OUBLIE le pied du fil (la place sous la zone de
   * saisie) en calculant jusqu'où descendre. Le fil s'arrêtait 288 px trop haut, et un repère posé
   * près du dernier message restait caché derrière la zone de saisie (31/12).
   */
  const missedBy = useCallback(
    (t: Target) => {
      const index = rowsRef.current?.findIndex((r) => r.key === t.key) ?? -1;
      const row = index < 0 ? undefined : listRef.current?.getLayout(index);
      const view = viewportHRef.current;
      if (!row || !view) return null;
      const wanted =
        row.y +
        (listRef.current?.getFirstItemOffset() ?? 0) +
        t.viewOffset -
        (view - row.height) * t.viewPosition;
      const offset = Math.min(Math.max(0, wanted), Math.max(0, contentHRef.current - view));
      return Math.abs(offset - offsetRef.current) > 4 ? offset : null;
    },
    [listRef, rowsRef],
  );

  /** Le calage semble terminé : on dévoile, sauf si une reprise est encore en vol. */
  const scheduleReveal = useCallback(() => {
    if (revealedRef.current) return;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    revealTimerRef.current = setTimeout(() => {
      if (targetRef.current && targetRef.current.tries > 0) {
        scheduleReveal(); // une reprise court encore : la montrer serait montrer le saut
        return;
      }
      const offset = targetRef.current && missedBy(targetRef.current);
      if (offset != null && fixesRef.current < MAX_FIXES) {
        fixesRef.current += 1;
        listRef.current?.scrollToOffset({ offset, animated: false });
        // Déjà en place, la liste n'annonce aucun défilement : sans cela on redemanderait pour rien.
        offsetRef.current = offset;
        scheduleReveal();
        return;
      }
      finishOpening();
    }, REVEAL_SETTLE_MS);
  }, [finishOpening, listRef, missedBy]);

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
      fixesRef.current = 0;
      reveal.value = 0;
      targetRef.current = key
        ? // Liste non inversée : `viewPosition: 0` = haut de l'écran, là où l'on veut le
          // repère pour lire vers le bas. ⚠️ Décalage NÉGATIF pour le dégager de la carte d'en-tête :
          // FlashList l'AJOUTE à la position visée, à l'inverse de FlatList. Positif, il
          // cachait le repère derrière l'en-tête (31/12).
          { key, viewPosition: 0, viewOffset: -anchorOffset, animated: false, tries: 0 }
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
      fixesRef.current = 0;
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

  /**
   * J'envoie un message : à appeler juste AVANT de l'ajouter au fil. Le mouvement part quand la
   * bulle, une fois montée, appelle `grow`. `leaving` : voir `leavingRef`.
   */
  const send = useCallback((leaving = 0, onLeave: (() => void) | null = null) => {
    if (modeRef.current === 'opening') {
      // Le fil n'est pas encore en place : on ne change que sa destination, l'ouverture s'y cale.
      targetRef.current = null;
      return;
    }
    modeRef.current = 'following';
    targetRef.current = null;
    setAtBottom(true);
    // Plusieurs bulles d'un même geste : la première a déjà tout préparé.
    if (growArmedRef.current) {
      if (!leavingRef.current) {
        leavingRef.current = leaving;
        leaveRef.current = onLeave;
      }
      return;
    }
    leavingRef.current = leaving;
    leaveRef.current = onLeave;
    smoothingRef.current = false;
    const scroller = listRef.current?.getNativeScrollRef();
    if (scroller) nativeRef(scroller as ScrollView);
    growArmedRef.current = true;
    rowsHRef.current = rowsHeight();
    if (!growingRef.current) {
      growingRef.current = true;
      seriesRef.current += 1;
      const view = viewportHRef.current ?? 0;
      // Très haut dans l'historique : on rejoint le bas d'un coup, il n'y a rien à suivre.
      if (distanceRef.current > view) {
        offsetRef.current = Math.max(0, contentHRef.current - view);
        listRef.current?.scrollToOffset({ offset: offsetRef.current, animated: false });
      }
    }
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    growTimerRef.current = setTimeout(() => {
      land();
      stopGrow();
      toBottom(false);
    }, GROW_WAIT_MS);
  }, [land, listRef, nativeRef, rowsHeight, stopGrow, toBottom]);

  /**
   * Un message ARRIVE : même mouvement qu'à l'envoi, mais seulement si l'on suit le bas du fil et
   * que personne ne le fait défiler — sinon il couperait une lecture. À appeler avant de l'ajouter.
   *
   * `leaving` : hauteur de la bulle « en train d'écrire » qu'il remplace ; `onLeave` la retire.
   * ⚠️ Pas avant : la liste met quelques images à poser la nouvelle ligne, et le fil descendait
   * d'autant avant de remonter. Rend `false` si le fil ne bouge pas (à l'appelant de la retirer).
   */
  const receive = useCallback(
    (leaving = 0, onLeave: (() => void) | null = null) => {
      if (modeRef.current !== 'following' || draggingRef.current) return false;
      send(leaving, onLeave);
      return true;
    },
    [send],
  );

  /**
   * La bulle envoyée ou reçue est montée. `start` lance SON éclosion et reçoit la position du fil où elle
   * sera à sa place : d'ici là, elle compense elle-même ce qui reste à parcourir.
   */
  const grow = useCallback((start: (restsAt: number, series: number, delay: number) => void) => {
    if (growArmedRef.current) popRef.current = start;
    else start(0, -1, SEND_POP_DELAY); // le fil est déjà calé : elle éclot seule
  }, []);

  /**
   * Fait glisser le fil jusqu'à la fin d'un contenu haut de `height`. `grown` : ce dont les lignes
   * d'un fil court viennent de monter d'elles-mêmes. ⚠️ À appeler depuis un effet de mise en page
   * si les lignes ont bougé : il faut les retenir dans la même image.
   */
  const glide = useCallback(
    (height: number, grown: number) => {
      const view = viewportHRef.current ?? 0;
      contentHRef.current = height;
      const to = Math.max(0, height - view);
      // ⚠️ Contenu raccourci (la bulle « en train d'écrire » s'en va) : le système ramène aussitôt
      // le fil à sa nouvelle fin. Les lignes DESCENDENT alors d'autant, dans la même image.
      const from = Math.min(offsetRef.current, to);
      const lifted = grown - (offsetRef.current - from);
      liftSumRef.current += lifted;
      if (lifted) liftRef.current?.set(liftSumRef.current);
      // `shift` : ce que la translation tient lieu de défilement, à rendre à la fin (`land`).
      // Un trajet commencé en défilement réel le reste jusqu'au bout de la rafale.
      const start = glideRef.current?.start ?? from;
      const isDirect = glideRef.current?.direct || to - start > MAX_SHIFT;
      glideRef.current = { start, to, direct: isDirect };
      runOnUI((startsAt: number, sum: number, serial: number, real: boolean) => {
        'worklet';
        // ⚠️ Envois en rafale : on repart de la position ATTEINTE, pas de l'arrivée prévue.
        const going = growing.value;
        if (!going) scrolled.value = startsAt;
        slideFrom.value = going ? threadY.value : startsAt;
        lift.value = (going ? threadLift.value : 0) + lifted;
        liftSum.value = sum;
        series.value = serial;
        slideTo.value = to;
        direct.value = real;
        growing.value = true;
        slideP.value = 0;
        slideP.value = withTiming(1, SEND_SLIDE);
      })(from, liftSumRef.current, seriesRef.current, isDirect);
      if (growTimerRef.current) clearTimeout(growTimerRef.current);
      growTimerRef.current = setTimeout(() => {
        land();
        stopGrow();
        // Filet : sans effet si le fil est déjà en bas (cas normal).
        if (modeRef.current === 'following') toBottom(false);
      }, SEND_MS);
      // ⚠️ Long trajet : la bulle voyage AVEC le fil. Déjà posée à sa place, elle passerait
      // par-dessus les messages qui défilent.
      const far = to - from > MAX_SHIFT;
      return { restsAt: to + liftSumRef.current, series: far ? -1 : seriesRef.current };
    },
    [
      direct, growing, land, lift, liftSum, scrolled, series, slideFrom, slideP, slideTo, stopGrow,
      threadLift, threadY, toBottom,
    ],
  );

  /**
   * La liste a fini de mesurer, juste avant l'affichage : on connaît la place prise par la bulle.
   */
  const onCommitLayoutEffect = useCallback(() => {
    const start = popRef.current;
    if (!start || !growArmedRef.current) return;
    popRef.current = null;
    growArmedRef.current = false;
    const leaving = leavingRef.current;
    leavingRef.current = 0;
    const added = Math.max(0, rowsHeight() - rowsHRef.current);
    // Place vide au-dessus d'un fil court : les lignes la prennent avant que le contenu grandisse.
    const spare = Math.max(
      0,
      (viewportHRef.current ?? 0) - rowsHRef.current - (listRef.current?.getFirstItemOffset() ?? 0),
    );
    const grown = Math.min(added, spare);
    const { restsAt, series: serial } = glide(contentHRef.current + added - grown - leaving, grown);
    // Il remplace la bulle « en train d'écrire » : sa place est déjà faite, il éclot sans attendre.
    start(restsAt, serial, leaving ? 0 : SEND_POP_DELAY);
    leaveRef.current?.();
    leaveRef.current = null;
  }, [glide, listRef, rowsHeight]);

  // --- La bulle « en train d'écrire » apparaît ou s'en va seule ---

  const beforeFooterRef = useRef<number | null>(null);
  const canGlide = useCallback(() => {
    if (modeRef.current !== 'following' || draggingRef.current || growingRef.current) return false;
    const scroller = listRef.current?.getNativeScrollRef();
    if (scroller) nativeRef(scroller as ScrollView);
    growingRef.current = true;
    return true;
  }, [listRef, nativeRef]);

  /** Le pied va grandir : on retient le recollage immédiat, `footerGrew` fera glisser le fil. */
  const footerWillGrow = useCallback(() => {
    if (!canGlide()) return;
    beforeFooterRef.current = contentHRef.current;
    if (growTimerRef.current) clearTimeout(growTimerRef.current);
    growTimerRef.current = setTimeout(() => {
      beforeFooterRef.current = null;
      land();
      stopGrow();
      if (modeRef.current === 'following') toBottom(false);
    }, GROW_WAIT_MS);
  }, [canGlide, land, stopGrow, toBottom]);

  const footerGrew = useCallback(
    (px: number) => {
      const before = beforeFooterRef.current;
      beforeFooterRef.current = null;
      // Un message est parti entre-temps : son propre mouvement s'en charge.
      if (before === null || !growingRef.current || growArmedRef.current) return;
      glide(before + px, 0);
    },
    [glide],
  );

  /** Le pied vient de rétrécir. ⚠️ Depuis un effet de mise en page (voir `glide`). */
  const footerShrank = useCallback(
    (px: number) => {
      if (canGlide()) glide(contentHRef.current - px, 0);
    },
    [canGlide, glide],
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
      if (!growingRef.current) offsetRef.current = contentOffset.y;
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
    if (growingRef.current) return; // le glissement en cours connaît déjà son arrivée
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
  }, [focusRow, scheduleReveal, toBottom]);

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
      }
      if (modeRef.current === 'opening' && !targetRef.current) toBottom(false);
    },
    [listRef, toBottom],
  );

  const onScrollBeginDrag = useCallback(() => {
    draggingRef.current = true;
    if (growingRef.current) {
      glideRef.current = null;
      stopGrow();
      runOnUI(() => {
        'worklet';
        if (!growing.value) return;
        // On rend la main au doigt là où le fil se trouve à l'écran.
        const y = threadY.value;
        cancelAnimation(slideP);
        growing.value = false;
        scrollTo(nativeRef, 0, y, false);
      })();
    }
    // Le doigt prime sur tout : un calage encore en cours ne doit pas repasser devant.
    targetRef.current = null;
    if (modeRef.current === 'jumping') modeRef.current = 'anchored';
  }, [growing, nativeRef, slideP, stopGrow, threadY]);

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
    receive,
    footerWillGrow,
    footerGrew,
    footerShrank,
    grow,
    whenStill,
    slideStyle,
    liftRef,
    onCommitLayoutEffect,
    /** Pour la bulle envoyée, qui reste immobile pendant que le fil glisse. */
    slide,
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
