import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card, Pill } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { Clip } from '@/db/repo';
import { SHOT_LABELS } from '@/lib/challenge';
import { mediaUri } from '@/lib/media';

/** The shot clip, with the reaction photo inset in the corner. */
export function ClipCard({ clip, title, subtitle }: { clip: Clip; title: string; subtitle: string }) {
  const player = useVideoPlayer(mediaUri(clip.videoFile), (p) => {
    p.loop = true;
    p.muted = true;
  });

  return (
    <Card style={styles.card}>
      <View style={styles.media}>
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          nativeControls
          fullscreenOptions={{ enable: true }}
        />
        {clip.reactionFile ? (
          <Image source={{ uri: mediaUri(clip.reactionFile) }} style={styles.reaction} contentFit="cover" />
        ) : null}
      </View>
      <View style={styles.meta}>
        <View style={styles.flex}>
          <ThemedText type="smallBold">{title}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {subtitle} · Hole {clip.hole} · {SHOT_LABELS[clip.shot]}
          </ThemedText>
        </View>
        {clip.late ? <Pill text="Late" tone="warning" /> : <Pill text="On time" tone="accent" />}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 0, overflow: 'hidden' },
  media: { aspectRatio: 3 / 4, backgroundColor: '#000' },
  reaction: {
    position: 'absolute',
    top: Spacing.three,
    left: Spacing.three,
    width: '28%',
    aspectRatio: 3 / 4,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#000',
  },
  meta: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.three },
  flex: { flex: 1 },
});
