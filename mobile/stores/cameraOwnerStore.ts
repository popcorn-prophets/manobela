import { create } from 'zustand';

type CameraOwner = 'webrtc' | 'native';

type CameraOwnerState = {
  owner: CameraOwner;
  setOwner: (owner: CameraOwner) => void;
};

/** Only one of react-native-webrtc and the native inference module can hold the front camera. */
export const useCameraOwnerStore = create<CameraOwnerState>((set) => ({
  owner: 'webrtc',
  setOwner: (owner) => set({ owner }),
}));
