import AsyncStorage from '@react-native-async-storage/async-storage';
import { describe, expect, it, vi } from 'vitest';
import { loadSettings } from '../settings';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn() } }));

const loadMode = async (stored: object | null) => {
  vi.mocked(AsyncStorage.getItem).mockResolvedValue(stored && JSON.stringify(stored));
  return (await loadSettings()).inferenceMode;
};

describe('inferenceMode', () => {
  it('is on-device until the user chooses', async () => {
    expect(await loadMode(null)).toBe('on-device');
    // Saved by a version without this setting.
    expect(await loadMode({ enableSpeechAlerts: false })).toBe('on-device');
  });

  it('keeps the choice of the user', async () => {
    expect(await loadMode({ inferenceMode: 'webrtc' })).toBe('webrtc');
    expect(await loadMode({ inferenceMode: 'on-device' })).toBe('on-device');
  });
});
