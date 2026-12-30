import { Platform } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';

/**
 * Valeurs de mise en page partagées.
 *
 * ⚠️ Ici et non dans un écran : la même valeur était déjà écrite dans deux fichiers, et le
 * défaut qu'elle corrige s'est révélé présent dans cinq.
 */

/**
 * Dégagement à réserver en BAS de tout contenu défilant d'un onglet.
 *
 * ⚠️ POURQUOI C'EST NÉCESSAIRE : la tab bar native FLOTTE au-dessus du contenu, et
 * `SafeAreaView` ne la connaît pas — les écrans excluent volontairement le bord bas de leurs
 * `edges`. Sans ce retrait, le dernier élément d'une liste passe SOUS la pilule et rien ne
 * permet d'aller le chercher : la page est déjà au bout de son défilement. C'est ce qui rendait
 * « Se déconnecter » introuvable dans le Profil (signalé par le client le 15/09).
 *
 * ⚠️ UNE CONSTANTE, faute de mieux : `expo-router/unstable-native-tabs` n'expose aucun hook de
 * hauteur. Mesuré au simulateur (iPhone 17 Pro, iOS 26) : la pilule flottante a son sommet à
 * ~81 pt du bas de l'écran. 96 laisse donc une quinzaine de points entre elle et le contenu.
 *
 * ⚠️ Sert AUSSI à positionner le bouton flottant de l'onglet Discussion (`bottom`) : c'est la
 * même barre à dégager, et deux valeurs séparées finiraient par diverger.
 *
 * ⚠️ Généreux plutôt que juste : en réserver trop n'ajoute qu'un peu de vide en fin de liste,
 * en réserver trop peu rend un élément inatteignable.
 */
export const TAB_BAR_CLEARANCE =
  Platform.OS === 'android'
    ? // Android (29/12) : barre Material OPAQUE de 80 dp, posée au-dessus de la barre de navigation
      // du téléphone (24 dp en gestes, 48 avec les trois boutons), sous laquelle le contenu passe
      // aussi. 96 y coupait le bouton « + » de l'onglet Discussion.
      80 + (initialWindowMetrics?.insets.bottom ?? 24) + 16
    : 96;

/**
 * Défilement SOUS un en-tête flottant (en-tête en verre de l'onglet Actus, 12/12/2026).
 *
 * ⚠️ iOS : `contentInset` et non un `paddingTop` — le RefreshControl se place sous le retrait,
 * donc SOUS l'en-tête ; avec un padding, la roue de rafraîchissement tournerait derrière lui.
 * `contentOffset` ne s'applique qu'au MONTAGE : le défilant ne doit être monté qu'une fois la
 * hauteur de l'en-tête mesurée. Android n'a pas `contentInset` : padding + `progressViewOffset`.
 */
export const underHeaderScroll = (top: number, bottom = 0) =>
  Platform.OS === 'ios'
    ? {
        contentInset: { top },
        contentOffset: { x: 0, y: -top },
        scrollIndicatorInsets: { top },
        automaticallyAdjustContentInsets: false,
        contentContainerStyle: { paddingBottom: bottom },
      }
    : { contentContainerStyle: { paddingTop: top, paddingBottom: bottom } };

/** Rond des interrupteurs : Android le peint en vert par défaut, iOS en blanc. */
export const SWITCH_THUMB = Platform.OS === 'android' ? '#FFFFFF' : undefined;
