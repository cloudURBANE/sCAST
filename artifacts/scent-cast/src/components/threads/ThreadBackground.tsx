import { SilkSweep } from './SilkSweep';
import React, { useEffect, useRef } from 'react';
import {
  getThreadTravelSize,
  THREAD_LINES,
  threadGradientToCss,
  type ThreadLine,
} from './threadLines';
import './ThreadBackground.css';

const IPAD_CSS_LANE_SPREAD = 1.08;
const IPAD_CSS_BASE_DURATION_SECONDS = 36;
const MIN_IPAD_CSS_DURATION_SECONDS = 14;
const MAX_IPAD_CSS_DURATION_SECONDS = 84;
const IPAD_OPTIMIZED_LANE_SPREAD = 1.02;
const IPAD_OPTIMIZED_BASE_DURATION_SECONDS = 48;
const MIN_IPAD_OPTIMIZED_DURATION_SECONDS = 26;
const MAX_IPAD_OPTIMIZED_DURATION_SECONDS = 104;
const IPAD_OPTIMIZED_THREAD_IDS = new Set([
  'shadow-warp-01',
  'gold-filament-01',
  'smoke-weft-01',
  'champagne-needle-01',
  'ember-low-01',
  'gold-filament-02',
  'champagne-needle-02',
  'gold-filament-03',
  'shadow-warp-03',
  'ember-low-02',
  'gold-vertical-01',
  'champagne-vertical-01',
  'ember-vertical-01',
  'gold-vertical-02',
  'champagne-vertical-02',
  'gold-vertical-03',
  'champagne-spark-01',
  'gold-spark-01',
  'ember-spark-01',
  'champagne-spark-02',
]);
const IPAD_OPTIMIZED_THREAD_LINES = THREAD_LINES.filter((thread) => IPAD_OPTIMIZED_THREAD_IDS.has(thread.id));

function clamp(min: number, value: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Phase runs from fully offscreen to fully offscreen. Keeping it normalized
// preserves the composition across resizes and makes both directions symmetric.
function initialPhase(thread: ThreadLine): number {
  const fraction = thread.stillPositionPercent / 100;
  return thread.direction === 1 ? fraction : 1 - fraction;
}

function createThreadState(thread: ThreadLine, element: HTMLDivElement | undefined) {
  return {
    thread, element,
    phase: initialPhase(thread),
    length: getThreadTravelSize(thread),
    depth: { far: 0.54, mid: 0.78, near: 1 }[thread.depth],
    x: 0, y: 0, angle: 0, opacity: 0,
  };
}

type ThreadState = ReturnType<typeof createThreadState>;

function placeThread(state: ThreadState, width: number, height: number, time: number, dt: number, still: boolean) {
  const { thread, length, depth } = state;
  const horizontal = thread.axis === 'x';
  const span = horizontal ? width : height;
  const cross = horizontal ? height : width;
  const distance = span + length;
  const lane = thread.stillLanePercent / 100;
  const seed = lane * Math.PI * 2;
  // Nearby strands share a slow current. Short sparks overtake the long silk.
  const current = time * 0.42 + seed;
  const speed = (24 + thread.speed * 32) * depth * clamp(0.66, span / 1100, 1.14);
  state.phase = (state.phase + dt * speed * (1 + 0.12 * Math.sin(current)) / distance) % 1;
  const progress = thread.direction === 1 ? state.phase : 1 - state.phase;
  const along = still ? span * thread.stillPositionPercent / 100 : distance * progress - length / 2;
  const wave = current + progress * 4;
  const amplitude = still ? 0 : Math.min(14, cross * 0.011) * depth;
  const across = cross * lane + amplitude * (Math.sin(wave) + 0.32 * Math.sin(time * 0.73 - seed));
  state.x = horizontal ? along : across;
  state.y = horizontal ? across : along;
  state.angle = (horizontal ? 1 : -1) * amplitude * 4 * Math.cos(wave) / distance;
  const edge = Math.min(1, Math.min(progress, 1 - progress) / 0.14);
  state.opacity = thread.presence * (still ? 0.64 : edge * edge * (3 - 2 * edge) * (0.87 + 0.13 * Math.sin(wave)));
}

// Light catches only when the luminous centers pass through each other.
// A squared falloff keeps the edge of the reflection continuous.
function reflectCrossings(rows: ThreadState[], columns: ThreadState[]) {
  for (const row of rows) {
    for (const column of columns) {
      const dx = (row.x - column.x) / (row.length * 0.48);
      const dy = (row.y - column.y) / (column.length * 0.48);
      const overlap = 1 - dx * dx - dy * dy;
      if (overlap <= 0) continue;
      const glint = overlap * overlap * row.opacity * column.opacity * 0.72;
      row.opacity = Math.min(1, row.opacity + glint);
      column.opacity = Math.min(1, column.opacity + glint);
    }
  }
}

export type ThreadBackgroundFrameMetrics = {
  drawCount: number;
  now: number;
  sample: {
    id: string;
    x: number;
    y: number;
    position: number;
    opacity: number;
  } | null;
  viewport: {
    width: number;
    height: number;
    dpr: number;
  };
};

type ThreadBackgroundProps = {
  onFrame?: (metrics: ThreadBackgroundFrameMetrics) => void;
  mode?: ThreadBackgroundMode;
};

export type ThreadBackgroundMode = 'raf' | 'css-animated' | 'ipad-optimized' | 'static';

type ThreadLineStyle = React.CSSProperties & {
  '--thread-core': string;
  '--thread-filter': string;
  '--thread-lane-offset'?: string;
  '--thread-travel-size'?: string;
  '--thread-duration'?: string;
  '--thread-delay'?: string;
  '--thread-presence'?: string;
  '--thread-static-opacity'?: string;
  '--thread-static-x'?: string;
  '--thread-static-y'?: string;
};

function getThreadClassName(thread: ThreadLine, mode: ThreadBackgroundMode): string {
  return [
    'scent-thread-line',
    `scent-thread-line--mode-${mode}`,
    `scent-thread-line--axis-${thread.axis}`,
    `scent-thread-line--direction-${thread.direction === 1 ? 'forward' : 'reverse'}`,
    `scent-thread-line--tone-${thread.tone}`,
    `scent-thread-line--depth-${thread.depth}`,
  ].join(' ');
}

function getThreadStyle(thread: ThreadLine): ThreadLineStyle {
  return {
    width: `${thread.width}px`,
    height: `${thread.height}px`,
    '--thread-core': threadGradientToCss(thread.axis, thread.coreStops),
    '--thread-filter': thread.filter ?? 'none',
  };
}

function getCssAnimationDuration(thread: ThreadLine): number {
  return clamp(
    MIN_IPAD_CSS_DURATION_SECONDS,
    IPAD_CSS_BASE_DURATION_SECONDS / thread.speed,
    MAX_IPAD_CSS_DURATION_SECONDS,
  );
}

function getCssLanePercent(thread: ThreadLine): number {
  return clamp(5, 50 + (thread.stillLanePercent - 50) * IPAD_CSS_LANE_SPREAD, 95);
}

function getCssPresence(thread: ThreadLine): number {
  const toneBoost = thread.tone === 'gold' || thread.tone === 'champagne' ? 1.08 : 1;
  return clamp(0, thread.presence * toneBoost, 0.86);
}

function getCssAnimatedThreadStyle(thread: ThreadLine): ThreadLineStyle {
  const duration = getCssAnimationDuration(thread);
  const delay = -initialPhase(thread) * duration;
  const lanePercent = getCssLanePercent(thread);
  const laneUnit = thread.axis === 'x' ? 'vh' : 'vw';
  const positionUnit = thread.axis === 'x' ? 'vw' : 'vh';
  const presence = getCssPresence(thread);
  const travelSize = getThreadTravelSize(thread);

  return {
    ...getThreadStyle(thread),
    '--thread-lane-offset': `${lanePercent}${laneUnit}`,
    '--thread-travel-size': `${travelSize}px`,
    '--thread-duration': `${duration.toFixed(2)}s`,
    '--thread-delay': `${delay.toFixed(2)}s`,
    '--thread-presence': presence.toFixed(3),
    '--thread-static-opacity': (presence * 0.64).toFixed(3),
    '--thread-static-x': thread.axis === 'x' ? `${thread.stillPositionPercent}${positionUnit}` : `${lanePercent}${laneUnit}`,
    '--thread-static-y': thread.axis === 'x' ? `${lanePercent}${laneUnit}` : `${thread.stillPositionPercent}${positionUnit}`,
  };
}

function getIpadOptimizedAnimationDuration(thread: ThreadLine): number {
  return clamp(
    MIN_IPAD_OPTIMIZED_DURATION_SECONDS,
    IPAD_OPTIMIZED_BASE_DURATION_SECONDS / thread.speed,
    MAX_IPAD_OPTIMIZED_DURATION_SECONDS,
  );
}

function getIpadOptimizedThreadStyle(thread: ThreadLine): ThreadLineStyle {
  const duration = getIpadOptimizedAnimationDuration(thread);
  const delay = -initialPhase(thread) * duration;
  const lanePercent = clamp(6, 50 + (thread.stillLanePercent - 50) * IPAD_OPTIMIZED_LANE_SPREAD, 94);
  const laneUnit = thread.axis === 'x' ? 'vh' : 'vw';
  const positionUnit = thread.axis === 'x' ? 'vw' : 'vh';
  const presence = clamp(0, thread.presence * (thread.depth === 'near' ? 0.86 : 0.76), 0.66);
  const travelSize = getThreadTravelSize(thread);

  return {
    ...getThreadStyle(thread),
    '--thread-filter': 'none',
    '--thread-lane-offset': `${lanePercent}${laneUnit}`,
    '--thread-travel-size': `${travelSize}px`,
    '--thread-duration': `${duration.toFixed(2)}s`,
    '--thread-delay': `${delay.toFixed(2)}s`,
    '--thread-presence': presence.toFixed(3),
    '--thread-static-opacity': (presence * 0.72).toFixed(3),
    '--thread-static-x': thread.axis === 'x' ? `${thread.stillPositionPercent}${positionUnit}` : `${lanePercent}${laneUnit}`,
    '--thread-static-y': thread.axis === 'x' ? `${lanePercent}${laneUnit}` : `${thread.stillPositionPercent}${positionUnit}`,
  };
}

/**
 * Ambient moving thread lines.
 *
 * The iPad diagnostic harness showed the canvas production renderer's counters
 * continued while the canvas did not present motion. The DOM-transform harness
 * mode did present correctly on the same device, so production uses that
 * measured path and keeps an optional frame callback for the lab.
 */
export const ThreadBackground: React.FC<ThreadBackgroundProps> = React.memo(({ onFrame, mode = 'raf' }) => {
  const elementRefs = useRef(new Map<string, HTMLDivElement>());
  const onFrameRef = useRef(onFrame);
  const renderedThreads = mode === 'ipad-optimized' ? IPAD_OPTIMIZED_THREAD_LINES : THREAD_LINES;

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => {
    if (mode !== 'raf') return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const states = THREAD_LINES.map((thread) => createThreadState(thread, elementRefs.current.get(thread.id)));
    const reflective = states.filter(({ thread }) => thread.tone !== 'shadow' && thread.tone !== 'smoke');
    const rows = reflective.filter(({ thread }) => thread.axis === 'x');
    const columns = reflective.filter(({ thread }) => thread.axis === 'y');
    let time = 0;
    let animationFrame = 0;
    let lastTime: number | null = null;
    let cancelled = false;
    let frameCount = 0;

    const reportFrame = (now: number, sample: ThreadBackgroundFrameMetrics['sample']) => {
      frameCount += 1;
      onFrameRef.current?.({
        drawCount: frameCount,
        now,
        sample,
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        },
      });
    };

    const draw = (now = performance.now(), dt = 0) => {
      const { innerWidth: width, innerHeight: height } = window;
      const still = motionQuery.matches;
      time += dt;
      for (const state of states) placeThread(state, width, height, time, dt, still);
      if (!still) reflectCrossings(rows, columns);

      let sample: ThreadBackgroundFrameMetrics['sample'] = null;
      for (const { thread, element, x, y, angle, opacity } of states) {
        if (!element) continue;
        const left = x - thread.width / 2;
        const top = y - thread.height / 2;
        element.style.transform = `translate3d(${left}px, ${top}px, 0) rotate(${angle}rad)`;
        const alpha = opacity.toFixed(3);
        if (element.style.opacity !== alpha) element.style.opacity = alpha;
        if (onFrameRef.current && !sample && opacity > 0) {
          const position = thread.axis === 'x' ? left : top;
          sample = { id: thread.id, x: left, y: top, position, opacity };
        }
      }
      reportFrame(now, sample);
    };

    const stopLoop = () => {
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      lastTime = null;
    };

    const tick = (now: number) => {
      if (cancelled || motionQuery.matches || document.visibilityState === 'hidden') {
        stopLoop();
        return;
      }

      const dt = lastTime == null ? 0 : clamp(0, (now - lastTime) / 1000, 0.05);
      lastTime = now;
      draw(now, dt);
      animationFrame = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (cancelled || animationFrame || motionQuery.matches || document.visibilityState === 'hidden') return;
      lastTime = null;
      animationFrame = window.requestAnimationFrame(tick);
    };

    const handleResize = () => {
      if (!animationFrame) draw();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
        return;
      }
      startLoop();
    };

    const handleMotionPreferenceChange = () => {
      if (motionQuery.matches) {
        stopLoop();
        draw();
        return;
      }
      startLoop();
    };

    draw();
    startLoop();

    window.addEventListener('resize', handleResize);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (typeof motionQuery.addEventListener === 'function') {
      motionQuery.addEventListener('change', handleMotionPreferenceChange);
    } else {
      motionQuery.addListener(handleMotionPreferenceChange);
    }

    return () => {
      cancelled = true;
      stopLoop();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (typeof motionQuery.removeEventListener === 'function') {
        motionQuery.removeEventListener('change', handleMotionPreferenceChange);
      } else {
        motionQuery.removeListener(handleMotionPreferenceChange);
      }
    };
  }, [mode]);

  return (
    <div className={`scent-thread-field scent-thread-field--mode-${mode}`} aria-hidden="true">
      <SilkSweep upper />
      <SilkSweep upper={false} />
      {renderedThreads.map((thread) => (
        <div
          key={thread.id}
          className={getThreadClassName(thread, mode)}
          ref={(node) => {
            if (node) elementRefs.current.set(thread.id, node);
            else elementRefs.current.delete(thread.id);
          }}
          style={mode === 'ipad-optimized'
            ? getIpadOptimizedThreadStyle(thread)
            : mode === 'css-animated' || mode === 'static'
              ? getCssAnimatedThreadStyle(thread)
              : getThreadStyle(thread)}
        />
      ))}
    </div>
  );
});

ThreadBackground.displayName = 'ThreadBackground';

export default ThreadBackground;
