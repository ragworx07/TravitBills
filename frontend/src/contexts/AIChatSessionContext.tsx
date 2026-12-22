import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useAIGuide } from './AIGuideContext';
import { useAuth } from './AuthContext';
import { api } from '../services/api';
import type { AIChatResponse, ChatMessage as ApiChatMessage } from '../types/api';

export type SessionChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  response?: AIChatResponse;
  autoNavStatus?: 'opened' | 'denied' | null;
};

type SendQuestionOptions = {
  allowAutoNav?: boolean;
  onAutoNavOpened?: () => void;
};

type StoredSession = {
  sessionId: string;
  messages: SessionChatMessage[];
};

type AIChatSessionContextValue = {
  sessionId: string;
  messages: SessionChatMessage[];
  isLoading: boolean;
  error: string;
  autoNav: boolean;
  setAutoNav: (value: boolean | ((prev: boolean) => boolean)) => void;
  userTurnCount: number;
  canSummarize: boolean;
  sendQuestion: (raw: string, options?: SendQuestionOptions) => Promise<boolean>;
  summarizeSession: () => Promise<boolean>;
  clearSession: () => void;
  clearError: () => void;
};

const STORAGE_PREFIX = 'billing_erp_ai_session_';
const AUTO_NAV_STORAGE_KEY = 'billing_erp_ai_auto_navigate';
const MAX_STORED_MESSAGES = 40;
const MAX_HISTORY_MESSAGES = 20;
const MAX_SERIALIZED_ROWS = 12;

const SUMMARY_PROMPT =
  'Summarize everything we discussed in this chat session as clear bullet points, including all key figures, findings, and answers from earlier questions.';

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getStorageKey(userId?: number | string | null): string {
  return `${STORAGE_PREFIX}${userId ? String(userId) : 'anon'}`;
}

function loadSession(storageKey: string): StoredSession {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      return { sessionId: createId(), messages: [] };
    }
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (Array.isArray(parsed.messages)) {
      return {
        sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId ? parsed.sessionId : createId(),
        messages: parsed.messages.slice(-MAX_STORED_MESSAGES),
      };
    }
  } catch {
    // Ignore malformed storage data.
  }
  return { sessionId: createId(), messages: [] };
}

function loadAutoNav(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_NAV_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function formatCompactValue(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? value.toLocaleString('en-IN')
      : value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * Serializes a stored message into a compact, fact-preserving string so the LLM
 * remembers earlier KPI figures, table rows, chart values, and clarification questions.
 */
function serializeMessageForHistory(message: SessionChatMessage): string {
  if (message.role === 'user') {
    return message.content.trim();
  }

  const parts: string[] = [];
  const res = message.response;

  if (res?.title) {
    parts.push(res.title.trim());
  }

  const body = (message.content || res?.text || res?.summary || '').trim();
  if (body && body !== res?.title?.trim()) {
    parts.push(body);
  }

  if (res?.type === 'card' && res.cards?.length) {
    const kpis = res.cards
      .slice(0, 8)
      .map((card) => `${card.label}=${formatCompactValue(card.value)}`)
      .join(', ');
    if (kpis) parts.push(`[KPIs: ${kpis}]`);
  }

  if ((res?.type === 'table' || res?.type === 'chart') && res.columns?.length && res.rows?.length) {
    const cols = res.columns.slice(0, 8);
    const rowLines = res.rows.slice(0, MAX_SERIALIZED_ROWS).map((row) =>
      cols
        .map((col, idx) => `${col}=${formatCompactValue(row[idx])}`)
        .join(', '),
    );
    const extra = res.rows.length > MAX_SERIALIZED_ROWS ? ` (+${res.rows.length - MAX_SERIALIZED_ROWS} more rows)` : '';
    parts.push(`[Data (${res.rows.length} rows)${extra}: ${rowLines.join(' | ')}]`);
  }

  if (res?.type === 'clarification' && res.clarification) {
    const opts = res.clarification.options?.length ? ` Options: ${res.clarification.options.join(', ')}` : '';
    parts.push(`[Clarification: ${res.clarification.question}${opts}]`);
  }

  if (res?.guide) {
    const path = res.guide.menu_path ? ` (${res.guide.menu_path})` : '';
    parts.push(`[Guide: ${res.guide.label}${path}]`);
  }

  return parts.join('\n').trim() || body || 'Assistant response';
}

const AIChatSessionContext = createContext<AIChatSessionContextValue | null>(null);

export function AIChatSessionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { openGuide } = useAIGuide();

  const storageKey = getStorageKey(user?.id);
  const [sessionId, setSessionId] = useState<string>(() => loadSession(storageKey).sessionId);
  const [messages, setMessages] = useState<SessionChatMessage[]>(() => loadSession(storageKey).messages);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [autoNav, setAutoNav] = useState<boolean>(() => loadAutoNav());

  const messagesRef = useRef<SessionChatMessage[]>(messages);
  const loadingRef = useRef(false);
  const activeKeyRef = useRef(storageKey);

  // Sync messages when the authenticated user changes.
  useEffect(() => {
    if (activeKeyRef.current === storageKey) return;
    activeKeyRef.current = storageKey;
    const loaded = loadSession(storageKey);
    setSessionId(loaded.sessionId);
    setMessages(loaded.messages);
    messagesRef.current = loaded.messages;
    setError('');
  }, [storageKey]);

  useEffect(() => {
    messagesRef.current = messages;
    try {
      const payload: StoredSession = {
        sessionId,
        messages: messages.slice(-MAX_STORED_MESSAGES),
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues.
    }
  }, [messages, sessionId, storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(AUTO_NAV_STORAGE_KEY, String(autoNav));
    } catch {
      // Ignore storage issues.
    }
  }, [autoNav]);

  const sendQuestion = useCallback(
    async (raw: string, options?: SendQuestionOptions): Promise<boolean> => {
      const finalQuestion = raw.trim();
      if (!finalQuestion || loadingRef.current) return false;

      const priorMessages = messagesRef.current;
      const apiHistory: ApiChatMessage[] = priorMessages.slice(-MAX_HISTORY_MESSAGES).map((m) => ({
        role: m.role,
        content: serializeMessageForHistory(m),
      }));
      const lastMessage = priorMessages[priorMessages.length - 1];
      const pendingClarification =
        lastMessage?.role === 'assistant' ? lastMessage.response?.clarification ?? null : null;

      loadingRef.current = true;
      setIsLoading(true);
      setError('');

      const userMessage: SessionChatMessage = {
        id: createId(),
        role: 'user',
        content: finalQuestion,
      };
      setMessages((prev) => [...prev, userMessage]);

      try {
        const response = await api.askAI(finalQuestion, apiHistory, pendingClarification);
        let autoNavStatus: 'opened' | 'denied' | null = null;

        if (options?.allowAutoNav && response.guide && response.guide.auto_navigate !== false) {
          const result = openGuide(response.guide, { navigate: true });
          if (result.denied) {
            autoNavStatus = 'denied';
          } else if (result.navigated) {
            autoNavStatus = 'opened';
            options.onAutoNavOpened?.();
          }
        }

        const assistantMessage: SessionChatMessage = {
          id: createId(),
          role: 'assistant',
          content: response.text || response.summary || response.title,
          response,
          autoNavStatus,
        };
        setMessages((prev) => [...prev, assistantMessage]);
        return true;
      } catch {
        setError('AI Assistant could not process that query. Please check your connection or try a more specific question.');
        setMessages((prev) => [
          ...prev,
          {
            id: createId(),
            role: 'assistant',
            content: 'I could not complete that request right now. Please try again in a moment.',
          },
        ]);
        return false;
      } finally {
        loadingRef.current = false;
        setIsLoading(false);
      }
    },
    [openGuide],
  );

  const summarizeSession = useCallback(async (): Promise<boolean> => {
    return sendQuestion(SUMMARY_PROMPT, { allowAutoNav: false });
  }, [sendQuestion]);

  const clearSession = useCallback(() => {
    const freshId = createId();
    setSessionId(freshId);
    setMessages([]);
    messagesRef.current = [];
    setError('');
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage issues.
    }
  }, [storageKey]);

  const clearError = useCallback(() => {
    setError('');
  }, []);

  const userTurnCount = useMemo(
    () => messages.filter((m) => m.role === 'user').length,
    [messages],
  );

  const value = useMemo<AIChatSessionContextValue>(
    () => ({
      sessionId,
      messages,
      isLoading,
      error,
      autoNav,
      setAutoNav,
      userTurnCount,
      canSummarize: userTurnCount >= 2 && !isLoading,
      sendQuestion,
      summarizeSession,
      clearSession,
      clearError,
    }),
    [
      sessionId,
      messages,
      isLoading,
      error,
      autoNav,
      userTurnCount,
      sendQuestion,
      summarizeSession,
      clearSession,
      clearError,
    ],
  );

  return <AIChatSessionContext.Provider value={value}>{children}</AIChatSessionContext.Provider>;
}

export function useAIChatSession() {
  const ctx = useContext(AIChatSessionContext);
  if (!ctx) throw new Error('useAIChatSession must be used within AIChatSessionProvider');
  return ctx;
}
