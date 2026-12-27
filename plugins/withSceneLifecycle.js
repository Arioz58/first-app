const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

/**
 * UIScene : ce qui permet à l'app de se LANCER quand elle est compilée avec Xcode 27.
 *
 * ⚠️ POURQUOI CE PLUGIN EXISTE. iOS 27 refuse de lancer une app liée au SDK 27 qui n'a pas adopté
 * UIScene : elle se compile, s'installe, puis meurt au démarrage avant le JavaScript
 * (`UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`). Ni React Native ni Expo ne
 * l'adoptent pour nous. Le code vit dans `Info.plist` et `AppDelegate.swift`, que
 * `expo prebuild --clean` régénère : d'où un plugin, comme `withVoipPush`.
 *
 * ⚠️ React Native reste démarré dans `didFinishLaunching`, et la scène ne fait qu'ACCUEILLIR la
 * fenêtre déjà créée. Le démarrer depuis la scène, comme dans les exemples courants, casserait
 * l'appel reçu téléphone verrouillé : iOS réveille alors l'app sans connecter aucune scène.
 *
 * ⚠️ Avec UIScene, iOS n'appelle PLUS les méthodes de l'AppDelegate pour les liens et activités
 * (c'est relayé ici), ni `applicationDidBecomeActive` et ses semblables. Un module natif qui
 * compterait sur ces dernières ne serait pas prévenu ; aucun au 27/12/2026 (les notifications
 * `UIApplication.didBecomeActive…`, qu'utilise React Native, sont toujours émises).
 */

const MARKER = 'class SceneDelegate: UIResponder, UIWindowSceneDelegate';

const SCENE_DELEGATE = `
// MARK: - UIScene (injecté par plugins/withSceneLifecycle.js, ne pas éditer ici)

${MARKER} {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate,
          let appWindow = app.window else { return }
    // La fenêtre où React Native a déjà démarré (voir AppDelegate).
    appWindow.windowScene = windowScene
    appWindow.frame = windowScene.coordinateSpace.bounds
    window = appWindow
    appWindow.makeKeyAndVisible()

    // Lien ou activité qui a OUVERT l'app.
    self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    for activity in connectionOptions.userActivities {
      self.scene(scene, continue: activity)
    }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in URLContexts {
      _ = app.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = app.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}
`;

const withSceneDelegate = (config) =>
  withAppDelegate(config, (config) => {
    const { contents, language } = config.modResults;
    if (contents.includes(MARKER)) return config;
    // Mieux vaut casser le prebuild que livrer une app qui s'ouvre sur un écran noir.
    if (language !== 'swift' || !contents.includes('var window: UIWindow?') || !contents.includes('factory.startReactNative(')) {
      throw new Error("withSceneLifecycle : structure d'AppDelegate inattendue");
    }
    config.modResults.contents = contents + SCENE_DELEGATE;
    return config;
  });

const withSceneManifest = (config) =>
  withInfoPlist(config, (config) => {
    config.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return config;
  });

module.exports = (config) => withSceneManifest(withSceneDelegate(config));
