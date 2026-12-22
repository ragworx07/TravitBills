import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from './AuthContext';
import type { AIChatGuide } from '../types/api';
import { canAccessPath } from '../utils/access';
import { isSafeInternalPath } from '../utils/sanitize';

type AIGuideContextValue = {
  activeGuide: AIChatGuide | null;
  openGuide: (guide: AIChatGuide, options?: { navigate?: boolean }) => { navigated: boolean; denied: boolean };
  dismissGuide: () => void;
};

const AIGuideContext = createContext<AIGuideContextValue | null>(null);

export function AIGuideProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeGuide, setActiveGuide] = useState<AIChatGuide | null>(null);

  const openGuide = useCallback(
    (guide: AIChatGuide, options?: { navigate?: boolean }) => {
      const shouldNavigate = options?.navigate ?? true;
      const targetUrl = guide.url;
      const pathOnly = targetUrl.split('?')[0] || targetUrl;

      if (!isSafeInternalPath(targetUrl)) {
        return { navigated: false, denied: false };
      }

      if (!canAccessPath(user?.role, pathOnly)) {
        setActiveGuide(null);
        return { navigated: false, denied: true };
      }

      if (shouldNavigate) {
        navigate(targetUrl);
      }
      setActiveGuide(guide);
      return { navigated: shouldNavigate, denied: false };
    },
    [navigate, user?.role],
  );

  const dismissGuide = useCallback(() => {
    setActiveGuide(null);
  }, []);

  const value = useMemo(
    () => ({ activeGuide, openGuide, dismissGuide }),
    [activeGuide, openGuide, dismissGuide],
  );

  return <AIGuideContext.Provider value={value}>{children}</AIGuideContext.Provider>;
}

export function useAIGuide() {
  const ctx = useContext(AIGuideContext);
  if (!ctx) throw new Error('useAIGuide must be used within AIGuideProvider');
  return ctx;
}
