import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { randomUUID } from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { addClip, getRound, type Round } from '@/db/repo';
import { CLIP_SECONDS, isLate, SHOT_LABELS } from '@/lib/challenge';
import { persistCapture } from '@/lib/media';

/**
 * Two-step BeReal-style capture: a short back-camera clip of the shot, then
 * the front camera snaps your reaction automatically a moment later.
 */
type Phase = 'shot' | 'reaction' | 'saving';

const REACTION_DELAY_MS = 1200;

export default function CaptureScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);

  const [cameraPermission, requestCamera] = useCameraPermissions();
  const [micPermission, requestMic] = useMicrophonePermissions();

  const [round, setRound] = useState<Round | null>(null);
  const [phase, setPhase] = useState<Phase>('shot');
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [videoUri, setVideoUri] = useState<string | null>(null);

  useEffect(() => {
    void getRound(db, id).then(setRound);
  }, [db, id]);

  // Sound of the strike is half the clip. If the mic is refused we record muted.
  useEffect(() => {
    if (cameraPermission?.granted && micPermission && !micPermission.granted && micPermission.canAskAgain) {
      void requestMic();
    }
  }, [cameraPermission?.granted, micPermission, requestMic]);

  // Count up while recording so the button can show seconds left.
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const t = setInterval(() => setElapsed((Date.now() - started) / 1000), 100);
    return () => clearInterval(t);
  }, [recording]);

  const save = async (reactionUri: string | null) => {
    if (!round || !videoUri) return;
    setPhase('saving');
    try {
      const clipId = randomUUID();
      const capturedAt = Date.now();
      const promptedAt = round.promptedAt ?? capturedAt;
      const videoFile = await persistCapture(videoUri, `${clipId}-shot`, 'mov');
      const reactionFile = reactionUri ? await persistCapture(reactionUri, `${clipId}-reaction`, 'jpg') : null;
      await addClip(db, {
        id: clipId,
        roundId: round.id,
        hole: round.challengeHole,
        shot: round.challengeShot,
        videoFile,
        reactionFile,
        promptedAt,
        capturedAt,
        late: isLate(promptedAt, capturedAt),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e) {
      Alert.alert('Could not save the clip', String(e));
      setPhase('shot');
      setVideoUri(null);
    }
  };

  // Once the front camera is up, give it a beat and grab the reaction.
  useEffect(() => {
    if (phase !== 'reaction' || !ready) return;
    const t = setTimeout(async () => {
      try {
        const photo = await camera.current?.takePictureAsync({ quality: 0.7, shutterSound: false });
        await save(photo?.uri ?? null);
      } catch {
        await save(null);
      }
    }, REACTION_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, ready]);

  const record = async () => {
    if (!camera.current || !ready) return;
    if (recording) {
      camera.current.stopRecording();
      return;
    }
    setElapsed(0);
    setRecording(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const result = await camera.current.recordAsync({ maxDuration: CLIP_SECONDS });
      if (!result?.uri) throw new Error('No video was recorded');
      setVideoUri(result.uri);
      setReady(false);
      setPhase('reaction');
    } catch (e) {
      Alert.alert('Recording failed', String(e));
    } finally {
      setRecording(false);
    }
  };

  if (!cameraPermission) return <View style={styles.black} />;

  if (!cameraPermission.granted) {
    return (
      <View style={[styles.black, styles.centered, { padding: Spacing.four }]}>
        <ThemedText style={styles.white}>Eldrick needs the camera to capture today&apos;s shot.</ThemedText>
        <Button
          title="Allow camera"
          onPress={async () => {
            await requestCamera();
            if (!micPermission?.granted) await requestMic();
          }}
        />
        <Button title="Not now" variant="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  const facing = phase === 'shot' ? 'back' : 'front';
  const secondsLeft = Math.max(0, Math.ceil(CLIP_SECONDS - elapsed));

  return (
    <View style={styles.black}>
      <CameraView
        // Remount between phases so each camera reports ready on its own.
        key={phase === 'shot' ? 'shot' : 'reaction'}
        ref={camera}
        style={StyleSheet.absoluteFill}
        facing={facing}
        mode={phase === 'shot' ? 'video' : 'picture'}
        mute={!micPermission?.granted}
        onCameraReady={() => setReady(true)}
      />

      <View style={[styles.top, { paddingTop: insets.top + Spacing.two }]}>
        <Pressable
          accessibilityLabel="Close camera"
          disabled={recording || phase !== 'shot'}
          onPress={() => router.back()}
          hitSlop={12}>
          <ThemedText type="subtitle" style={styles.white}>
            ✕
          </ThemedText>
        </Pressable>
        {round ? (
          <ThemedText type="smallBold" style={styles.white}>
            Hole {round.challengeHole} · {SHOT_LABELS[round.challengeShot]}
          </ThemedText>
        ) : null}
        <View style={styles.spacer} />
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + Spacing.four }]}>
        {phase === 'shot' ? (
          <>
            <ThemedText type="small" style={styles.white}>
              {recording ? `${secondsLeft}s` : `Up to ${CLIP_SECONDS}s · then smile for the front camera`}
            </ThemedText>
            <Pressable
              accessibilityLabel={recording ? 'Stop recording' : 'Record shot'}
              disabled={!ready}
              onPress={record}
              style={[styles.shutter, { opacity: ready ? 1 : 0.4 }]}>
              <View style={recording ? styles.stopGlyph : styles.recordGlyph} />
            </Pressable>
          </>
        ) : (
          <View style={styles.centered}>
            <ActivityIndicator color="#fff" />
            <ThemedText type="smallBold" style={styles.white}>
              {phase === 'reaction' ? 'Reaction!' : 'Saving…'}
            </ThemedText>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  black: { flex: 1, backgroundColor: '#000' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.three },
  white: { color: '#fff', textAlign: 'center' },
  top: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
  },
  spacer: { width: 24 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: Spacing.three },
  shutter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 5,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordGlyph: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#E5484D' },
  stopGlyph: { width: 28, height: 28, borderRadius: 6, backgroundColor: '#E5484D' },
});
