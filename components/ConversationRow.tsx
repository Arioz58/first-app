import { localizeDeletedName } from '../lib/deletedAccount';
import { Icon } from './Icon';
import { callFacts, callLabel, formatDuration, type CallInfo } from '../lib/callHistory';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View, useColorScheme } from 'react-native';
import { UserAvatar } from './UserAvatar';

/**
 * Une ligne de la liste des conversations.
 *
 * Extraite pour être partagée entre la liste principale et les archives : les deux écrans
 * affichent exactement la même chose, seuls les gestes qui l'entourent changent.
 */
export type RowMember = {
  userId: string;
  user: { id: string; name: string; photoUrl: string | null };
};

export type RowMessage = {
  id: string;
  senderId: string;
  content: string | null;
  type: string;
  mediaType: string | null;
  createdAt: string;
  conversationId?: string;
  /** Bulle d'appel : l'appel lui-même, qui donne l'aperçu (« Appel manqué »…). */
  call?: CallInfo | null;
};

export type RowConversation = {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  photoUrl: string | null;
  members: RowMember[];
  messages: RowMessage[];
  unreadCount: number;
  manualUnread: boolean;
  pinnedAt: string | null;
  favoritedAt: string | null;
  archivedAt: string | null;
  mutedUntil: string | null;
  lastMessageAt: string;
};

export const otherMemberOf = (conv: RowConversation, currentUserId: string | null) =>
  conv.members.find((m) => m.userId !== currentUserId);

export const isConversationMuted = (conv: RowConversation) =>
  !!conv.mutedUntil && new Date(conv.mutedUntil) > new Date();

/** Non lue « pour de vrai », ou remise en non lu à la main. */
export const isConversationUnread = (conv: RowConversation) =>
  conv.unreadCount > 0 || conv.manualUnread;

export function useConversationLabels(currentUserId: string | null) {
  const { t } = useTranslation();

  const getConvName = (conv: RowConversation) => {
    if (conv.type === 'group') return conv.name ?? t('chat.group');
    return otherMemberOf(conv, currentUserId)?.user.name ?? t('chat.unknown');
  };

  // Traduit un message système (content JSON { k, by, … }) pour l'aperçu.
  const systemText = (raw?: string | null): string => {
    if (!raw) return '';
    try {
      const { k, dur, ...params } = JSON.parse(localizeDeletedName(raw));
      if (dur) params.duration = t(`ephemeral.${dur}`) as string;
      if (params.role) params.role = t(`roles.${params.role}`) as string;
      return t(`system.${k}`, params) as string;
    } catch {
      return '';
    }
  };

  // Aperçu du dernier message : les pièces jointes n'ont pas de texte.
  const getLastMessage = (conv: RowConversation) => {
    const msg = conv.messages[0];
    if (!msg) return t('chat.no_messages');
    if (msg.type === 'system') return systemText(msg.content);
    // Bulle d'appel : le même libellé que dans le fil et l'onglet Appels, précédé du combiné.
    if (msg.type === 'call') {
      if (!msg.call) return `📞 ${t('calls.audio_call')}`;
      const facts = callFacts(msg.call, currentUserId);
      const label = callLabel(facts, t);
      return `📞 ${
        msg.call.status === 'ended' ? `${label} · ${formatDuration(msg.call.duration ?? 0)}` : label
      }`;
    }
    // Une position n'a pas de `mediaType` : son `content` est l'adresse, qu'on n'étale pas
    // dans la liste — le pictogramme dit l'essentiel.
    if (msg.type === 'location') return t('preview.location');
    if (msg.mediaType) return t(`preview.${msg.mediaType}`, { defaultValue: t('chat.media') });
    return msg.content ?? t('chat.media');
  };

  // Aujourd'hui → heure, hier → « Hier », au-delà → date courte.
  const formatDate = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return t('time.yesterday');
    return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
  };

  return { getConvName, getLastMessage, formatDate };
}

/**
 * Étiquettes de filtre affichées sur une ligne.
 *
 * ⚠️ Deux au plus, et douze caractères chacune : elles partagent la largeur avec le nom de
 * la conversation. Une conversation appartient presque toujours à un seul filtre — au-delà,
 * mieux vaut en montrer deux lisibles que trois illisibles.
 */
const MAX_TAGS = 2;
const TAG_MAX_CHARS = 12;

/** Coupe au nombre de caractères plutôt qu'à la largeur : la troncature reste prévisible. */
const truncateTag = (name: string) =>
  name.length > TAG_MAX_CHARS ? `${name.slice(0, TAG_MAX_CHARS).trimEnd()}…` : name;

export function ConversationRow({
  conv,
  currentUserId,
  onPress,
  onLongPress,
  filterTags = [],
}: {
  conv: RowConversation;
  currentUserId: string | null;
  onPress: () => void;
  onLongPress?: () => void;
  /**
   * Filtres personnalisés auxquels CETTE conversation appartient.
   *
   * ⚠️ Calculés par l'écran, pas ici : la ligne ne connaît pas les filtres, et les lui faire
   * charger la rendrait dépendante d'un appel réseau alors qu'elle est rendue des dizaines
   * de fois dans une liste recyclée.
   */
  filterTags?: { name: string; color: string }[];
}) {
  const { getConvName, getLastMessage, formatDate } = useConversationLabels(currentUserId);
  const other = otherMemberOf(conv, currentUserId);
  const unread = isConversationUnread(conv);
  const { t } = useTranslation();
  const dark = useColorScheme() === 'dark';
  // Lu par VoiceOver / TalkBack d'une traite : nom, état de lecture, dernier message, date.
  const a11y = [
    getConvName(conv),
    conv.unreadCount > 0
      ? t('conv_a11y.unread', { count: conv.unreadCount })
      : conv.manualUnread
        ? t('conv_a11y.marked_unread')
        : null,
    getLastMessage(conv),
    formatDate(conv.lastMessageAt),
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      /**
       * Surlignage pendant l'appui (21/12, à la place du fondu de `TouchableOpacity`).
       * ⚠️ `unstable_pressDelay` : un doigt qui fait DÉFILER la liste se pose aussi sur une
       * ligne ; sans ce délai, chaque défilement ferait clignoter la ligne touchée.
       * ⚠️ Fond opaque obligatoire, surligné compris : il masque les actions de glissement
       * qui vivent dessous.
       */
      unstable_pressDelay={90}
      style={({ pressed }) => ({
        backgroundColor: pressed ? (dark ? '#18181b' : '#f3f4f6') : dark ? '#09090b' : '#ffffff',
      })}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
    >
      {/* Mise en page dans une vue à part : le style de la ligne est une fonction de l'appui,
          qu'on ne mélange pas aux classes NativeWind. */}
      <View className="flex-row items-center px-4 py-3.5 border-b border-gray-50 dark:border-zinc-800">
      {conv.type === 'group' ? (
        <UserAvatar photoUrl={conv.photoUrl} size={56} group />
      ) : (
        <UserAvatar photoUrl={other?.user.photoUrl} name={other?.user.name} size={56} />
      )}

      <View className="flex-1 ml-3.5">
        <View className="flex-row items-center">
          {conv.pinnedAt && (
            <Icon name="pin" size={15} color="#9CA3AF" style={{ marginRight: 4 }} />
          )}
          <Text
            className="font-semibold text-gray-900 dark:text-zinc-100 flex-shrink"
            numberOfLines={1}
          >
            {getConvName(conv)}
          </Text>
          {conv.favoritedAt && (
            <Icon name="star" size={15} color="#F59E0B" style={{ marginLeft: 4 }} />
          )}
          {/* Étiquettes des filtres : le NOM sur un fond de la couleur du filtre.
              ⚠️ Plafonnées à MAX_TAGS et tronquées à TAG_MAX_CHARS — elles partagent la ligne
              avec le nom de la conversation, qui doit rester lisible. Sans ces deux limites,
              deux filtres au nom long réduisaient le nom à une initiale.
              ⚠️ `shrink-0` : ce sont elles qui gardent leur taille, le nom au-dessus a déjà
              `flex-shrink` et sait s'abréger proprement. */}
          {filterTags.slice(0, MAX_TAGS).map((tag) => (
            <View
              key={tag.name}
              className="shrink-0 rounded px-1.5 py-0.5"
              style={{ backgroundColor: tag.color, marginLeft: 5 }}
            >
              <Text className="text-xs font-semibold text-white" numberOfLines={1}>
                {truncateTag(tag.name)}
              </Text>
            </View>
          ))}
          {isConversationMuted(conv) && (
            <Icon
              name="notifications-off"
              size={15}
              color="#9CA3AF"
              style={{ marginLeft: 4 }}
            />
          )}
        </View>
        <Text
          className={`text-base ${unread ? 'text-gray-900 dark:text-zinc-100 font-medium' : 'text-gray-500 dark:text-zinc-400'}`}
          numberOfLines={1}
        >
          {getLastMessage(conv)}
        </Text>
      </View>

      <View className="items-end ml-2">
        <Text
          className={`text-sm ${unread ? 'text-nexa font-semibold' : 'text-gray-400 dark:text-zinc-500'}`}
        >
          {formatDate(conv.lastMessageAt)}
        </Text>
        {/* Non lu à la main = pastille SANS nombre : aucun message n'attend réellement. */}
        {conv.unreadCount > 0 ? (
          <View className="bg-nexa rounded-full min-w-[24px] h-[24px] items-center justify-center px-1.5 mt-1">
            <Text className="text-white text-sm font-bold">
              {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
            </Text>
          </View>
        ) : conv.manualUnread ? (
          <View className="bg-nexa rounded-full w-3 h-3 mt-2 mr-1.5" />
        ) : null}
      </View>
      </View>
    </Pressable>
  );
}
