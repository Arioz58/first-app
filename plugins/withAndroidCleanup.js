const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidManifest,
  withAndroidStyles,
  withDangerousMod,
} = require('expo/config-plugins');

/**
 * Android : couleurs de Nexa à la place de celles de Google, et services inutiles retirés.
 * (Les autorisations retirées sont dans `android.blockedPermissions`, `app.json`.)
 *
 * ⚠️ À déclarer AVANT `@config-plugins/react-native-callkeep` dans `app.json` : le dernier déclaré
 * s'exécute en premier, et on retire ici les services qu'il ajoute. `callkeep` ne sert qu'à iOS,
 * son code Android est écarté par `react-native.config.js`.
 */
const CALLKEEP = 'io.wazo.callkeep.';
// Partage d'écran d'Agora, jamais utilisé : Google Play demanderait de le justifier.
const SCREEN_SHARE = 'io.agora.rtc2.extensions.MediaProjectionMgr$LocalScreenSharingService';

const withServices = (config) =>
  withAndroidManifest(config, (config) => {
    AndroidConfig.Manifest.ensureToolsAvailable(config.modResults);
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    app.service = (app.service ?? []).filter(({ $ }) => !$['android:name'].startsWith(CALLKEEP) && $['android:name'] !== SCREEN_SHARE);
    app.service.push({ $: { 'android:name': SCREEN_SHARE, 'tools:node': 'remove' } });
    return config;
  });

const color = (name, value) => (config) => {
  config.modResults = AndroidConfig.Colors.assignColorValue(config.modResults, { name, value });
  return config;
};

// Curseur, sélection de texte et boutons des alertes : vert par défaut.
const withColors = (config) => {
  config = withAndroidColors(config, color('nexaAccent', '#1E40AF'));
  config = withAndroidColorsNight(config, color('nexaAccent', '#3B82F6'));
  config = withAndroidColors(config, color('colorPrimary', '#1E40AF'));
  return withAndroidStyles(config, (config) => {
    const parent = AndroidConfig.Styles.getAppThemeGroup();
    const set = (name, value) => {
      config.modResults = AndroidConfig.Styles.assignStylesValue(config.modResults, { add: true, parent, name, value });
    };
    set('colorAccent', '@color/nexaAccent');
    set('android:editTextBackground', '@drawable/nexa_edit_text');
    return config;
  });
};

/**
 * Champ de saisie sans le trait d'Android. ⚠️ Même image que l'original, rendue transparente :
 * elle fixe aussi les marges intérieures de tous les champs, un fond vide les aurait tassés.
 */
const EDIT_TEXT = `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android"
  android:insetLeft="@dimen/abc_edit_text_inset_horizontal_material"
  android:insetRight="@dimen/abc_edit_text_inset_horizontal_material"
  android:insetTop="@dimen/abc_edit_text_inset_top_material"
  android:insetBottom="@dimen/abc_edit_text_inset_bottom_material">
  <nine-patch android:src="@drawable/abc_textfield_default_mtrl_alpha" android:tint="@android:color/transparent" />
</inset>
`;
const withEditText = (config) =>
  withDangerousMod(config, [
    'android',
    (config) => {
      const dir = path.join(config.modRequest.platformProjectRoot, 'app/src/main/res/drawable');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'nexa_edit_text.xml'), EDIT_TEXT);
      return config;
    },
  ]);

module.exports = (config) => withEditText(withColors(withServices(config)));
