# Android — ce qu'il reste à faire

Le développement se fait sur iOS, mais l'app sort sur les **deux** stores (App Store + Google Play, Mois 6).
Ce fichier recense tout ce qui n'a **pas** été vérifié côté Android, ou qui y demande un travail à part.

Trois états sont utilisés :
- **[ ] à faire** — rien n'existe encore ;
- **[?] à vérifier** — le code est écrit et censé marcher, mais n'a jamais tourné sur Android ;
- **[✓] fait** — traité et validé.

État du dossier natif au 1er août 2026 : `android/` date du **5 juin** et ne contient donc **aucun** des changements
récents (icône de notification, contacts, audio, thème…). Tout test commence par `npx expo prebuild -p android`.

## Premier passage sur émulateur (29/12/2026, Android 16, serveur local)

**Lancer** : compilation sur le SSD (`/Volumes/SSDock/Mac/Android/nexa-build`, copie du projet, ~12 min la première fois),
émulateur `nexa` (ne pas toucher à `cts-widget`, autre projet), `adb reverse tcp:8081 tcp:8081`, Metro habituel.

**Vrai téléphone** (30/12) : Galaxy A10 `SM-A105FN`, Android 9, **32 bits** → `-PreactNativeArchitectures=armeabi-v7a`. Son câble
ne transmet pas les données et Android 9 n'a pas le débogage sans fil : version **autonome** (`assembleRelease`, serveur en
ligne) téléchargée par le Wi-Fi. ⚠️ Une version `debug` y reste bloquée sur le logo : elle cherche Metro sur le téléphone.

Vu et bon : accueil, connexion, code, autorisations, les cinq onglets, liste, conversation (envoi, double coche, clavier,
appui long, album, galerie, GIF, PDF, enregistrement vocal), détails, groupe et ses infos, contacts et répertoire,
confidentialité, appareils connectés, édition du profil, langue, points et classement, sponsors, story texte et vidéo
(rognage, publication, lecture), appel entrant audio et vidéo app ouverte (décroché, réduit, raccroché ; correspondant
simulé par `~/tools/nexa-tests/call-demo.js`, donc voix et image reçues non vérifiées), mode sombre, icône.

Corrigé (JavaScript, iOS inchangé sauf mention) :
- [✓] **`react-native-callkeep` empêchait les écrans de se charger** (méthodes natives en double, refusées par la New
  Architecture) : plus chargé sur Android (`lib/callKit.ts`).
- [✓] **Menus de plus de trois choix** : l'alerte d'Android n'en montre que trois, « Annuler » disparaissait et on restait
  coincé. → `showChoices` (`lib/choices.ts`). ⚠️ Ne plus utiliser `Alert.alert` au-delà de trois boutons.
- [✓] **PDF** : le composant web d'Android les télécharge sans rien demander et l'app attendait sans fin → écran
  « Télécharger » direct (`VIEWABLE_EXT`, `lib/documents.ts`). Message d'échec corrigé (iOS aussi : `media.download_error`).
- [✓] **Position** refusée à tort sans la « précision Google » (`currentPosition`, `lib/location.ts`).
- [✓] **Rognage** : tirer la poignée du début déclenchait « retour » et perdait la vidéo → marge de 44 (`VideoTrimmer`).
  ⚠️ Rien à faire glisser à moins de 40 px des bords gauche et droit sur Android.
- [✓] **Bouton retour** : réduit l'appel au lieu d'agir derrière lui ; ferme « Modifier le profil ». ⚠️ Tout `Modal` doit
  avoir un `onRequestClose`.
- [✓] Affichage : heure invisible (écrans clairs, story), bouton « + » coupé, barre d'onglets mauve, menu d'un message
  décalé (`lib/measure.ts`), interrupteurs verts (`SWITCH_THUMB`).
- [✓] Langue (iOS aussi) : le profil affichait la langue du compte et non celle de l'app, et la choisir ne faisait rien.

Reste (LOT NATIF : change l'empreinte, donc à grouper avec le prochain build iOS) :
- [ ] ⚠️ **Sans clé Google Maps, ouvrir une carte fait PLANTER l'app**. Bloquant.
- [✓] **Notifications** (30/12, émulateur) : projet Firebase `nexa-508ba` (compte de Nexa), clé FCM V1 ajoutée dans EAS.
  Reçue app en arrière-plan et app fermée par le système ; l'appui ouvre la bonne conversation ; petite icône correcte.
  Test : `~/tools/nexa-tests/push-demo.js`. Reste à voir sur un vrai téléphone (son, téléphone verrouillé).
- [ ] Notifications, à améliorer : **pas de bouton « Répondre »** (affichée par le système et non par `expo-notifications`,
  piste à confirmer) ; dépliée, la photo de l'expéditeur s'affiche **en très grand** au lieu d'un petit avatar rond.
- [✓] **Sonnerie et écran d'appel, app fermée ou téléphone verrouillé** (30/12, émulateur) : module `modules/nexa-calls`, qui
  remplace `react-native-callkeep` sur Android. Vérifié : répondre, refuser (sans ouvrir l'app), renoncement de l'appelant,
  bandeau téléphone déverrouillé, vidéo, app tuée, écran éteint, micro pas encore autorisé.
- [?] Sur le Galaxy A10 : sonnerie réelle, voix dans les deux sens, appel de plus d'une minute écran éteint (l'appelant des
  essais était simulé), Android 9 (l'émulateur est en 16).
- [ ] Appel, finitions : écran bleu vide quelques secondes après un appel fini téléphone verrouillé ; bandeau avec l'initiale
  au lieu de la photo si elle tarde ; Google Play demande une déclaration pour `USE_FULL_SCREEN_INTENT`.
- [ ] `react-native-callkeep` reste dans le manifeste Android (service nommé « Wazo ») : l'exclure.
- [ ] Autorisations à trier avant Google Play : `CALL_PHONE`, `READ_PHONE_STATE`, `SYSTEM_ALERT_WINDOW`, `WRITE_CONTACTS`…
- [ ] Thème : trait noir sous les champs à bordure, curseur et boutons des alertes verts (couleurs par défaut de Google).
- [ ] La barre d'onglets remonte au-dessus du clavier pendant une recherche.
- [ ] Confort : ouvrir un PDF dans le lecteur du téléphone (`expo-intent-launcher`).
Premiers retours du Galaxy A10 (30/12) : appels audio et vidéo bons, notifications de messages reçues. Corrigé :
- [✓] **Barre d'onglets sans icônes** dans une version compilée (invisible en développement) : `tabIcon`, `app/(tabs)/_layout.tsx`.
- [x] **Plantages dans une conversation** (30/12, corrigé et VÉRIFIÉ sur le Galaxy A10, cause prouvée par le rapport de bug : 6 fois `API key not found`) :
  Google Maps sans clé arrête l'app dès qu'une carte s'affiche, donc dès qu'une bulle de position apparaît en remontant
  le fil. Remplacée par un dessin sur les quatre écrans à carte (`components/MapFallback.tsx`, `MAPS_AVAILABLE`).
  ⚠️ Passer `ANDROID_MAPS_KEY_READY` à `true` dans le MÊME build que la clé, jamais avant. Penser alors à `liteMode`
  pour les bulles (une vraie carte par bulle est très lourde sur un petit téléphone). ⚠️ Toute nouvelle carte doit
  passer par `MAPS_AVAILABLE`. Le flou du haut du fil, accusé d'abord, n'y était pour rien (le voile est gardé, plus léger).
- [ ] **Lenteur sur le Galaxy A10** (1,7 Go de mémoire) : le rapport montre des blocages de 0,5 à 1 s, surtout au lancement.
  À mesurer avec un câble de données avant de corriger quoi que ce soit.
- [ ] À l'ouverture sur un non-lu, le repère « 1 nouveau message » était caché sous la barre de saisie (émulateur, 30/12,
  une bulle de position). À revérifier, y compris sur iPhone.
  Compiler une version d'essai : `~/tools/nexa-tests/android-build.sh local|prod arm64-v8a|armeabi-v7a`.
- [✓] **Appel reçu sur l'iPhone du même compte et pas sur l'Android** : le serveur prévient les deux (`calls.service.ts`), et
  renvoie l'appel en cours quand l'app Android s'ouvre (`replayRingingCall`, `src/lib/socket.ts`).
Reste (JavaScript, mineur) :
- [ ] Scanner QR : l'image de la caméra dépasse sous le cadre (`ratio="1:1"` et cadre fixe essayés : sans effet ou image noire).
- [ ] Heure et batterie noires sur fond noir quand une feuille est ouverte (un `StatusBar` dans la feuille ne change rien).
- [ ] Après un appel réduit, le titre de l'écran reste sous l'heure jusqu'au premier toucher.
- [ ] Appel manqué pendant que l'onglet Appels est affiché : n'apparaît qu'en y revenant (à vérifier sur iOS aussi).
À voir sur un VRAI téléphone : voix et vidéo réelles, notifications, caméra et scan d'un QR, connexion Nexa Web, position
en arrière-plan, fluidité.

---

## 0. Avant de pouvoir tester quoi que ce soit

- [ ] Un appareil Android physique ou un émulateur (aucun n'a servi jusqu'ici).
- [ ] `npx expo prebuild -p android` puis `npm run android`. ⚠️ `android/` est **gitignoré** : il se régénère, aucune modification manuelle ne doit y être faite.
- [ ] Vérifier que `LOCAL_URL` (`lib/config.ts`) est joignable depuis l'appareil : l'émulateur Android n'atteint **pas** `localhost` de la machine (`10.0.2.2` pour l'émulateur, l'IP Wi-Fi pour un appareil réel).

---

## 1. Notifications push (chantier du 1er août 2026)

Le rendu iOS est validé sur iPhone. **Rien n'a été testé sur Android.**

- [?] **Réception des push** : jeton Expo, app en arrière-plan et app fermée. Le canal `default` est créé au démarrage (`lib/notifications.ts`) et déclaré dans le plugin `expo-notifications`.
- [?] **Petite icône (barre d'état)** : `assets/images/notification-icon.png` (silhouette blanche + alpha) et couleur `#1E40AF`, posées via le plugin. Sans elle, Android affiche l'icône de l'app pleine → **carré blanc**. À confirmer visuellement.
- [?] **Permission `POST_NOTIFICATIONS`** (Android 13+) : `requestPermissionsAsync()` est censé la demander à l'exécution. À vérifier sur une version récente.
- [?] **Deep link** : taper la notification doit ouvrir la conversation (`app/_layout.tsx`).
- [?] **Socket coupé en arrière-plan** (`AppState` → `pauseSocket`) : le correctif vaut pour les deux plateformes, mais le processus Android survit plus longtemps en arrière-plan — la fenêtre sans notification y était potentiellement bien plus large qu'iOS. À mesurer.
- [ ] **Tâche de fond d'accusé de réception** (`lib/deliveryReceipt.ts`, 6 août 2026) : sur iOS c'est l'extension de notification qui prévient le serveur qu'un message est arrivé ; Android n'a pas d'équivalent, d'où une tâche `expo-notifications` + TaskManager enregistrée au démarrage. **Jamais exécutée pour l'instant.** À vérifier : que la tâche se déclenche app en arrière-plan **et** app tuée ; que la charge utile arrive bien à l'endroit attendu (`extract()` sonde plusieurs emplacements, faute de garantie sur la forme) ; et que le serveur est joignable depuis l'appareil (`PUBLIC_URL` = IP Wi-Fi en dev, pas `localhost`).
- [✓] (30/12) **Credentials FCM dans EAS** : contrairement à iOS (clé APNs déjà créée lors des builds TestFlight), Android exige une clé **FCM V1** (compte de service Firebase) côté EAS, et vraisemblablement un `google-services.json` + `android.googleServicesFile` dans `app.json`. Aucun des deux n'existe aujourd'hui. Un projet Firebase existe déjà (il servait à `firebase-admin` avant la bascule sur Expo Push) : il faudra y **ajouter une app Android**.
- [ ] **Réponse directe depuis la notification** (22 sept. 2026) : l'action à champ de saisie est déclarée une seule fois pour les deux plateformes (`registerReplyCategory`, `lib/notifications.ts`), et `expo-notifications` la traduit en **`RemoteInput`** sur Android. Rien n'a été vérifié là-bas. À contrôler : que le champ apparaît bien sur la notification développée ; que le texte revient dans `response.userText` ; que l'application **ne passe pas au premier plan** (`opensAppToForeground: false`) ; et surtout **app tuée**, où Android — contrairement à iOS — relance souvent le processus pour délivrer l'action, ce qui pourrait couvrir gratuitement le cas qu'iOS perd. ⚠️ La notification doit porter le canal `messages` **et** la catégorie `message` ; sur Android la catégorie ne sert qu'à porter les actions, elle n'a pas le rôle système qu'elle a sur iOS.
- [ ] **Grande icône = photo de l'expéditeur** : elle s'affiche **à droite depuis Android 12** (changement de gabarit système), et à gauche seulement jusqu'à Android 11. Pour le rendu « conversation » façon WhatsApp — avatar à gauche, section *Conversations*, bulles — il faut `MessagingStyle` + shortcuts de conversation, **non exposés par `expo-notifications`** → module natif Kotlin à écrire. À chiffrer avant de s'engager.
- [ ] **Avatars par défaut** : sur iOS, l'extension **dessine** l'avatar manquant — l'initiale sur pastille pour une personne, deux silhouettes (`person.2.fill`) pour un groupe sans photo. Android n'a pas d'équivalent : sa grande icône vient d'une **URL**, donc sans photo il n'y a rien à afficher et l'icône de l'app reste. Deux voies possibles :
  - jeu de PNG statiques (A-Z + caractères turcs + `?` + un avatar de groupe) sur S3/CloudFront, l'URL se déduisant de l'initiale — zéro CPU, zéro dépendance, mais un upload à faire dans le bucket ;
  - route backend générant l'image à la volée — plus souple, mais ajoute une dépendance de rendu et une URL publique à configurer (pénible en dev, où l'IP change avec le Wi-Fi).
- [ ] **Messages de groupe — nom de l'expéditeur** : iOS affiche le groupe en titre, l'expéditeur en **sous-titre** et le message seul en corps ; l'extension reconstitue ça à partir de `senderName` / `messageBody` envoyés dans les données du push. Android n'a pas de sous-titre équivalent via `expo-notifications` : il reçoit le corps complet, **« Alice : salut »**, ce qui reste lisible mais met le nom sur la même ligne. `NotificationCompat` a bien `setSubText`, mais il n'est pas exposé — même piste que `MessagingStyle` ci-dessus (module natif).

---

## 2. Interface — ce qui rend différemment par nature

- [?] **`GlassSurface`** (barre de saisie du chat) : le flou n'est appliqué **que sur iOS**. Android reçoit une surface légèrement translucide, `expo-blur` y étant nettement plus coûteux et la barre étant redessinée à chaque frappe. À juger visuellement : si c'est trop plat, envisager une teinte plus marquée.
- [?] **`ProgressiveBlur`** (haut du fil de discussion, bas de l'aperçu de position) : plusieurs couches de flou masquées. Coût à surveiller sur un appareil d'entrée de gamme — prévoir de le désactiver sur Android si ça saccade au défilement ou à l'ouverture du clavier. Le profil du dégradé est calculé de la même façon sur les deux plateformes, mais Android n'empile que **3** couches contre 4 sur iOS (`ANDROID_LAYERS`) : la montée reste quasi linéaire, seuls les paliers sont un peu plus larges. À juger visuellement — si des marches se voient, monter à 4 avant de toucher à la courbe.
- [?] **Ombres** : Android ignore `shadowColor`/`shadowOpacity`/`shadowRadius` et n'utilise que `elevation`. Vérifier partout où une ombre porte le design : `BUBBLE_SHADOW`, `FLOATING_SHADOW`, `FAB_SHADOW`, `HEADER_SHADOW`.
- [ ] **Coins continus (`borderCurve`)** : `lib/radius.ts` pose `borderCurve: 'continuous'` sur les surfaces (bulles, en-tête de chat, drawers, tuiles, aperçus). C'est la superellipse d'iOS, celle qui évite le pincement aux tangentes d'un arc de cercle. **Android l'ignore silencieusement** et rend un arc ordinaire : les rayons sont identiques sur les deux plateformes, seule la finesse de la courbe manque. Aucun repli raisonnable — il faudrait redessiner chaque surface en SVG (`react-native-svg`, tracé de superellipse) et renoncer aux fonds NativeWind, pour un gain que personne ne verra sans comparer côte à côte. À trancher : accepter l'écart (recommandé) ou chiffrer le repli SVG sur les seules grandes surfaces (drawers, en-tête). Vérifier au passage qu'aucun coin ne paraît « dur » à côté des composants Material.
- [?] **Onglets natifs** (`expo-router/unstable-native-tabs`) : les icônes sont des **SF Symbols**, propres à iOS. Vérifier ce que rend la tab bar Android et prévoir des icônes de remplacement si nécessaire.
- [?] **Badges d'onglets** (demandes d'ami sur Contacts, messages non lus sur Discussion) : le point sans texte est documenté **Android uniquement** — c'est iOS qui impose d'afficher un nombre. Vérifier le rendu Android des deux, et le comportement au-delà de 99 (`99+`). Le compteur lui-même est du JS partagé (`lib/friendRequests.ts`, `lib/unreadMessages.ts`), donc identique sur les deux plateformes.
- [ ] **Pastille de l'icône de l'app** : `setBadgeCountAsync` n'est appliqué par Android que si le **launcher** le prend en charge (Samsung One UI, Nova… l'AOSP ne l'affiche pas), et le champ `badge` du push est **iOS uniquement** — sur Android la pastille ne bougera donc pas app fermée. Vérifier ce que donne le launcher de test ; si le besoin est réel, passer par un compteur de notifications actives (`setNotificationChannelAsync` + `showBadge`) plutôt que par un nombre.
- [?] **Edge-to-edge** (`edgeToEdgeEnabled: true`) : contrôler que rien ne passe sous la barre de statut ni sous la barre de navigation gestuelle, en particulier le FAB (`FAB_BOTTOM = 96`, calé sur la tab bar iOS) et la barre de saisie du chat.
- [?] **Retour prédictif** désactivé (`predictiveBackGestureEnabled: false`) : décider si on le réactive, et vérifier que le geste retour ferme bien les `BottomSheet`, modales et visionneuses plein écran.
- [?] **Icône** (23/12) : `assets/images/android/` — logo blanc sur le dégradé d'iOS, sans le slogan (illisible à cette taille), plus une version monochrome pour les icônes à thème (Android 13+). Rendu contrôlé sur les fichiers du prebuild avec masques rond, Samsung et carré ; reste à voir sur un vrai téléphone.
- [?] **Splash** : `splash-icon-white.png` (nouvelles courbes depuis le 23/12), partagé avec iOS. À voir sur un vrai téléphone.
- [?] **Mode sombre** : piloté par NativeWind, censé être identique. À parcourir écran par écran.
- [?] **Recul de l'écran sous les drawers** (`lib/sheetRecede.ts`) : à l'ouverture d'une feuille, l'écran du dessous rétrécit et ses coins s'arrondissent, sur fond noir. Le code est commun aux deux plateformes (transformation Reanimated), mais le `Modal` de React Native est une **fenêtre Dialog distincte** sur Android : à confirmer que l'activité derrière reste bien visible et transformée, et que le noir découvert autour ne laisse pas passer la barre de navigation gestuelle. Vérifier aussi que la barre d'onglets recule avec le reste.
- [?] **Gestes de glissement sur la liste des conversations** (`ReanimatedSwipeable`) : vérifier qu'ils ne rentrent pas en concurrence avec le **geste retour** d'Android (bord gauche de l'écran) — c'est exactement la zone où l'on démarre le glissement « Non lu / Épingler ». Si le retour l'emporte, réduire la zone d'activation ou n'ouvrir qu'à partir d'un seuil plus large.
- [?] **Clavier** : `react-native-keyboard-controller` se comporte différemment selon `windowSoftInputMode`. Vérifier la barre de saisie du chat et les modales de saisie.
- [?] **`maintainVisibleContentPosition`** (chargement de l'historique vers le haut, `app/chat/[id].tsx`) : supporté sur Android depuis RN 0.72 — le projet est en 0.81 — mais son comportement y a longtemps été plus irrégulier que sur iOS. Vérifier en remontant un long fil : la position ne doit pas sauter quand une page s'insère en tête. Surveiller aussi l'interaction avec la fenêtre de suivi du bas (`FOLLOW_WINDOW_MS` / `OPEN_FOLLOW_WINDOW_MS`), les deux agissant sur l'offset de la même liste. En cas de saut, replier sur une compensation manuelle (mesurer la hauteur du contenu avant/après insertion, puis `scrollToOffset`).

---

## 3. Modules natifs à valider un par un

- [?] **expo-camera** (`StoryCamera`) : le zoom continu et la bascule vers l'ultra grand angle reposent sur `getAvailableLensesAsync()`, dont le comportement diffère (et manque souvent) sur Android. Prévoir un repli propre : zoom numérique seul, sans sélecteur 0,5×.
- [?] **react-native-video-trim** (rognage des vidéos de story) : vérifier que `enablePreciseTrimming` donne le même résultat.
- [?] **expo-audio** : le routage audio. `enterPlaybackMode()` pose `shouldRouteThroughEarpiece: false` pour Android, à confirmer après un enregistrement vocal.
- [?] **Répondre depuis une notification, app en arrière-plan** (26/09). Sur iOS, l'app était gelée ~100 ms après l'action, avant d'avoir lu la réponse du serveur : le message partait, mais l'app affichait « Message non envoyé » (prouvé par les `499 client has closed the request` des logs Railway). Corrigé côté iOS par `beginBackgroundTask` (module local `modules/background-time`). **Sur Android, le module ne fait rien** : Android ne suspend pas l'app de la même façon, mais depuis Android 11 il **gèle les processus en arrière-plan mis en cache** (« cached apps freezer »), donc le même symptôme reste possible. À tester : répondre depuis une notification, app en arrière-plan, contre Railway (pas le backend local, trop rapide pour révéler le problème). S'il se reproduit, la protection se fait dans `BackgroundTimeModule.kt` (tâche WorkManager « expedited » ou service de premier plan court), sans toucher au JavaScript.
- [?] **Décrocher depuis la bulle d'appel** (25/09) : `answerNativeCall` (`lib/callKit.ts`) appelle `RNCallKeep.answerIncomingCall`, qui doit renvoyer l'événement `answerCall`. Vérifié par la lecture du code sur iOS (CallKit) ; sur Android, ConnectionService peut se comporter autrement — vérifier que la sonnerie s'arrête et que l'appel démarre.
- [?] **Bandeau d'appel réduit** (`CallBanner`) : il occupe la barre d'état, dont la hauteur et la transparence diffèrent sur Android (edge-to-edge). Vérifier qu'il n'est ni masqué ni doublé.
- [?] **expo-audio pendant un appel** (24/09) : le correctif du son à sens unique (`keepAudioSessionActive` sur la tonalité et la sonnerie, `lib/callSounds.ts`) est une option **iOS seulement**. Sur Android, `expo-audio` gère le *focus audio* et non une session : vérifier qu'après le décroché les deux personnes s'entendent, dans les deux sens d'appel, et que les sons de messages reviennent après un appel.
- [?] **Enregistrement vocal** : `metering` (niveaux de l'onde) n'est pas garanti sur toutes les versions d'Android — le tracé peut rester plat.
- [?] **expo-contacts** : lecture du carnet et normalisation des numéros, permission runtime.
- [?] **expo-sms** : l'invitation SMS pré-remplie.
- [✓] **Partage de documents** : `expo-sharing` (et non `Share` de React Native, qui n'accepte pas d'URL `file://` sur Android) + type MIME explicite, requis pour que la feuille de partage propose des applications. Corrigé le 31 juillet, **non vérifié sur appareil**.
- [?] **`DocumentViewer`** (`react-native-webview`) : Android ne rend pas les PDF nativement dans une WebView — l'écran de repli « télécharger » sera probablement la norme. À confirmer, et à ajuster si le repli s'affiche trop souvent.
- [?] **QR** : `QrScanner` (expo-camera) et le rendu de `QrCode` (pur JS, devrait être identique).
- [?] **expo-media-library** : enregistrement dans la galerie + permissions (scopées différemment depuis Android 10).

---

## 4. Cartes (localisation, Mois 3)

- [ ] **Clé API Google Maps obligatoire** : `react-native-maps` utilise Apple Maps sur iOS (aucune clé), mais **Google Maps sur Android**. Sans clé, l'app **PLANTE** à l'ouverture de la carte (constaté le 29/12). La clé se crée sur un compte Google Cloud (côté client), avec l'API « Maps SDK for Android » activée, puis se déclare dans `app.json` sous `android.config.googleMaps.apiKey`. ⚠️ Ne pas l'écrire en dur dans le dépôt : passer par une variable d'environnement EAS, la règle du projet valant aussi ici (cf. `GIPHY_API_KEY`, déjà commitée par erreur).
- [ ] Restreindre la clé côté Google Cloud (empreinte SHA-1 du certificat de release + nom de paquet), sinon elle est utilisable par n'importe qui une fois l'APK distribué.
- [?] Vérifier le rendu de l'aperçu de position dans une bulle : sur Android, une `MapView` non interactive dans une liste peut être coûteuse — `liteMode` existe précisément pour ce cas et n'a pas d'équivalent iOS.
- [?] **Flou dégradé posé SUR la carte** (bande d'infos de l'aperçu de position) : `expo-blur` y utilise `dimezisBlurView`, dont le rendu au-dessus d'une **vue native** comme une carte n'est pas garanti — il peut ne rien flouter, voire afficher un rectangle opaque. Si c'est le cas, replier sur un dégradé translucide (`LinearGradient` du transparent vers la couleur de fond), visuellement proche et sans coût.

## 5. Build et distribution

- [ ] Premier build EAS Android (`preview` produit un APK, pratique pour tester sans le Play Store).
- [ ] Keystore de release (généré et conservé par EAS).
- [ ] Compte Google Play Console (frais unique 25 $) + fiche du magasin.
- [ ] `eas submit` Android : la section `submit.production` d'`eas.json` est vide.
- [ ] Politique de confidentialité en ligne : Google Play l'exige, et `PRIVACY_URL` est encore un placeholder (`lib/config.ts`).
- [ ] Déclaration de collecte de données (Data Safety) : contacts, numéro de téléphone, photos, notifications.

---

## 6. Rappels

- Ne jamais livrer un chemin de code dégradé sur Android en se justifiant par « le développement se fait sur iOS ». Si une différence de plateforme est inévitable, la traiter explicitement **dans les deux branches** et le dire.
- Toute fonctionnalité livrée doit s'accompagner de son résultat **iOS et Android** — ou de la mention explicite qu'il n'y a aucune différence.

## Appel annulé avant le décroché (21/10/2026)

Sur iOS, un push VoIP de fin (`event: 'ended'`) ferme l'écran d'appel système quand l'appelant raccroche avant le décroché. **Android** (30/12) : même principe, signal de données `call_stop` traité par `modules/nexa-calls`.

## Son des notifications au choix (21/10/2026)

Android : un canal par son (`messages_<son>`), créé au moment du choix, les anciens supprimés ; `messages` (son par défaut) reste toujours. **Non vérifié sur Android.** À contrôler : le son choisi s'applique, et la liste des catégories dans les réglages système de l'app reste propre.
