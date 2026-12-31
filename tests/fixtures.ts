import { existsSync } from 'node:fs';
import { resolveFfmpeg, runProcess, type FfmpegPair } from '../src/host/ffmpeg.js';

/** Returns the local ffmpeg pair, or null when the machine has no full build. */
export function ffmpegPair(): FfmpegPair | null {
  try {
    const pair = resolveFfmpeg();
    return existsSync(pair.ffmpeg) && existsSync(pair.ffprobe) ? pair : null;
  } catch {
    return null;
  }
}

/** Generates a small 4-second test clip with motion video and a sine audio track. */
export async function makeSampleVideo(pair: FfmpegPair, file: string): Promise<void> {
  const result = await runProcess(
    pair.ffmpeg,
    [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '4', '-shortest',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k',
      file,
    ],
    { timeoutMs: 60_000 },
  );
  if (result.code !== 0) throw new Error(`fixture ffmpeg failed: ${result.stderr}`);
}

export const SAMPLE_SRT = [
  '1',
  '00:00:00,000 --> 00:00:01,500',
  'Привет, мир',
  '',
  '2',
  '00:00:02,500 --> 00:00:03,900',
  'Второй кадр',
  '',
].join('\n');
