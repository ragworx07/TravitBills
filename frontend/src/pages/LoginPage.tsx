import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';

import { SnbLogo } from '../brand/SnbLogo';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { getGoogleClientId } from '../services/auth';
import { getApiErrorMessage } from '../utils/errors';
import { isSafeInternalPath } from '../utils/sanitize';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1';

export function LoginPage() {
  const { login, adoptAccessToken } = useAuth();
  const notify = useNotify();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [googleClientId, setGoogleClientId] = useState('');

  useEffect(() => {
    const notice = sessionStorage.getItem('auth_notice');
    if (notice) {
      notify.error(notice);
      sessionStorage.removeItem('auth_notice');
    }
  }, [notify]);

  function destination() {
    const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
    const rawTarget = from?.pathname && from.pathname !== '/login' ? `${from.pathname}${from.search || ''}` : '/';
    return isSafeInternalPath(rawTarget) ? rawTarget : '/';
  }

  useEffect(() => {
    let cancelled = false;
    void getGoogleClientId()
      .then((clientId) => {
        if (!cancelled) setGoogleClientId(clientId);
      })
      .catch(() => {
        if (!cancelled) setGoogleClientId('');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const accessToken = params.get('access_token');
    const googleError = params.get('google_error');
    if (!accessToken && !googleError) return;
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    if (googleError) {
      setErrorMessage(googleError);
      notify.error(googleError);
      return;
    }
    if (!accessToken) return;
    setLoading(true);
    void adoptAccessToken(accessToken)
      .then(() => {
        notify.success('Login successful.');
        navigate(destination(), { replace: true });
      })
      .catch((err: unknown) => {
        const msg = getApiErrorMessage(err, 'Google sign-in failed. Please try again.');
        setErrorMessage(msg);
        notify.error(msg);
      })
      .finally(() => setLoading(false));
  }, [adoptAccessToken, navigate, notify]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setErrorMessage(null);
    try {
      await login(email.trim(), password);
      notify.success('Login successful.');
      navigate(destination(), { replace: true });
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Invalid login ID or password. Please try again.');
      setErrorMessage(msg);
      notify.error(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex h-full min-h-0 min-w-0 w-full flex-1 items-start justify-center overflow-auto px-4 py-6 sm:px-8 sm:py-8 lg:px-12">
      <div className="pointer-events-none absolute -left-28 top-1/4 h-72 w-72 rounded-full bg-clay/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-sand/70 blur-3xl" />

      <div className="relative my-auto grid w-full max-w-[min(1180px,100%)] overflow-auto rounded-[32px] border border-white/80 bg-white/80 shadow-[0_28px_80px_rgba(27,27,24,0.14)] backdrop-blur-xl lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)]">
        <section className="relative hidden min-h-0 overflow-hidden bg-[#0F2147] px-8 py-10 text-white lg:flex lg:flex-col lg:justify-between xl:px-14 xl:py-12">
          <SnbLogo
            version="symbol"
            tone="onNavy"
            title=""
            className="pointer-events-none absolute -right-40 top-1/2 h-[560px] w-auto -translate-y-1/2 opacity-[0.07]"
          />

          <div className="relative flex flex-1 flex-col items-center justify-center py-8 text-center">
            <SnbLogo version="stacked" tone="onNavy" className="h-[min(15rem,34dvh)] w-auto" />
            <span className="mt-10 h-[3px] w-14 bg-[#C9A86A]" />
            <p className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-[#E8D3A2]">Billing · Inventory · Accounts</p>
          </div>

          <div className="relative flex items-center justify-center gap-2.5 text-xs text-white/70">
            <ShieldCheck size={16} className="text-[#C9A86A]" />
            <span>Private workspace for SNB Enterprises staff</span>
          </div>
        </section>

        <section className="flex min-w-0 items-center justify-center bg-white p-5 sm:p-10 md:p-12 lg:p-10 xl:p-14">
          <div className="w-full max-w-[480px]">
            <SnbLogo className="mx-auto mb-8 h-auto w-[200px] lg:hidden" />
            <div className="w-full text-center lg:text-left">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#8A6A38]">Welcome back</p>
              <h1 className="mt-3 font-display text-2xl font-semibold leading-tight text-graphite sm:text-3xl">Sign in to your account</h1>
            </div>

            <form onSubmit={handleSubmit} className="mt-7 w-full space-y-5 text-left">
              {errorMessage && (
                <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50/90 p-4 text-sm font-medium text-red-800 shadow-sm">
                  <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" />
                  <div>{errorMessage}</div>
                </div>
              )}
              <div>
                <label htmlFor="login-email" className="mb-2 block text-sm font-bold text-graphite">Login ID</label>
                <div className="relative">
                  <Mail size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate" />
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="Enter your login ID"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    required
                    className="h-14 w-full rounded-2xl border-2 border-steel bg-white pl-12 pr-4 text-base font-medium text-graphite shadow-sm placeholder:font-normal placeholder:text-slate/70 focus:border-clay focus:ring-4 focus:ring-clay/15"
                  />
                </div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-sm font-bold text-graphite">Password</label>
                  <span className="text-sm font-medium text-slate">Keep it secure</span>
                </div>
                <div className="relative">
                  <LockKeyhole size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate" />
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    required
                    className="h-14 w-full rounded-2xl border-2 border-steel bg-white pl-12 pr-12 text-base font-medium text-graphite shadow-sm placeholder:font-normal placeholder:text-slate/70 focus:border-clay focus:ring-4 focus:ring-clay/15"
                  />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((visible) => !visible)} className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-slate/55 hover:bg-sand/60 hover:text-graphite">
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="group flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#0F2147] px-4 text-sm font-bold text-white hover:bg-[#1B3263] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B08A50] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? 'Signing you in...' : 'Sign in'}
                {!loading && <ArrowRight size={18} className="transition-transform group-hover:translate-x-1" />}
              </button>
            </form>

            {googleClientId ? (
              <div className="mt-5">
                <div className="mb-4 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate/70">
                  <span className="h-px flex-1 bg-slate-200" />
                  <span>or</span>
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const origin = window.location.origin;
                    window.location.assign(`${API_URL}/auth/google/start?origin=${encodeURIComponent(origin)}`);
                  }}
                  className="flex h-14 w-full items-center justify-center gap-3 rounded-2xl border-2 border-steel bg-white text-sm font-bold text-graphite hover:border-clay disabled:opacity-60"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
                    <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1C3.4 21.3 7.4 24 12 24z" />
                    <path fill="#FBBC05" d="M5.4 14.4c-.2-.7-.4-1.4-.4-2.4s.1-1.7.4-2.4V6.5H1.4C.5 8.3 0 10.1 0 12s.5 3.7 1.4 5.5l4-3.1z" />
                    <path fill="#EA4335" d="M12 4.8c1.7 0 3.3.6 4.5 1.8l3.4-3.4C17.9 1.1 15.2 0 12 0 7.4 0 3.4 2.7 1.4 6.5l4 3.1C6.3 6.8 8.9 4.8 12 4.8z" />
                  </svg>
                  Sign in with Google
                </button>
              </div>
            ) : null}

            <div className="mt-6 flex w-full items-center gap-3 text-xs text-slate/55">
              <span className="h-px flex-1 bg-slate-200" />
              <span>Private company workspace</span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
