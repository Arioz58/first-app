import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../components/Icon';
import { apiRequest } from '../lib/api';
import { monthName } from '../lib/points';
import { ROUND } from '../lib/radius';
import { forgetDeletedAccount } from '../lib/signOut';
import { useThemeColors } from '../lib/theme';

type PendingReward = { month: string; amountCents: number; currency: string };

/**
 * SUPPRESSION DU COMPTE (27/12) — exigée par l'App Store et Google Play, depuis l'app.
 *
 * L'écran dit ce qui part, ce qui RESTE (les messages déjà envoyés, chez les autres), et ce qu'on
 * perd si une récompense n'est pas encore versée. Le geste étant sans retour, il faut ressaisir
 * son numéro puis confirmer. Le serveur vérifie le numéro lui aussi.
 */
export default function DeleteAccountScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const c = useThemeColors();
  const [phone, setPhone] = useState<string | null>(null);
  const [rewards, setRewards] = useState<PendingReward[]>([]);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  /**
   * ⚠️ Les deux réponses sont exigées avant de proposer quoi que ce soit : confirmer sans savoir
   * qu'une récompense sera perdue serait une mauvaise surprise irréversible.
   */
  const load = () => {
    setFailed(false);
    Promise.all([
      apiRequest<{ phone: string }>('/users/me'),
      apiRequest<{ pendingRewards: PendingReward[] }>('/users/me/deletion'),
    ])
      .then(([me, info]) => {
        setRewards(info.pendingRewards);
        setPhone(me.phone);
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  /** Le numéro ressaisi, avec ou sans indicatif, espaces compris, est-il celui du compte ? */
  const matches = (() => {
    if (!phone || !typed.trim()) return false;
    const mine = parsePhoneNumberFromString(phone);
    if (!mine) return typed.replace(/\s/g, '') === phone;
    const other = parsePhoneNumberFromString(typed, {
      defaultCallingCode: mine.countryCallingCode as string,
    });
    return other?.number === mine.number;
  })();

  const remove = async () => {
    setDeleting(true);
    try {
      await apiRequest('/users/me/delete', { method: 'POST', body: { phone: phone! } });
    } catch {
      setDeleting(false);
      Alert.alert(t('error'), t('delete_account.error'));
      return;
    }
    await forgetDeletedAccount();
    router.replace('/(auth)/welcome');
    Alert.alert('', t('delete_account.done'));
  };

  const confirm = () =>
    Alert.alert(t('delete_account.confirm_title'), t('delete_account.confirm_body'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('delete_account.confirm_action'), style: 'destructive', onPress: remove },
    ]);

  const line = (icon: IconName, text: string, color: string) => (
    <View key={text} className="flex-row items-start mb-3">
      <Icon name={icon} size={20} color={color} style={{ marginTop: 1 }} />
      <Text className="flex-1 ml-3 text-base text-gray-700 dark:text-zinc-300">{text}</Text>
    </View>
  );

  const amount = (r: PendingReward) =>
    new Intl.NumberFormat(i18n.language, {
      style: 'currency',
      currency: r.currency,
      maximumFractionDigits: r.amountCents % 100 ? 2 : 0,
    }).format(r.amountCents / 100);

  return (
    <SafeAreaView className="flex-1 bg-gray-50 dark:bg-zinc-950">
      <View className="flex-row items-center px-3 py-2">
        <TouchableOpacity onPress={() => router.back()} disabled={deleting} className="p-1">
          <Icon name="arrow-back" size={24} color={c.nexa} />
        </TouchableOpacity>
        <Text className="ml-2 text-xl font-bold text-gray-900 dark:text-zinc-100">
          {t('delete_account.title')}
        </Text>
      </View>

      {!phone ? (
        <View className="flex-1 items-center justify-center px-8">
          {failed ? (
            <>
              <Text className="text-center text-base text-gray-600 dark:text-zinc-300">
                {t('profile_error.message')}
              </Text>
              <TouchableOpacity onPress={load} className="mt-4 rounded-full bg-nexa px-6 py-3">
                <Text className="font-semibold text-white">{t('profile_error.retry')}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <ActivityIndicator size="large" color={c.nexa} />
          )}
        </View>
      ) : (
        <KeyboardAwareScrollView
          bottomOffset={90}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        >
          <Text className="text-base text-gray-600 dark:text-zinc-300 mb-4 px-1">
            {t('delete_account.intro')}
          </Text>

          {rewards.map((r) => (
            <View
              key={r.month}
              style={ROUND.bubble}
              className="flex-row items-start bg-amber-50 dark:bg-amber-950 p-4 mb-4"
            >
              <Icon name="alert-circle" size={22} color="#D97706" />
              <Text className="flex-1 ml-3 text-base text-amber-900 dark:text-amber-200">
                {t('delete_account.reward_warning', {
                  amount: amount(r),
                  month: monthName(r.month, i18n.language),
                })}
              </Text>
            </View>
          ))}

          <View style={ROUND.bubble} className="bg-white dark:bg-zinc-900 px-4 pt-4 pb-1 mb-4">
            <Text className="text-base font-semibold text-gray-900 dark:text-zinc-100 mb-3">
              {t('delete_account.erased_title')}
            </Text>
            {['erased_profile', 'erased_social', 'erased_points', 'erased_devices'].map((k) =>
              line('close-circle', t(`delete_account.${k}`), '#EF4444'),
            )}
          </View>

          <View style={ROUND.bubble} className="bg-white dark:bg-zinc-900 px-4 pt-4 pb-1 mb-6">
            <Text className="text-base font-semibold text-gray-900 dark:text-zinc-100 mb-3">
              {t('delete_account.kept_title')}
            </Text>
            {line('chatbubble-ellipses-outline', t('delete_account.kept_messages'), c.muted)}
            {line('shield-checkmark-outline', t('delete_account.kept_hash'), c.muted)}
          </View>

          <Text className="text-base text-gray-700 dark:text-zinc-300 mb-2 px-1">
            {t('delete_account.type_phone')}
          </Text>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            editable={!deleting}
            keyboardType="phone-pad"
            // Pas de remplissage automatique : ressaisir le numéro est justement la vérification.
            autoComplete="off"
            textContentType="none"
            placeholder={t('delete_account.phone_placeholder')}
            placeholderTextColor={c.faint}
            style={ROUND.inner}
            className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-700 px-4 py-3.5 text-lg text-gray-900 dark:text-zinc-100"
          />
          <TouchableOpacity
            onPress={confirm}
            disabled={!matches || deleting}
            style={{ opacity: matches && !deleting ? 1 : 0.4 }}
            className="mt-4 rounded-full bg-red-500 py-4 items-center"
          >
            {deleting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text className="text-white font-semibold text-lg">{t('delete_account.button')}</Text>
            )}
          </TouchableOpacity>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}
