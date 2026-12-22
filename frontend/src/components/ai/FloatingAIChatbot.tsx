import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Bot,
  Compass,
  FileText,
  Maximize2,
  Navigation,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

import { useAIChatSession } from '../../contexts/AIChatSessionContext';
import { useAIGuide } from '../../contexts/AIGuideContext';
import { useAuth } from '../../contexts/AuthContext';
import type { AIChatGuide } from '../../types/api';
import { hasPermission } from '../../utils/access';
import { isSafeInternalPath } from '../../utils/sanitize';

const STARTER_PROMPTS = [
  'Where is the colour theme change option?',
  'How do I change font size or zoom?',
  'Show total sales this month',
  'Which products are low on stock?',
];

function formatCell(value: unknown): string {
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? value.toLocaleString('en-IN')
      : value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === null || value === undefined) return '-';
  return String(value);
}

/** Safely renders bold (**text**) segments without dangerouslySetInnerHTML. */
function RichText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1 text-[12.5px] leading-relaxed">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        const parts = line.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={i} className="break-words">
            {parts.map((part, j) => {
              if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
                return (
                  <strong key={j} className="font-bold">
                    {part.slice(2, -2)}
                  </strong>
                );
              }
              return <span key={j}>{part}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
}

function MiniGuideCard({
  guide,
  status,
  onOpenGuide,
}: {
  guide: AIChatGuide;
  status?: 'opened' | 'denied' | null;
  onOpenGuide: (guide: AIChatGuide) => void;
}) {
  return (
    <div className="mt-2 rounded-xl border border-[#93C5FD] bg-[#EFF6FF] p-2.5 text-[#0F172A]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#0F2147]">
            <Compass className="h-3 w-3" />
            {status === 'opened' ? 'Opened & highlighted' : status === 'denied' ? 'Access restricted' : 'Page guide'}
          </p>
          <p className="truncate text-[12px] font-extrabold text-[#0F172A]">{guide.label}</p>
          {guide.menu_path ? (
            <p className="text-[10.5px] font-semibold text-[#475569]">{guide.menu_path}</p>
          ) : null}
        </div>
      </div>

      {status === 'denied' ? (
        <p className="mt-1.5 text-[11px] font-semibold text-amber-800">
          Your role does not have permission to open this page.
        </p>
      ) : (
        <button
          type="button"
          onClick={() => onOpenGuide(guide)}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F2147] px-2.5 py-1.5 text-[11.5px] font-bold text-white shadow-xs transition hover:bg-[#1B3263] active:scale-[0.98]"
        >
          <Navigation className="h-3 w-3" />
          {status === 'opened' ? 'Show highlight again' : 'Open & guide me'}
        </button>
      )}
    </div>
  );
}

export function FloatingAIChatbot() {
  const { user } = useAuth();
  const { openGuide } = useAIGuide();
  const {
    messages,
    isLoading,
    autoNav,
    setAutoNav,
    canSummarize,
    sendQuestion: sendSessionQuestion,
    summarizeSession,
    clearSession,
  } = useAIChatSession();
  const navigate = useNavigate();
  const dialogTitleId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const canUseAI = hasPermission(user?.role, 'ai_query_use');

  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        launcherRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  if (!canUseAI) return null;

  function triggerGuide(guide: AIChatGuide) {
    openGuide(guide, { navigate: true });
    // On narrow mobile screens collapse the drawer so the user sees the highlighted control clearly.
    if (window.innerWidth < 768) {
      setIsOpen(false);
    }
  }

  async function sendQuestion(raw?: string) {
    const finalQuestion = (raw ?? question).trim();
    if (!finalQuestion || isLoading) return;

    setQuestion('');
    await sendSessionQuestion(finalQuestion, {
      allowAutoNav: autoNav,
      onAutoNavOpened: () => {
        if (window.innerWidth < 768) {
          setIsOpen(false);
        }
      },
    });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendQuestion();
  }

  return (
    <>
      {/* Floating Chat Panel (bottom-right) */}
      {isOpen ? (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby={dialogTitleId}
          className="ai-chatbot-panel fixed bottom-[76px] right-5 z-50 flex h-[540px] max-h-[calc(100dvh-7.5rem)] w-[378px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-[#132B56]/25 bg-white shadow-[0_24px_64px_rgba(6,17,36,0.34)] lg:bottom-[100px]"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-gradient-to-r from-[#061124] via-[#0C1E3F] to-[#132B56] px-4 py-3 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <div className="flex min-w-0 items-center gap-3">
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-white/15 to-white/5 ring-1 ring-white/20 shadow-inner">
                <Bot className="h-[18px] w-[18px] text-white" />
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0A1A36] bg-[#22C55E]" />
              </span>
              <div className="min-w-0">
                <h2 id={dialogTitleId} className="truncate text-[14px] font-bold leading-tight tracking-[-0.01em] text-white">
                  AI Query Assistant
                </h2>
                <p className="truncate text-[10.5px] font-medium text-blue-100/75">
                  System guide &amp; live data copilot
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  navigate('/ai-search');
                }}
                title="Open full AI Query page (keeps this chat)"
                aria-label="Open full AI Query page"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-blue-100/80 transition hover:bg-white/15 hover:text-white active:scale-95"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={clearSession}
                title="Clear conversation"
                aria-label="Clear conversation"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-blue-100/80 transition hover:bg-white/15 hover:text-white active:scale-95"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <span className="mx-0.5 h-4 w-px bg-white/15" aria-hidden="true" />
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  launcherRef.current?.focus();
                }}
                title="Close AI Assistant"
                aria-label="Close AI Assistant"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-blue-100/80 transition hover:bg-white/15 hover:text-white active:scale-95"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Auto-navigate & Summarize control bar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-[#F1F5F9]/80 px-3.5 py-1.5 text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-slate">
              <Sparkles className="h-3 w-3 shrink-0 text-[#0C1E3F]" />
              <span className="truncate">Auto-open &amp; highlight</span>
            </span>
            <div className="flex shrink-0 items-center gap-2">
              {canSummarize ? (
                <button
                  type="button"
                  onClick={() => void summarizeSession()}
                  title="Summarize this entire chat session"
                  className="inline-flex items-center gap-1 rounded-md border border-[#132B56]/20 bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#0C1E3F] shadow-sm transition hover:border-[#132B56]/40 hover:bg-[#EFF6FF]"
                >
                  <FileText className="h-2.5 w-2.5" />
                  Summarize
                </button>
              ) : null}
              <button
                type="button"
                role="switch"
                aria-checked={autoNav}
                onClick={() => setAutoNav((v) => !v)}
                className={`relative inline-flex items-center rounded-full transition ${
                  autoNav ? 'bg-[#0C1E3F]' : 'bg-slate-300'
                }`}
                style={{ height: '18px', width: '32px' }}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition ${
                    autoNav ? 'translate-x-[15px]' : 'translate-x-[2px]'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#F8FAFC] p-3.5">
            {messages.length === 0 ? (
              <div className="space-y-3 py-3">
                <div className="rounded-2xl border border-line bg-white p-3.5 shadow-xs">
                  <p className="text-[13px] font-bold text-graphite">Ask me anything about your business</p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-slate">
                    Ask where any setting is (like colour theme, font, zoom, or invoice prefix) and I will{' '}
                    <span className="font-semibold text-[#0F2147]">open the page and highlight it</span> — or ask
                    for live sales, GST, and stock data.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-muted">Try asking</p>
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendQuestion(prompt)}
                      className="flex w-full items-center justify-between rounded-xl border border-line bg-white px-3 py-2 text-left text-[12px] font-semibold text-graphite shadow-xs transition hover:border-[#0F2147]/50 hover:bg-[#EFF6FF] hover:text-[#0F2147]"
                    >
                      <span className="truncate">{prompt}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-gradient-to-br from-[#0F244A] to-[#08152C] px-3.5 py-2 text-[12.5px] font-medium text-white shadow-xs">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-line bg-white p-3 text-graphite shadow-xs">
                      {msg.response?.title && msg.response.type !== 'text' ? (
                        <p className="mb-1 text-[12.5px] font-extrabold text-graphite">{msg.response.title}</p>
                      ) : null}

                      <RichText text={msg.content} />

                      {/* Mini KPI Cards */}
                      {msg.response?.type === 'card' && msg.response.cards?.length ? (
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          {msg.response.cards.slice(0, 4).map((c, idx) => (
                            <div key={`${c.label}-${idx}`} className="rounded-xl border border-line bg-[#F8FAFC] p-2">
                              <p className="truncate text-[9.5px] font-bold uppercase tracking-wider text-muted">
                                {c.label}
                              </p>
                              <p className="mt-0.5 text-[14px] font-extrabold text-graphite">
                                {formatCell(c.value)}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Compact Table Preview */}
                      {(msg.response?.type === 'table' || msg.response?.type === 'chart') &&
                      msg.response.columns?.length &&
                      msg.response.rows?.length ? (
                        <div className="mt-2 overflow-hidden rounded-xl border border-line">
                          <div className="max-h-40 overflow-auto">
                            <table className="min-w-full text-left text-[11px]">
                              <thead className="sticky top-0 bg-[#F1F5F9] text-[10px] uppercase text-slate">
                                <tr>
                                  {msg.response.columns.slice(0, 5).map((col) => (
                                    <th key={col} className="whitespace-nowrap px-2 py-1.5 font-bold">
                                      {col}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {msg.response.rows.slice(0, 6).map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {msg.response!.columns!.slice(0, 5).map((col, cIdx) => (
                                      <td key={`${rIdx}-${col}`} className="whitespace-nowrap px-2 py-1 text-graphite">
                                        {formatCell(row[cIdx])}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {msg.response.rows.length > 6 || msg.response.type === 'chart' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setIsOpen(false);
                                navigate('/ai-search');
                              }}
                              className="flex w-full items-center justify-center gap-1 border-t border-line bg-[#F8FAFC] py-1.5 text-[10.5px] font-bold text-[#0F2147] hover:bg-[#EFF6FF]"
                            >
                              Open full {msg.response.type === 'chart' ? 'chart' : `table (${msg.response.rows.length} rows)`}
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Clarification Options */}
                      {msg.response?.type === 'clarification' && msg.response.clarification?.options?.length ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {msg.response.clarification.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => void sendQuestion(opt)}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 transition hover:bg-amber-100"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {/* Guide Card with live navigation & spotlight */}
                      {msg.response?.guide ? (
                        <MiniGuideCard
                          guide={msg.response.guide}
                          status={msg.autoNavStatus}
                          onOpenGuide={triggerGuide}
                        />
                      ) : msg.response?.actions?.length ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {msg.response.actions.slice(0, 2).map((act, idx) => (
                            <button
                              key={`${act.url}-${idx}`}
                              type="button"
                              onClick={() => {
                                if (act.type === 'navigate' && isSafeInternalPath(act.url)) {
                                  navigate(act.url);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#0F2147]/30 bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-bold text-[#0F2147] hover:bg-[#DBEAFE]"
                            >
                              {act.label}
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              ))
            )}

            {isLoading ? (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-[#0F2147]/20 bg-white px-3.5 py-2.5 text-[12px] font-semibold text-slate shadow-xs">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0F2147]" />
                  Thinking & checking app guide...
                </div>
              </div>
            ) : null}
            <div ref={scrollEndRef} />
          </div>

          {/* Input */}
          <form onSubmit={handleSubmit} className="shrink-0 border-t border-line bg-white p-2.5">
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={isLoading}
                placeholder="Ask about any setting, page, or data..."
                className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[12.5px] font-medium text-[#0F172A] placeholder:text-[#64748B] outline-none transition focus:border-[#0F2147] focus:bg-white focus:ring-2 focus:ring-[#0F2147]/15"
              />
              <button
                type="submit"
                disabled={isLoading || !question.trim()}
                aria-label="Send message"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#132B56] to-[#061124] text-white shadow-sm transition hover:from-[#1B3A70] hover:to-[#0C1E3F] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {/* Small Floating AI Chatbot Launcher Button (bottom-right corner) */}
      <button
        ref={launcherRef}
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-label={isOpen ? 'Close AI Query Assistant' : 'Open AI Query Assistant'}
        title="AI Query Assistant"
        className="ai-chatbot-launcher fixed bottom-5 right-5 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#132B56] to-[#061124] text-white shadow-[0_8px_24px_rgba(6,17,36,0.45)] ring-2 ring-white/80 transition duration-200 hover:scale-105 hover:shadow-[0_10px_30px_rgba(12,30,63,0.6)] active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0C1E3F] lg:bottom-11"
      >
        {isOpen ? (
          <X className="h-5 w-5" />
        ) : (
          <>
            <Bot className="h-5 w-5" />
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-[#22C55E]"
            />
          </>
        )}
      </button>
    </>
  );
}
