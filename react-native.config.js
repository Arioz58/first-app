// `react-native-callkeep` ne sert qu'à iOS (CallKit). Sur Android, `modules/nexa-calls` le remplace.
module.exports = {
  dependencies: { 'react-native-callkeep': { platforms: { android: null } } },
};
