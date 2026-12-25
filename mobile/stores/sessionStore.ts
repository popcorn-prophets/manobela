import { create } from 'zustand';

interface SessionStore {
  /** ID of the session being logged. Null while monitoring with logging turned off. */
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;

  /** Whether live monitoring is starting, running or stopping. */
  isMonitoring: boolean;
  setIsMonitoring: (isMonitoring: boolean) => void;
}

export const useSessionStore = create<SessionStore>()((set) => ({
  activeSessionId: null,
  setActiveSessionId: (id) => set({ activeSessionId: id }),
  isMonitoring: false,
  setIsMonitoring: (isMonitoring) => set({ isMonitoring }),
}));
