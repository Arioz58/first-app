import { Linking, Text } from 'react-native';

/** Phrase traduite contenant des liens : « J'accepte les {{terms}} et la {{privacy}} ». */
export function LinkedText({
  text,
  links,
  className,
}: {
  text: string;
  links: Record<string, { label: string; url: string }>;
  className?: string;
}) {
  return (
    <Text className={className}>
      {text.split(/(\{\{\w+\}\})/).map((part, i) => {
        const link = links[part.slice(2, -2)];
        return link ? (
          <Text
            key={i}
            accessibilityRole="link"
            className="text-nexa dark:text-blue-400 font-semibold underline"
            onPress={() => Linking.openURL(link.url)}
          >
            {link.label}
          </Text>
        ) : (
          part
        );
      })}
    </Text>
  );
}
