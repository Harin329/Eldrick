import { Directory, File, Paths } from 'expo-file-system';

/**
 * Clips live in the app's document directory. The database stores paths
 * *relative* to it, because on iOS the absolute container path changes
 * between app updates.
 */
const CLIPS_DIR = 'clips';

function extension(uri: string, fallback: string): string {
  const match = /\.([a-z0-9]+)(?:\?.*)?$/i.exec(uri);
  return match ? match[1].toLowerCase() : fallback;
}

/** Moves a camera temp file into permanent storage; returns the relative path. */
export async function persistCapture(tempUri: string, name: string, fallbackExt: string): Promise<string> {
  const dir = new Directory(Paths.document, CLIPS_DIR);
  if (!dir.exists) dir.create({ intermediates: true });
  const relative = `${CLIPS_DIR}/${name}.${extension(tempUri, fallbackExt)}`;
  const dest = new File(Paths.document, relative);
  if (dest.exists) dest.delete();
  await new File(tempUri).move(dest);
  return relative;
}

export function mediaUri(relative: string): string {
  return new File(Paths.document, relative).uri;
}

export function deleteMedia(relative: string | null): void {
  if (!relative) return;
  const file = new File(Paths.document, relative);
  if (file.exists) file.delete();
}
