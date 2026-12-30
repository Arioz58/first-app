import { useRef } from 'react';
import { type AlertButton, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type Choices, closeChoices, useChoices } from '../lib/choices';
import BottomSheet from './BottomSheet';

/** Feuille des menus `showChoices` (Android seulement, voir `lib/choices.ts`). Montée à la racine. */
export default function ChoicesSheet() {
  const choices = useChoices();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // Le contenu reste affiché pendant que la feuille se referme.
  const lastRef = useRef<Choices | null>(null);
  if (choices) lastRef.current = choices;
  const shown = choices ?? lastRef.current;
  const pickedRef = useRef<AlertButton | null>(null);

  const cancel = shown?.buttons.find((b) => b.style === 'cancel');
  const pick = (button: AlertButton | undefined) => {
    pickedRef.current = button ?? null;
    closeChoices();
  };

  return (
    <BottomSheet
      visible={!!choices}
      onClose={() => pick(cancel)}
      // ⚠️ L'action part une fois la feuille DÉMONTÉE : plusieurs ouvrent à leur tour un menu, un
      // sélecteur ou une alerte, qui se présenterait sinon par-dessus une feuille en fermeture.
      onClosed={() => {
        const picked = pickedRef.current;
        pickedRef.current = null;
        picked?.onPress?.();
      }}
    >
      {shown && (
        <View className="px-6 pt-2" style={{ paddingBottom: insets.bottom + 12 }}>
          {!!shown.title && (
            <Text numberOfLines={2} className="text-lg font-bold text-gray-900 dark:text-zinc-100">
              {shown.title}
            </Text>
          )}
          {!!shown.message && (
            <Text className="text-base text-gray-500 dark:text-zinc-400 mt-1">{shown.message}</Text>
          )}
          <ScrollView style={{ maxHeight: height * 0.6 }} className="mt-2" bounces={false}>
            {shown.buttons
              .filter((b) => b.style !== 'cancel')
              .map((b, i) => (
                <Pressable
                  key={`${i}-${b.text}`}
                  accessibilityRole="button"
                  onPress={() => pick(b)}
                  className="py-4 active:opacity-60"
                >
                  <Text
                    className={`text-lg ${
                      b.style === 'destructive' ? 'text-red-500' : 'text-gray-900 dark:text-zinc-100'
                    }`}
                  >
                    {b.text}
                  </Text>
                </Pressable>
              ))}
          </ScrollView>
          {cancel && (
            <Pressable
              accessibilityRole="button"
              onPress={() => pick(cancel)}
              className="py-4 mt-1 items-center active:opacity-60"
            >
              <Text className="text-lg font-semibold text-gray-500 dark:text-zinc-400">{cancel.text}</Text>
            </Pressable>
          )}
        </View>
      )}
    </BottomSheet>
  );
}
