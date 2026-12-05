import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { CourseSearch } from '@/components/course-search';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Screen, SectionTitle, Segmented } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { createCourse } from '@/db/repo';
import { useTheme } from '@/hooks/use-theme';

const DEFAULT_18 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const DEFAULT_9 = DEFAULT_18.slice(0, 9);

const nextPar = (par: number) => (par >= 5 ? 3 : par + 1);

export default function NewCourseScreen() {
  const db = useSQLiteContext();
  const theme = useTheme();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [pars, setPars] = useState<number[]>(DEFAULT_18);
  const [saving, setSaving] = useState(false);

  const total = pars.reduce((a, b) => a + b, 0);

  const save = async () => {
    setSaving(true);
    try {
      await createCourse(db, { name, city, pars });
      router.back();
    } catch (e) {
      Alert.alert('Could not save the course', String(e));
      setSaving(false);
    }
  };

  const inputStyle = [styles.input, { backgroundColor: theme.backgroundElement, color: theme.text }];

  return (
    <Screen>
      <SectionTitle>Find it</SectionTitle>
      <CourseSearch
        autoFocus
        onPick={(course) => {
          setName(course.name);
          setCity(course.city);
          setPars(course.pars);
        }}
      />

      <SectionTitle>Course</SectionTitle>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Name"
        placeholderTextColor={theme.textSecondary}
        style={inputStyle}
      />
      <TextInput
        value={city}
        onChangeText={setCity}
        placeholder="City (optional)"
        placeholderTextColor={theme.textSecondary}
        style={inputStyle}
      />

      <SectionTitle>Holes</SectionTitle>
      <Segmented
        options={[
          { value: '18', label: '18 holes' },
          { value: '9', label: '9 holes' },
        ]}
        value={pars.length === 9 ? '9' : '18'}
        onChange={(v) => setPars(v === '9' ? DEFAULT_9 : DEFAULT_18)}
      />

      <Card>
        <ThemedText type="small" themeColor="textSecondary">
          Tap a hole to change its par · Par {total}
        </ThemedText>
        <View style={styles.grid}>
          {pars.map((par, i) => (
            <Pressable
              key={i}
              accessibilityLabel={`Hole ${i + 1}, par ${par}`}
              onPress={() => setPars((p) => p.map((v, j) => (j === i ? nextPar(v) : v)))}
              style={[styles.hole, { backgroundColor: theme.backgroundSelected }]}>
              <ThemedText type="small" themeColor="textSecondary">
                {i + 1}
              </ThemedText>
              <ThemedText type="smallBold" style={styles.par}>
                {par}
              </ThemedText>
            </Pressable>
          ))}
        </View>
      </Card>

      <Button title="Save course" disabled={!name.trim() || saving} onPress={save} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 48, borderRadius: 12, paddingHorizontal: Spacing.three, fontSize: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  hole: { width: 52, height: 56, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  par: { fontSize: 18 },
});
