import { describe, expect, it, vi } from 'vitest';
import type { NativeVideoFrame } from '@/modules/driver-inference';
import { parseTimestampSeconds } from '@/utils/videoFormatter';
import { analyzeVideo, type VideoSource } from '../analyze-video';
import { phone } from './helpers';

const createSource = (frames: Partial<NativeVideoFrame>[], durationMs = frames.length * 100) => {
  let index = 0;
  return {
    openVideo: vi.fn(async () => ({ durationMs, width: 480, height: 270 })),
    nextVideoFrame: vi.fn(async () => {
      const frame = frames[index];
      if (!frame) return null;
      return {
        timestampMs: index++ * 100,
        width: 480,
        height: 270,
        landmarks: null,
        detections: null,
        ...frame,
      };
    }),
    closeVideo: vi.fn(async () => {}),
  } satisfies VideoSource;
};

const run = (source: VideoSource, controller = new AbortController(), onProgress = vi.fn()) =>
  analyzeVideo(source, 'file:///drive.mp4', { signal: controller.signal, onProgress });

describe('analyzeVideo', () => {
  it('returns every frame in the format the backend uses', async () => {
    const source = createSource(new Array(12).fill({}));
    const onProgress = vi.fn();
    const result = await run(source, undefined, onProgress);

    expect(result!.video_metadata).toEqual({
      duration_sec: 1.2,
      total_frames_processed: 12,
      fps: 10,
      resolution: { width: 480, height: 270 },
    });
    expect(result!.frames![11].timestamp).toBe('00:00:01.100');
    expect(parseTimestampSeconds(result!.frames![11].timestamp)).toBeCloseTo(1.1);
    expect(result!.frames![11].metrics).toMatchObject({ face_missing: true });
    expect(onProgress).toHaveBeenLastCalledWith(92);
    expect(source.closeVideo).toHaveBeenCalledOnce();
  });

  it('keeps phone boxes until the next detector result', async () => {
    const source = createSource([{ detections: [phone(0.8)] }, {}, { detections: [] }, {}]);
    const result = await run(source);
    expect(result!.frames!.map((f) => f.object_detections?.length ?? 0)).toEqual([1, 1, 0, 0]);
  });

  it('stops and closes the video when canceled', async () => {
    const source = createSource(new Array(50).fill({}));
    const controller = new AbortController();
    const onProgress = vi.fn((percent: number) => percent >= 10 && controller.abort());
    expect(await run(source, controller, onProgress)).toBeNull();
    expect(source.nextVideoFrame.mock.calls.length).toBeLessThan(10);
    expect(source.closeVideo).toHaveBeenCalledOnce();
  });

  it('rejects long and empty videos and still closes them', async () => {
    const long = createSource([{}], 301_000);
    await expect(run(long)).rejects.toThrow('up to 5 minutes');
    expect(long.nextVideoFrame).not.toHaveBeenCalled();
    expect(long.closeVideo).toHaveBeenCalledOnce();

    // The duration can be missing from the file.
    const unknown = createSource([{}, { timestampMs: 301_000 }, {}], 0);
    await expect(run(unknown)).rejects.toThrow('up to 5 minutes');
    expect(unknown.closeVideo).toHaveBeenCalledOnce();

    await expect(run(createSource([]))).rejects.toThrow('no readable frames');
  });
});
