// URL du backend.
// - En développement (Metro, `__DEV__` = true) → backend local sur ta machine.
// - Dans un build release / EAS (`__DEV__` = false) → backend en ligne.
// Plus besoin de switcher l'IP à la main : le bon backend est choisi automatiquement.
//
// ⚠️ En dev local, mets ici ton IP locale (elle change selon le réseau Wi-Fi).
const LOCAL_URL = "http://192.168.1.3:3000";
// ⚠️ Notre adresse, jamais celle de l'hébergeur : changer d'hébergeur ne demande alors aucune mise à jour de l'app.
const CLOUD_URL = "https://api.nexatalk.io";

export const BASE_URL = __DEV__ ? LOCAL_URL : CLOUD_URL;

// Politique de confidentialité — affichée au consentement à l'inscription.
// Page du site vitrine (dépôt nexa-site), qui choisit la langue d'après celle du téléphone.
export const PRIVACY_URL = "https://nexatalk.io/privacy";
// Version de la politique acceptée (envoyée au backend pour tracer le consentement).
// Incrémenter à chaque révision du texte légal.
export const PRIVACY_POLICY_VERSION = "1.1";
// Conditions d'utilisation, acceptées en même temps (et même règle de version).
export const TERMS_URL = "https://nexatalk.io/terms";
export const TERMS_VERSION = "1.0";

// GIFs — la clé Giphy a été DÉPLACÉE côté serveur (variable d'environnement
// `GIPHY_API_KEY` du backend, proxy `GET /giphy`). Elle n'a plus rien à faire ici :
// écrite en dur, elle partait dans le bundle et ne pouvait pas être révoquée sans
// publier une nouvelle version de l'application. Ne pas la réintroduire.

// Lien d'invitation envoyé par SMS aux contacts qui n'ont pas encore Nexa.
// Page d'invitation du site vitrine : « bientôt disponible » aujourd'hui, et c'est ELLE qui
// renverra vers l'App Store ou Google Play à la sortie — ce lien n'aura pas à changer.
export const INVITE_URL = "https://nexatalk.io/get";
