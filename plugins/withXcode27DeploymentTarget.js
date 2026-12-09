const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Xcode 27 : remonte la version iOS minimale des pods qui déclarent encore iOS 9 à 12.
 *
 * ⚠️ POURQUOI CE PLUGIN EXISTE. Xcode 27 refuse de compiler toute cible dont la version
 * minimale est inférieure à iOS 15. Plusieurs pods (SDWebImage, ReachabilitySwift,
 * react-native-maps) déclarent encore 9.0, 11.0 ou 12.0 pour leurs bundles de ressources,
 * et le build échoue. Le correctif vit dans le `post_install` du `Podfile`, un fichier que
 * `expo prebuild --clean` RÉGÉNÈRE (et ce prebuild est obligatoire chez nous, voir
 * `@bacons/apple-targets`). Écrit à la main, il disparaissait au prebuild suivant : le
 * plugin le réinjecte à chaque génération.
 *
 * Sans effet sur une version d'Xcode plus ancienne : on ne fait que remonter des cibles à
 * la version minimale que le projet impose déjà (`ios.deploymentTarget`, 15.1 par défaut).
 */

const MARKER = '# nexa:xcode27-deployment-target';

const SNIPPET = `
    ${MARKER}
    # Xcode 27 refuse toute cible sous iOS 15 : certains pods (SDWebImage,
    # ReachabilitySwift, react-native-maps) déclarent encore 9.0 / 11.0 / 12.0
    # pour leurs bundles de ressources. On les remonte au minimum du projet.
    # (Injecté par plugins/withXcode27DeploymentTarget.js — ne pas éditer ici.)
    min_target = podfile_properties['ios.deploymentTarget'] || '15.1'
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_config|
        current = build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current.nil? || Gem::Version.new(current) < Gem::Version.new(min_target)
          build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_target
        end
      end
    end
`;

// Fin de l'appel `react_native_post_install(...)` dans le Podfile généré par Expo.
const ANCHOR = /(\n(\s*)react_native_post_install\([\s\S]*?\n\2\)\n)/;

module.exports = function withXcode27DeploymentTarget(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const podfile = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
      let contents = fs.readFileSync(podfile, 'utf8');
      if (contents.includes(MARKER)) return cfg;
      if (!ANCHOR.test(contents)) {
        // Mieux vaut casser le prebuild que livrer un projet qui ne compile plus sous Xcode 27
        // sans que personne ne sache pourquoi.
        throw new Error(
          '[withXcode27DeploymentTarget] appel react_native_post_install introuvable dans le Podfile',
        );
      }
      contents = contents.replace(ANCHOR, `$1${SNIPPET}`);
      fs.writeFileSync(podfile, contents);
      return cfg;
    },
  ]);
};
