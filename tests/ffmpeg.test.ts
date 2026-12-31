import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeMedia, resolveFfmpeg, runProcess } from '../src/host/ffmpeg.js';
import { ffmpegPair, makeSampleVideo } from './fixtures.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('ffmpeg integration', () => {
  it('resolves executables, runs them without a shell and probes generated media', async (context) => {
    const pair = ffmpegPair();
    if (pair === null) {
      context.skip();
      return;
    }
    expect(resolveFfmpeg()).toEqual(pair);
    const version = await runProcess(pair.ffmpeg, ['-version']);
    expect(version.code).toBe(0);
    expect(version.stdout).toContain('ffmpeg version');

    const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-ffmpeg-'));
    dirs.push(dir);
    const file = join(dir, 'sample.mp4');
    await makeSampleVideo(pair, file);
    const info = await probeMedia(pair.ffprobe, file);
    expect(info).toMatchObject({ width: 320, height: 240, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' });
    expect(info.duration).toBeGreaterThan(3.5);
    expect(info.duration).toBeLessThan(4.5);
    expect(info.fps).toBeGreaterThan(24);
    expect(info.size).toBeGreaterThan(1000);

    await expect(probeMedia(pair.ffprobe, join(dir, 'missing.mp4'))).rejects.toMatchObject({ code: 'E400' });
  });
});
