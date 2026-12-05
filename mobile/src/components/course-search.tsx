import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { CATALOG, searchCatalog, type CatalogCourse } from '@/lib/catalog';

/** Search box over the BC and WA course list; picking one hands it back. */
export function CourseSearch({ onPick, autoFocus }: { onPick: (course: CatalogCourse) => void; autoFocus?: boolean }) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const results = searchCatalog(query);

  const pick = (course: CatalogCourse) => {
    setQuery('');
    Keyboard.dismiss();
    onPick(course);
  };

  return (
    <View style={styles.container}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={`Search ${CATALOG.length} BC & WA courses`}
        placeholderTextColor={theme.textSecondary}
        autoFocus={autoFocus}
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.input, { backgroundColor: theme.backgroundElement, color: theme.text }]}
      />
      {query.trim() !== '' && results.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.none}>
          Not on the list. Enter it below.
        </ThemedText>
      ) : null}
      {results.map((course) => (
        <Pressable
          key={course.id}
          accessibilityRole="button"
          onPress={() => pick(course)}
          style={({ pressed }) => [
            styles.result,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
          ]}>
          <ThemedText type="smallBold">{course.name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {[
              course.city,
              course.region,
              `${course.pars.length} holes`,
              `par ${course.pars.reduce((a, b) => a + b, 0)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.two },
  input: { minHeight: 48, borderRadius: 12, paddingHorizontal: Spacing.three, fontSize: 16 },
  none: { paddingHorizontal: Spacing.one },
  result: { borderRadius: 12, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
});
