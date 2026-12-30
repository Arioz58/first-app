import 'expo-router/entry';
import { AppRegistry, Platform } from 'react-native';

// « Répondre » depuis une notification Android, app fermée : le système démarre ce fichier SANS
// interface, donc sans charger aucun écran. La tâche doit être déclarée ici, pas dans `app/`.
if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask('NexaReply', () => require('./lib/backgroundReply').default);
}
