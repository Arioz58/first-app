import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../components/Icon';
import { TERMS_URL } from '../lib/config';
import { COUNTRIES } from '../lib/countries';
import { fetchMyPoints, flagOf, type MyPoints } from '../lib/points';
import { useThemeColors } from '../lib/theme';

/**
 * RÈGLEMENT de Nexa Points (02/01/2027). L'App Store exige qu'il soit dans l'app et qu'il dise
 * qu'Apple n'y est pour rien. Les chiffres viennent du serveur : ils se règlent dans le tableau de
 * bord. ⚠️ Même contenu que la section 5 des conditions d'utilisation du site (`nexa-site`).
 */
export default function PointsRulesScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const c = useThemeColors();
  const [rules, setRules] = useState<MyPoints['rules'] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetchMyPoints()
      .then((me) => setRules(me.rules))
      .catch(() => setError(true));
  }, []);

  const money = (cents: number) =>
    new Intl.NumberFormat(i18n.language, {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);

  const sections = rules
    ? (t('points_rules.sections', {
        returnObjects: true,
        login: rules.daily_login,
        profile: rules.profile_complete,
        referral: rules.referral_sponsor,
        days: rules.referralActiveDays,
        window: rules.referralWindowDays ?? 30,
        cap: rules.dailyCap,
      }) as { title: string; body: string; rewards?: boolean }[])
    : [];

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-zinc-950">
      <View className="flex-row items-center px-4 py-3 border-b border-gray-100 dark:border-zinc-800">
        <TouchableOpacity onPress={() => router.back()} className="mr-3" accessibilityLabel={t('camera.back')}>
          <Icon name="arrow-back" size={24} color={c.nexa} />
        </TouchableOpacity>
        <Text className="text-xl font-semibold text-gray-900 dark:text-zinc-100">{t('points_rules.title')}</Text>
      </View>

      {!rules ? (
        <View className="flex-1 items-center justify-center px-10">
          {error ? (
            <Text className="text-gray-500 dark:text-zinc-400 text-center">{t('community.join_failed')}</Text>
          ) : (
            <ActivityIndicator color={c.nexa} />
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 48 }}>
          {sections.map((s) => (
            <View key={s.title} className="mb-6">
              <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100">{s.title}</Text>
              <Text className="text-base text-gray-700 dark:text-zinc-300 mt-1 leading-6">{s.body}</Text>
              {s.rewards &&
                rules.rewards?.map((r) => (
                  <Text key={r.countryCode} className="text-base font-semibold text-gray-900 dark:text-zinc-100 mt-2">
                    {flagOf(r.countryCode)}{' '}
                    {t('points_rules.reward_line', {
                      country: COUNTRIES.find((x) => x.code === r.countryCode)?.name ?? r.countryCode,
                      count: r.winners,
                      amount: money(r.amountCents),
                    })}
                  </Text>
                ))}
            </View>
          ))}
          <TouchableOpacity onPress={() => Linking.openURL(TERMS_URL)} accessibilityRole="link">
            <Text className="text-base font-semibold text-nexa dark:text-blue-400">{t('points_rules.terms')}</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
