import React from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { useModalBehavior } from '@/hooks/use-modal-behavior';
import { apiFetch } from '@/lib/apiFetch';
import { normalizeApiBaseUrl } from '@/lib/imageProxy';

const rawApiBase =
  (import.meta.env?.VITE_API_BASE_URL as string | undefined) ||
  (import.meta.env?.VITE_API_ORIGIN as string | undefined);
const API_BASE_URL = normalizeApiBaseUrl(rawApiBase);

function appApiUrl(path: string): string {
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
}

const SIGN_IN_CHECK_MS = 6_000;

/** HEAD, because the service worker can answer a GET from its offline cache. */
async function isSignInReachable(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SIGN_IN_CHECK_MS);
  try {
    const res = await apiFetch(appApiUrl('/api/healthz'), {
      method: 'HEAD',
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

interface AuthModalProps {
  onClose?: () => void;
  /** Called when the user explicitly chooses to keep browsing as a guest. */
  onContinueAsGuest?: () => void;
  title?: React.ReactNode;
  subtitle?: string;
  /** Surfaced when a prior Google sign-in attempt failed. */
  errorMessage?: string | null;
  allowDismiss?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  onClose,
  onContinueAsGuest,
  title,
  subtitle,
  errorMessage,
  allowDismiss = false,
}) => {
  const reduceMotion = useReducedMotion();
  const modalRef = React.useRef<HTMLDivElement | null>(null);
  const primaryActionRef = React.useRef<HTMLButtonElement | null>(null);
  const [checkingSignIn, setCheckingSignIn] = React.useState(false);
  const [signInUnreachable, setSignInUnreachable] = React.useState(false);
  const shownError = signInUnreachable
    ? 'Sign-in is unavailable right now. Please try again shortly.'
    : errorMessage;

  useModalBehavior({
    isOpen: true,
    containerRef: modalRef,
    initialFocusRef: primaryActionRef,
    onDismiss: allowDismiss ? onClose : undefined,
    closeOnEscape: allowDismiss,
  });

  const handleGoogleSignIn = async () => {
    if (checkingSignIn) return;
    // Signing in leaves the app for a page the API serves. With the API down
    // that lands on a dead page, or back here with no explanation, so make sure
    // it answers first.
    setSignInUnreachable(false);
    setCheckingSignIn(true);
    const reachable = await isSignInReachable();
    setCheckingSignIn(false);
    if (reachable) window.location.href = appApiUrl('/api/auth/google');
    else setSignInUnreachable(true);
  };

  const handleContinueAsGuest = () => {
    onClose?.();
    // The persistent guest banner (GuestModeBanner) is the feedback surface
    // here — a toast would vanish before most users finish reading it.
    onContinueAsGuest?.();
  };

  return (
    <m.div
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
      ref={modalRef}
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <m.div
        initial={{ opacity: 0, y: reduceMotion ? 0 : 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0.12 : 0.22 }}
        className="w-full max-w-md px-8"
      >
        <div className="flex flex-col items-center gap-10">
          <div className="opacity-60">
            <img
              src="/nav/scentbeam-nav-logo.png"
              srcSet="/nav/scentbeam-nav-logo.png 1x, /nav/scentbeam-nav-logo@2x.png 2x"
              alt="ScentBeam"
              className="h-7 w-auto"
              decoding="async"
              draggable={false}
            />
          </div>

          <div className="text-center space-y-3">
            <p className="text-[11px] uppercase tracking-[0.5em] text-white/55 font-bold">Olfactory Intelligence</p>
            <h1 id="auth-modal-title" className="font-serif italic text-4xl sm:text-5xl text-white tracking-tighter leading-tight">
              {title ?? <>Sign in to access<br />your vault</>}
            </h1>
            <p className="text-sm text-white/60 font-sans">
              {subtitle ?? 'Your fragrances are saved to your account.'}
            </p>
          </div>

          <div className="w-full space-y-4">
            {shownError ? (
              <p
                role="alert"
                className="text-center text-sm text-red-300 font-sans border border-red-400/40 bg-red-500/10 rounded-2xl px-4 py-3"
              >
                {shownError}
              </p>
            ) : null}
            <button
              ref={primaryActionRef}
              type="button"
              onClick={() => void handleGoogleSignIn()}
              aria-busy={checkingSignIn}
              className="w-full h-14 bg-white text-black font-sans font-semibold text-sm flex items-center justify-center gap-3 hover:bg-neutral-100 transition-colors rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/85 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            >
              <GoogleIcon />
              {checkingSignIn ? 'Connecting…' : 'Continue with Google'}
            </button>
            {allowDismiss && onClose ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleContinueAsGuest}
                  className="w-full h-[3.25rem] border border-white/90 bg-white/[0.28] text-white font-sans text-sm font-bold flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_10px_28px_rgba(255,255,255,0.08)] hover:border-white hover:bg-white/[0.36] transition-colors rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  Continue as guest
                </button>
                <p className="text-center text-[11px] text-white/60 font-sans">
                  No account needed — you can sign in later to save.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </m.div>
    </m.div>
  );
};

const GoogleIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
    <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 009 18z" fill="#34A853"/>
    <path d="M3.964 10.71A5.41 5.41 0 013.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 000 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
    <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 00.957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
  </svg>
);
