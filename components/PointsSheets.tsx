import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Share, Text, TextInput, TouchableOpacity, View } from 'react-native';
import BottomSheet from './BottomSheet';
import { Icon } from './Icon';
import { INVITE_URL } from '../lib/config';
import { applyReferralCode, fetchMyPoints, type MyPoints } from '../lib/points';
import { useThemeColors } from '../lib/theme';

/**
 * Tiroirs Nexa Points (refonte du 12/12) : la page Classement ne montre plus que le classement,
 * le reste s'ouvre à la demande.
 * - `HowToEarnSheet` : le barème (ⓘ de la page Classement) ;
 * - `ReferralSheet` : code, partage, filleuls, saisie d'un code (bandeau « Invite un ami ») ;
 * - `MyPointsSheet` : total, gain du jour, barème et parrainage (compteur « Points » du profil).
 */

function SheetTitle({ children }: { children: string }) {
  return <Text className="text-xl font-bold text-gray-900 dark:text-zinc-100 px-5 pb-3">{children}</Text>;
}

/** Barème : une ligne par façon de gagner, puis le plafond quotidien. */
export function RulesList({ me }: { me: MyPoints }) {
  const { t } = useTranslation();
  const rows: { icon: string; label: string; points: number }[] = [
    { icon: 'time-outline', label: t('community.rule_login'), points: me.rules.daily_login },
    { icon: 'person-circle-outline', label: t('community.rule_profile'), points: me.rules.profile_complete },
    {
      icon: 'person-add',
      label: t('community.rule_referral', { days: me.rules.referralActiveDays }),
      points: me.rules.referral_sponsor,
    },
  ];
  return (
    <View>
      <View className="bg-gray-50 dark:bg-zinc-800 rounded-2xl mx-4" style={{ borderCurve: 'continuous' }}>
        {rows.map((r, i) => (
          <RuleRow key={r.icon} {...r} last={i === rows.length - 1} />
        ))}
      </View>
      <Text className="text-xs text-gray-500 dark:text-zinc-400 mt-2 px-5">
        {t('community.cap_hint', { cap: me.rules.dailyCap })}
      </Text>
    </View>
  );
}

function RuleRow({ icon, label, points, last }: { icon: string; label: string; points: number; last?: boolean }) {
  const c = useThemeColors();
  return (
    <View className={`flex-row items-center px-4 py-3 ${last ? '' : 'border-b border-gray-100 dark:border-zinc-700'}`}>
      <Icon name={icon as any} size={20} color={c.nexa} />
      <Text className="flex-1 ml-3 text-base text-gray-800 dark:text-zinc-200">{label}</Text>
      <Text className="text-base font-bold text-nexa dark:text-blue-400">+{points}</Text>
    </View>
  );
}

/** Vers le règlement complet. `onPress` ferme le tiroir : l'écran s'ouvrirait derrière lui. */
export function RulesLink({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <TouchableOpacity
      accessibilityRole="link"
      className="px-5 pt-4"
      onPress={() => {
        onPress();
        router.push('/points-rules' as any);
      }}
    >
      <Text className="text-sm font-semibold text-nexa dark:text-blue-400">{t('points_rules.see')}</Text>
    </TouchableOpacity>
  );
}

/** Parrainage : mon code (copier / partager), mes filleuls, et le code d'un ami si je n'en ai pas. */
export function ReferralBlock({ me, onChanged }: { me: MyPoints; onChanged: () => void }) {
  const { t } = useTranslation();
  const c = useThemeColors();
  const [codeOpen, setCodeOpen] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);

  const copy = async () => {
    await Clipboard.setStringAsync(me.referralCode);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    Alert.alert(t('community.code_copied'));
  };
  const share = () => {
    Share.share({ message: t('community.share_message', { code: me.referralCode, link: INVITE_URL }) }).catch(
      () => {},
    );
  };
  const submit = async () => {
    const code = codeInput.trim();
    if (code.length < 4) return;
    setBusy(true);
    try {
      await applyReferralCode(code);
      setCodeOpen(false);
      setCodeInput('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onChanged();
    } catch (e) {
      const msg = (e as Error).message;
      Alert.alert(
        t(
          msg === 'ALREADY_REFERRED'
            ? 'community.code_already'
            : msg === 'TOO_LATE'
              ? 'community.code_too_late'
              : msg === 'INVALID_CODE'
                ? 'community.code_invalid'
                : 'community.join_failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="px-4">
      <View className="bg-gray-50 dark:bg-zinc-800 rounded-2xl p-4" style={{ borderCurve: 'continuous' }}>
        <Text className="text-sm text-gray-500 dark:text-zinc-400">
          {t('community.referral_hint', { points: me.rules.referral_sponsor, days: me.rules.referralActiveDays })}
        </Text>
        <View className="flex-row items-center mt-3">
          <Text selectable className="flex-1 text-3xl font-bold tracking-widest text-nexa dark:text-blue-400">
            {me.referralCode}
          </Text>
          <TouchableOpacity onPress={copy} className="p-2.5 rounded-full bg-blue-50 dark:bg-blue-950 mr-2">
            <Icon name="copy-outline" size={20} color={c.nexa} />
          </TouchableOpacity>
          <TouchableOpacity onPress={share} className="p-2.5 rounded-full bg-nexa">
            <Icon name="share-outline" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <Text className="text-sm text-gray-600 dark:text-zinc-300 mt-3">
          {t('community.referral_stats', { validated: me.referrals.validated, pending: me.referrals.pending })}
        </Text>
      </View>

      {me.referredBy === null &&
        (codeOpen ? (
          <View className="flex-row items-center mt-3">
            <TextInput
              className="flex-1 border border-gray-300 dark:border-zinc-700 rounded-xl px-3 py-2.5 text-base text-gray-900 dark:text-zinc-100"
              placeholder={t('community.code_placeholder')}
              placeholderTextColor="#9CA3AF"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={16}
              value={codeInput}
              onChangeText={setCodeInput}
              onSubmitEditing={submit}
              autoFocus
            />
            <TouchableOpacity
              onPress={submit}
              disabled={busy || codeInput.trim().length < 4}
              className={`ml-2 px-4 py-3 rounded-xl ${codeInput.trim().length < 4 ? 'bg-gray-200 dark:bg-zinc-800' : 'bg-nexa'}`}
            >
              {busy ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text className="text-white font-semibold">{t('community.code_apply')}</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity onPress={() => setCodeOpen(true)} className="mt-3 px-1">
            <Text className="text-nexa dark:text-blue-400 text-sm font-semibold">{t('community.have_code')}</Text>
          </TouchableOpacity>
        ))}
    </View>
  );
}

export function HowToEarnSheet({ visible, onClose, me }: { visible: boolean; onClose: () => void; me: MyPoints | null }) {
  const { t } = useTranslation();
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View className="pt-1 pb-10">
        <SheetTitle>{t('community.how_title')}</SheetTitle>
        {me && <RulesList me={me} />}
        <RulesLink onPress={onClose} />
      </View>
    </BottomSheet>
  );
}

export function ReferralSheet({
  visible,
  onClose,
  me,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  me: MyPoints | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet visible={visible} onClose={onClose} avoidKeyboard>
      <View className="pt-1 pb-10">
        <SheetTitle>{t('community.referral_title')}</SheetTitle>
        {me && <ReferralBlock me={me} onChanged={onChanged} />}
      </View>
    </BottomSheet>
  );
}

/** « Mes points », depuis le profil : charge ses propres données à chaque ouverture. */
export function MyPointsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const c = useThemeColors();
  const [me, setMe] = useState<MyPoints | null>(null);
  const load = () => fetchMyPoints().then(setMe).catch(() => {});

  useEffect(() => {
    if (visible) load();
  }, [visible]);

  const ratio = me ? Math.min(1, me.today.earned / Math.max(1, me.today.cap)) : 0;

  return (
    <BottomSheet visible={visible} onClose={onClose} avoidKeyboard>
      <View className="pt-1 pb-10">
        <SheetTitle>{t('community.points_title')}</SheetTitle>
        {!me ? (
          <ActivityIndicator color={c.nexa} style={{ marginVertical: 40 }} />
        ) : (
          <>
            <View className="px-5 pb-5">
              <Text className="text-5xl font-bold text-nexa dark:text-blue-400">{me.total}</Text>
              <Text className="text-sm text-gray-500 dark:text-zinc-400">{t('community.lifetime')}</Text>
              <View className="flex-row items-center mt-4">
                <Text className="text-sm text-gray-600 dark:text-zinc-300 flex-1">{t('community.today')}</Text>
                <Text className="text-sm font-semibold text-gray-900 dark:text-zinc-100">
                  {me.today.earned} / {me.today.cap}
                </Text>
              </View>
              <View className="h-1.5 rounded-full bg-gray-200 dark:bg-zinc-700 mt-2 overflow-hidden">
                <View className="h-full rounded-full bg-nexa" style={{ width: `${ratio * 100}%` }} />
              </View>
            </View>
            <RulesList me={me} />
            <Text className="text-lg font-bold text-gray-900 dark:text-zinc-100 px-5 mt-6 mb-2">
              {t('community.referral_title')}
            </Text>
            <ReferralBlock me={me} onChanged={load} />
          </>
        )}
      </View>
    </BottomSheet>
  );
}
