# ScentBeam gold emblem → silver PWA launch

Implement the silver version in the sister app. Keep the original transparent logo, its proportions, the single expanding ring and the quick settle. The silver palette is proposed. The gold source and PNG are included below so this file can travel alone.

## What actually runs

Paths are relative to artifacts/scent-cast/. The manifest (public/site.webmanifest) starts at /. The Apple startup images linked in index.html are static. src/main.tsx mounts App inside BrowserRouter and LazyMotion. In src/App.tsx, transitionVisible starts false and activeRouteRef starts at the current pathname plus search. A change to that signature warms the emblem, increments animationKey and shows PageTransitionOverlay. An unchanged first route does not trigger it. The launch wrapper below deliberately adds a first-mount trigger after JavaScript starts. It cannot animate the OS splash.

| Detail | Gold original | Silver proposal |
| --- | --- | --- |
| Emblem | Original 192 × 192 transparent PNG | Same PNG, grayscale and 1.12× brightness on the image only |
| Ring and halo | #D4AF37 | #C0C0C0 |
| Backdrop center → edge | #120B03 → #030201 | #0C0E12 → #020305 |
| Fade-only backdrop | #100A02 → #030201 | #0A0C10 → #020305 |
| Standard | 92 px logo, 136 px ring | Identical |
| Compact | 76 px logo, 112 px ring | Identical |
| Reduced motion | 78 px logo, opacity only | Identical |

Both moving profiles run for 340 ms with no rotation. Bloom and outer ring stay disabled. For navigation parity, the original caller swaps routes after 96 ms (72 ms on the low-motion budget), waits two animation frames after commit, then hides after the greater of the remaining 200 ms minimum and 48 ms (240 ms and 32 ms on the low-motion budget). Those timers are separate from the keyframes.

## Install the silver version

1. Extract the PNG using the final section. Keep the transparent background. If using a precolored silver export instead, update EMBLEM and remove both image filters.
2. Use React, framer-motion and Tailwind. Without Tailwind, replace the fixed overlay classes on both branches with fixed positioning, inset 0, z-index 9999, display flex, centered alignment on both axes and pointer-events auto.
3. Save the next two blocks as adjacent files. Mount <LaunchOverlay /> once alongside the app inside the persistent root, outside route switches. Keep the app rendering underneath. Reuse an existing LazyMotion provider if present. Preload the PNG in the document head with rel="preload" as="image" and the same URL as EMBLEM to avoid a blank first frame.
4. Pass compact for low-budget devices and fadeOnly for the equivalent of the original iPad Safari performance mode. These props replace src/lib/platform.ts detection. The system reduced-motion preference still works automatically. The easing from src/lib/motion.ts is inlined.
5. Compare on the same background. The logo should scale from 0.76 to 1.02 to 0.99 to 1, with one fading ring and no gold pixels. Check that reduced motion only fades and the overlay releases input on exit. The wrapper uses a fixed 340 ms before exit, independent of network readiness.

### PageTransitionOverlay.tsx — silver

```tsx
import React, { useEffect, type CSSProperties } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
const SCENT_EASE_OUT = [0.22, 1, 0.36, 1] as const;

type Budget = { compact?: boolean; fadeOnly?: boolean };

const EMBLEM = '/icons/transparent-emblem/scentbeam-emblem-192x192.png';
const SILVER = '192, 192, 192';

let emblemWarmPromise: Promise<void> | null = null;

export function warmTransitionEmblem(): Promise<void> | undefined {
  if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;

  const existingPreload = document.querySelector<HTMLLinkElement>(`link[rel="preload"][href="${EMBLEM}"]`);
  if (!existingPreload) {
    const preload = document.createElement('link');
    preload.rel = 'preload';
    preload.as = 'image';
    preload.href = EMBLEM;
    (preload as HTMLLinkElement & { fetchPriority?: 'high' }).fetchPriority = 'high';
    document.head.appendChild(preload);
  }

  if (emblemWarmPromise) return emblemWarmPromise;

  const image = new Image();
  image.decoding = 'async';
  (image as HTMLImageElement & { fetchPriority?: 'high' }).fetchPriority = 'high';

  emblemWarmPromise = new Promise<void>((resolve) => {
    let settled = false;
    const finish = (retryNextTime = false) => {
      if (settled) return;
      settled = true;
      if (retryNextTime) emblemWarmPromise = null;
      resolve();
    };

    image.onload = () => finish();
    image.onerror = () => finish(true);
    image.src = EMBLEM;

    if (typeof image.decode === 'function') {
      image.decode().then(() => finish()).catch(() => undefined);
    }
  });

  return emblemWarmPromise;
}

interface PageTransitionOverlayProps extends Budget {
  visible: boolean;
  animationKey: number;
}

interface MotionProfile {
  duration: number;
  // Cover (fade-in) must finish before App.tsx swaps the route at `coverMs`, or
  // the page change flashes through the still-translucent overlay.
  coverDuration: number;
  // Reveal (fade-out) — the new route is already painted underneath, so this is
  // a soft uncover rather than a hard cut.
  revealDuration: number;
  emblemSize: number;
  bloomSize: number;
  innerRingSize: number;
  outerRingSize: number;
  bloomScale: number[];
  bloomOpacity: number[];
  innerRingScale: number[];
  innerRingOpacity: number[];
  outerRingScale: number[];
  outerRingOpacity: number[];
  emblemRotate: number[];
  emblemScale: number[];
  showBloom: boolean;
  showOuterRing: boolean;
}

const fullMotionProfile: MotionProfile = {
  duration: 0.34,
  coverDuration: 0.08,
  revealDuration: 0.14,
  emblemSize: 92,
  bloomSize: 192,
  innerRingSize: 136,
  outerRingSize: 176,
  bloomScale: [0.28, 0.96, 1.2],
  bloomOpacity: [0, 0.12, 0],
  innerRingScale: [0.36, 1, 1.42],
  innerRingOpacity: [0, 0.42, 0],
  outerRingScale: [0.42, 1.06, 1.58],
  outerRingOpacity: [0, 0.18, 0],
  emblemRotate: [0, 0, 0],
  emblemScale: [0.76, 1.02, 0.99, 1],
  showBloom: false,
  showOuterRing: false,
};

const compactMotionProfile: MotionProfile = {
  duration: 0.34,
  coverDuration: 0.06,
  revealDuration: 0.2,
  emblemSize: 76,
  bloomSize: 160,
  innerRingSize: 112,
  outerRingSize: 136,
  bloomScale: [0.3, 0.92, 1.24],
  bloomOpacity: [0, 0.12, 0],
  innerRingScale: [0.6, 1, 1.24],
  innerRingOpacity: [0, 0.28, 0],
  outerRingScale: [0.66, 1, 1.2],
  outerRingOpacity: [0, 0.1, 0],
  emblemRotate: [0, 0, 0],
  emblemScale: [0.9, 1.03, 0.99, 1],
  showBloom: false,
  showOuterRing: false,
};

const overlayStyle: CSSProperties = {
  background:
    'radial-gradient(ellipse 55% 50% at 50% 50%, rgba(12, 14, 18, 0.96) 0%, rgba(2, 3, 5, 0.985) 100%)',
  contain: 'layout paint',
  isolation: 'isolate',
  transform: 'translate3d(0, 0, 0)',
  willChange: 'opacity',
};

const reducedOverlayStyle: CSSProperties = {
  background:
    'radial-gradient(ellipse 55% 50% at 50% 50%, rgba(10, 12, 16, 0.94) 0%, rgba(2, 3, 5, 0.97) 100%)',
  contain: 'layout paint',
  isolation: 'isolate',
};

export const PageTransitionOverlay: React.FC<PageTransitionOverlayProps> = ({
  compact = false, fadeOnly = false,
  visible,
  animationKey,
}) => {
  const reduceMotion = useReducedMotion();
  const forceFade = fadeOnly;
  const lowRenderBudget = compact || fadeOnly;
  const profile = lowRenderBudget ? compactMotionProfile : fullMotionProfile;

  useEffect(() => {
    void warmTransitionEmblem();
  }, []);

  useEffect(() => {
    if (visible) void warmTransitionEmblem();
  }, [visible]);

  const reducedContent = (
    <m.div
      key={animationKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.18, ease: 'easeInOut' } }}
      transition={{ duration: 0.12, ease: 'easeOut' }}
      className="fixed inset-0 z-[9999] flex items-center justify-center pointer-events-auto"
      style={reducedOverlayStyle}
      data-page-transition-overlay="true"
      aria-hidden="true"
      role="presentation"
    >
      <img
        src={EMBLEM}
        alt=""
        draggable={false}
        decoding="async"
        fetchPriority="high"
        style={{ width: 78, height: 78, filter: 'grayscale(1) brightness(1.12)', userSelect: 'none' }}
      />
    </m.div>
  );

  const fullContent = (
    <m.div
      key={animationKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: profile.revealDuration, ease: 'easeInOut' } }}
      transition={{ duration: profile.coverDuration, ease: 'easeOut' }}
      className="fixed inset-0 z-[9999] flex items-center justify-center pointer-events-auto"
      style={overlayStyle}
      data-page-transition-overlay="true"
      aria-hidden="true"
      role="presentation"
    >
          {profile.showBloom ? (
            <m.div
              initial={{ scale: profile.bloomScale[0], opacity: 0 }}
              animate={{
                scale: profile.bloomScale,
                opacity: profile.bloomOpacity,
              }}
              transition={{ duration: profile.duration, times: [0, 0.38, 1], ease: 'easeOut' }}
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: profile.bloomSize,
                height: profile.bloomSize,
                borderRadius: '50%',
                background: `radial-gradient(circle, rgba(${SILVER}, 0.72) 0%, rgba(${SILVER}, 0.2) 42%, transparent 72%)`,
                pointerEvents: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          ) : null}

          <m.div
            initial={{ scale: profile.innerRingScale[0], opacity: 0, rotate: 0 }}
            animate={{
              scale: profile.innerRingScale,
              opacity: profile.innerRingOpacity,
              rotate: [0, 0, 0],
            }}
            transition={{ duration: profile.duration, times: [0, 0.46, 1], ease: SCENT_EASE_OUT }}
            aria-hidden="true"
            style={{
              position: 'absolute',
              width: profile.innerRingSize,
              height: profile.innerRingSize,
              borderRadius: '50%',
              border: `1px solid rgba(${SILVER}, 0.54)`,
              borderLeftColor: `rgba(${SILVER}, 0.16)`,
              borderBottomColor: `rgba(${SILVER}, 0.12)`,
              pointerEvents: 'none',
              transform: 'translate3d(0, 0, 0)',
              willChange: 'transform, opacity',
            }}
          />

          {profile.showOuterRing ? (
            <m.div
              initial={{ scale: profile.outerRingScale[0], opacity: 0, rotate: 34 }}
              animate={{
                scale: profile.outerRingScale,
                opacity: profile.outerRingOpacity,
                rotate: [34, -42, -108],
              }}
              transition={{ duration: profile.duration, delay: 0.04, times: [0, 0.42, 1], ease: 'easeOut' }}
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: profile.outerRingSize,
                height: profile.outerRingSize,
                borderRadius: '50%',
                border: `0.5px solid rgba(${SILVER}, 0.26)`,
                borderRightColor: `rgba(${SILVER}, 0.08)`,
                pointerEvents: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          ) : null}

          <m.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: [0, 1, 1], scale: [0.92, 1.01, 1] }}
            transition={{ duration: profile.duration, times: [0, 0.24, 1], ease: SCENT_EASE_OUT }}
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'grid',
              placeItems: 'center',
              width: profile.emblemSize + 30,
              height: profile.emblemSize + 30,
              borderRadius: '50%',
              background: `radial-gradient(circle, rgba(${SILVER}, 0.12) 0%, rgba(${SILVER}, 0.04) 46%, transparent 70%)`,
              transform: 'translate3d(0, 0, 0)',
              willChange: 'transform, opacity',
            }}
          >
            <m.img
              src={EMBLEM}
              alt=""
              draggable={false}
              decoding="async"
              fetchPriority="high"
              initial={{ opacity: 0, scale: profile.emblemScale[0], rotate: profile.emblemRotate[0] }}
              animate={{
                opacity: [0, 1, 1, 0.98],
                scale: profile.emblemScale,
                rotate: profile.emblemRotate,
              }}
              transition={{
                opacity: { duration: 0.34, ease: 'easeOut' },
                scale: {
                  duration: profile.duration,
                  times: [0, 0.2, 0.68, 1],
                  ease: 'easeInOut',
                },
                rotate: {
                  duration: profile.duration - 0.12,
                  ease: [0.18, 0.82, 0.28, 1],
                },
              }}
              style={{
                width: profile.emblemSize,
                height: profile.emblemSize,
                filter: 'grayscale(1) brightness(1.12)', userSelect: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          </m.div>
    </m.div>
  );

  return (
    <AnimatePresence>
      {visible ? (reduceMotion || forceFade ? reducedContent : fullContent) : null}
    </AnimatePresence>
  );
};
```

### LaunchOverlay.tsx — new first-mount trigger

```tsx
import React, { useEffect, useState } from 'react';
import { LazyMotion, domAnimation } from 'framer-motion';
import { PageTransitionOverlay } from './PageTransitionOverlay';

export function LaunchOverlay({ compact = false, fadeOnly = false } = {}) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(false), 340);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <LazyMotion features={domAnimation} strict>
      <PageTransitionOverlay visible={visible} animationKey={0}
        compact={compact} fadeOnly={fadeOnly} />
    </LazyMotion>
  );
}
```

## Gold reference only

Original src/components/PageTransitionOverlay.tsx. Do not install both versions under the same name.

```tsx
import React, { useEffect, useRef, type CSSProperties } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import { SCENT_EASE_OUT } from '@/lib/motion';
import { isIpadSafariPerformanceMode, isLowRenderBudget } from '@/lib/platform';

const EMBLEM = '/icons/transparent-emblem/scentbeam-emblem-192x192.png';
const GOLD = '212, 175, 55';

let emblemWarmPromise: Promise<void> | null = null;

export function warmTransitionEmblem(): Promise<void> | undefined {
  if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;

  const existingPreload = document.querySelector<HTMLLinkElement>(`link[rel="preload"][href="${EMBLEM}"]`);
  if (!existingPreload) {
    const preload = document.createElement('link');
    preload.rel = 'preload';
    preload.as = 'image';
    preload.href = EMBLEM;
    (preload as HTMLLinkElement & { fetchPriority?: 'high' }).fetchPriority = 'high';
    document.head.appendChild(preload);
  }

  if (emblemWarmPromise) return emblemWarmPromise;

  const image = new Image();
  image.decoding = 'async';
  (image as HTMLImageElement & { fetchPriority?: 'high' }).fetchPriority = 'high';

  emblemWarmPromise = new Promise<void>((resolve) => {
    let settled = false;
    const finish = (retryNextTime = false) => {
      if (settled) return;
      settled = true;
      if (retryNextTime) emblemWarmPromise = null;
      resolve();
    };

    image.onload = () => finish();
    image.onerror = () => finish(true);
    image.src = EMBLEM;

    if (typeof image.decode === 'function') {
      image.decode().then(() => finish()).catch(() => undefined);
    }
  });

  return emblemWarmPromise;
}

interface PageTransitionOverlayProps {
  visible: boolean;
  animationKey: number;
}

interface MotionProfile {
  duration: number;
  // Cover (fade-in) must finish before App.tsx swaps the route at `coverMs`, or
  // the page change flashes through the still-translucent overlay.
  coverDuration: number;
  // Reveal (fade-out) — the new route is already painted underneath, so this is
  // a soft uncover rather than a hard cut.
  revealDuration: number;
  emblemSize: number;
  bloomSize: number;
  innerRingSize: number;
  outerRingSize: number;
  bloomScale: number[];
  bloomOpacity: number[];
  innerRingScale: number[];
  innerRingOpacity: number[];
  outerRingScale: number[];
  outerRingOpacity: number[];
  emblemRotate: number[];
  emblemScale: number[];
  showBloom: boolean;
  showOuterRing: boolean;
}

const fullMotionProfile: MotionProfile = {
  duration: 0.34,
  coverDuration: 0.08,
  revealDuration: 0.14,
  emblemSize: 92,
  bloomSize: 192,
  innerRingSize: 136,
  outerRingSize: 176,
  bloomScale: [0.28, 0.96, 1.2],
  bloomOpacity: [0, 0.12, 0],
  innerRingScale: [0.36, 1, 1.42],
  innerRingOpacity: [0, 0.42, 0],
  outerRingScale: [0.42, 1.06, 1.58],
  outerRingOpacity: [0, 0.18, 0],
  emblemRotate: [0, 0, 0],
  emblemScale: [0.76, 1.02, 0.99, 1],
  showBloom: false,
  showOuterRing: false,
};

const compactMotionProfile: MotionProfile = {
  duration: 0.34,
  coverDuration: 0.06,
  revealDuration: 0.2,
  emblemSize: 76,
  bloomSize: 160,
  innerRingSize: 112,
  outerRingSize: 136,
  bloomScale: [0.3, 0.92, 1.24],
  bloomOpacity: [0, 0.12, 0],
  innerRingScale: [0.6, 1, 1.24],
  innerRingOpacity: [0, 0.28, 0],
  outerRingScale: [0.66, 1, 1.2],
  outerRingOpacity: [0, 0.1, 0],
  emblemRotate: [0, 0, 0],
  emblemScale: [0.9, 1.03, 0.99, 1],
  showBloom: false,
  showOuterRing: false,
};

const overlayStyle: CSSProperties = {
  background:
    'radial-gradient(ellipse 55% 50% at 50% 50%, rgba(18, 11, 3, 0.96) 0%, rgba(3, 2, 1, 0.985) 100%)',
  contain: 'layout paint',
  isolation: 'isolate',
  transform: 'translate3d(0, 0, 0)',
  willChange: 'opacity',
};

const reducedOverlayStyle: CSSProperties = {
  background:
    'radial-gradient(ellipse 55% 50% at 50% 50%, rgba(16, 10, 2, 0.94) 0%, rgba(3, 2, 1, 0.97) 100%)',
  contain: 'layout paint',
  isolation: 'isolate',
};

export const PageTransitionOverlay: React.FC<PageTransitionOverlayProps> = ({
  visible,
  animationKey,
}) => {
  const reduceMotion = useReducedMotion();
  const iPadSafariPerformanceMode = useRef(isIpadSafariPerformanceMode()).current;
  const lowRenderBudget = useRef(isLowRenderBudget() || iPadSafariPerformanceMode).current;
  const profile = lowRenderBudget ? compactMotionProfile : fullMotionProfile;

  useEffect(() => {
    void warmTransitionEmblem();
  }, []);

  useEffect(() => {
    if (visible) void warmTransitionEmblem();
  }, [visible]);

  const reducedContent = (
    <m.div
      key={animationKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.18, ease: 'easeInOut' } }}
      transition={{ duration: 0.12, ease: 'easeOut' }}
      className="fixed inset-0 z-[9999] flex items-center justify-center pointer-events-auto"
      style={reducedOverlayStyle}
      data-page-transition-overlay="true"
      aria-hidden="true"
      role="presentation"
    >
      <img
        src={EMBLEM}
        alt=""
        draggable={false}
        decoding="async"
        fetchPriority="high"
        style={{ width: 78, height: 78, userSelect: 'none' }}
      />
    </m.div>
  );

  const fullContent = (
    <m.div
      key={animationKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: profile.revealDuration, ease: 'easeInOut' } }}
      transition={{ duration: profile.coverDuration, ease: 'easeOut' }}
      className="fixed inset-0 z-[9999] flex items-center justify-center pointer-events-auto"
      style={overlayStyle}
      data-page-transition-overlay="true"
      aria-hidden="true"
      role="presentation"
    >
          {profile.showBloom ? (
            <m.div
              initial={{ scale: profile.bloomScale[0], opacity: 0 }}
              animate={{
                scale: profile.bloomScale,
                opacity: profile.bloomOpacity,
              }}
              transition={{ duration: profile.duration, times: [0, 0.38, 1], ease: 'easeOut' }}
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: profile.bloomSize,
                height: profile.bloomSize,
                borderRadius: '50%',
                background: `radial-gradient(circle, rgba(${GOLD}, 0.72) 0%, rgba(${GOLD}, 0.2) 42%, transparent 72%)`,
                pointerEvents: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          ) : null}

          <m.div
            initial={{ scale: profile.innerRingScale[0], opacity: 0, rotate: 0 }}
            animate={{
              scale: profile.innerRingScale,
              opacity: profile.innerRingOpacity,
              rotate: [0, 0, 0],
            }}
            transition={{ duration: profile.duration, times: [0, 0.46, 1], ease: SCENT_EASE_OUT }}
            aria-hidden="true"
            style={{
              position: 'absolute',
              width: profile.innerRingSize,
              height: profile.innerRingSize,
              borderRadius: '50%',
              border: `1px solid rgba(${GOLD}, 0.54)`,
              borderLeftColor: `rgba(${GOLD}, 0.16)`,
              borderBottomColor: `rgba(${GOLD}, 0.12)`,
              pointerEvents: 'none',
              transform: 'translate3d(0, 0, 0)',
              willChange: 'transform, opacity',
            }}
          />

          {profile.showOuterRing ? (
            <m.div
              initial={{ scale: profile.outerRingScale[0], opacity: 0, rotate: 34 }}
              animate={{
                scale: profile.outerRingScale,
                opacity: profile.outerRingOpacity,
                rotate: [34, -42, -108],
              }}
              transition={{ duration: profile.duration, delay: 0.04, times: [0, 0.42, 1], ease: 'easeOut' }}
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: profile.outerRingSize,
                height: profile.outerRingSize,
                borderRadius: '50%',
                border: `0.5px solid rgba(${GOLD}, 0.26)`,
                borderRightColor: `rgba(${GOLD}, 0.08)`,
                pointerEvents: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          ) : null}

          <m.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: [0, 1, 1], scale: [0.92, 1.01, 1] }}
            transition={{ duration: profile.duration, times: [0, 0.24, 1], ease: SCENT_EASE_OUT }}
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'grid',
              placeItems: 'center',
              width: profile.emblemSize + 30,
              height: profile.emblemSize + 30,
              borderRadius: '50%',
              background: `radial-gradient(circle, rgba(${GOLD}, 0.12) 0%, rgba(${GOLD}, 0.04) 46%, transparent 70%)`,
              transform: 'translate3d(0, 0, 0)',
              willChange: 'transform, opacity',
            }}
          >
            <m.img
              src={EMBLEM}
              alt=""
              draggable={false}
              decoding="async"
              fetchPriority="high"
              initial={{ opacity: 0, scale: profile.emblemScale[0], rotate: profile.emblemRotate[0] }}
              animate={{
                opacity: [0, 1, 1, 0.98],
                scale: profile.emblemScale,
                rotate: profile.emblemRotate,
              }}
              transition={{
                opacity: { duration: 0.34, ease: 'easeOut' },
                scale: {
                  duration: profile.duration,
                  times: [0, 0.2, 0.68, 1],
                  ease: 'easeInOut',
                },
                rotate: {
                  duration: profile.duration - 0.12,
                  ease: [0.18, 0.82, 0.28, 1],
                },
              }}
              style={{
                width: profile.emblemSize,
                height: profile.emblemSize,
                userSelect: 'none',
                transform: 'translate3d(0, 0, 0)',
                willChange: 'transform, opacity',
              }}
            />
          </m.div>
    </m.div>
  );

  return (
    <AnimatePresence>
      {visible ? (reduceMotion || iPadSafariPerformanceMode ? reducedContent : fullContent) : null}
    </AnimatePresence>
  );
};
```

## Original transparent PNG

Save this Markdown as PWA-LOGO-HANDOFF.md at the sister repo root. Run this Node script from that root (CommonJS). It refuses to overwrite an existing asset.

```js
const fs = require('node:fs');
const md = fs.readFileSync('PWA-LOGO-HANDOFF.md', 'utf8').replaceAll('\r', '');
const data = md.split('\nPNG_BASE64\n')[1].split('\n')[0].trim();
fs.mkdirSync('public/icons/transparent-emblem', { recursive: true });
fs.writeFileSync('public/icons/transparent-emblem/scentbeam-emblem-192x192.png', Buffer.from(data, 'base64'), { flag: 'wx' });
```

<details>
<summary>Embedded logo data</summary>

```text
PNG_BASE64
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
```

</details>
