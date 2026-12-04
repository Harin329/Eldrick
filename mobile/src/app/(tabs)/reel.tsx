import { ClipCard } from '@/components/clip-card';
import { ThemedText } from '@/components/themed-text';
import { Empty, Screen } from '@/components/ui';
import { listClips } from '@/db/repo';
import { useQuery } from '@/db/use-query';

export default function ReelScreen() {
  const { data } = useQuery((db) => listClips(db));

  return (
    <Screen tabbed>
      <ThemedText type="subtitle">Reel</ThemedText>
      {data && data.length === 0 ? (
        <Empty
          title="No shots yet"
          body="Every round picks one shot on one hole. When you reach it, Eldrick opens the camera — those clips land here."
        />
      ) : null}
      {data?.map((clip) => (
        <ClipCard key={clip.id} clip={clip} title={clip.courseName} subtitle={clip.playedOn} />
      ))}
    </Screen>
  );
}
