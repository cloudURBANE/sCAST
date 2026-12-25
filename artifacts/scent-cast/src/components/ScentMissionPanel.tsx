import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Eye,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  ThumbsDown,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  applyScentMissionUpdates,
  createScentMissionState,
  isScentMissionDestination,
  isScentMissionEnergy,
  type ScentMissionDestination,
  type ScentMissionEnergy,
  type ScentMissionNodeId,
  type ScentMissionRecommendation,
  type ScentMissionResponse,
  type ScentMissionState,
  type ScentWeatherRecommendation,
} from '@workspace/scent-weather-engine';
import {
  buildAgentReveal,
  buildMissionWardrobe,
  buildMissionWeather,
  findWardrobeMatch,
  missionProgress,
  missionWithDefaultsForFast,
  proposalItemToFragrance,
} from '@/lib/scentMissionClient';
import {
  BEAM_FEEDBACK_REASONS,
  humanizeBeamTool,
  loadBeamConversation,
  runBeamAgentMission,
  submitBeamFeedback,
  type BeamAgentMission,
  type BeamAgentSlots,
  type BeamCard as BeamCardData,
  type BeamProposalItem,
  type BeamSuggestion,
} from '@/lib/beamAgentClient';
import { formatAgentResponse } from '@/lib/beamMessageFormat';
import {
  classifyTurnOutcome,
  composerPlaceholderForState,
  deriveFlowState,
  formatKitTitle,
  normalizeLocation,
  parseDateLabel,
  recapLabelForOutcome,
  recommendCtaForState,
  sanitizeDestination,
  type BeamTurnOutcome,
} from '@/lib/beamAnswerContract';
import { BeamMessage } from '@/components/BeamMessage';
import { BeamCard } from '@/components/BeamCard';
import { BottleImage } from '@/components/BottleImage';
import { apiFetch } from '@/lib/apiFetch';
import type { Fragrance } from '@/components/Wardrobe';
import { effectiveWithMeItems, type WithMeState } from '@/lib/withMe';
import type { WeatherData } from '@/context/WeatherContext';
import type { CurateCollectionResult } from '@/lib/collectionCuration';
import { useDragToScroll } from '@/hooks/useDragToScroll';
import { useMarqueeSwipe } from '@/hooks/useMarqueeSwipe';
import { isBodyScrollLockActive } from '@/hooks/use-modal-behavior';
import { useCalmMotion } from '@/hooks/useCalmMotion';
import { SCENT_EASE_OUT } from '@/lib/motion';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)
  ?.trim()
  .replace(/\/+$/, '');
const SCENT_MISSION_ENDPOINT = API_BASE_URL
  ? `${API_BASE_URL}/api/scent-mission`
  : '/api/scent-mission';

type PanelMessage = {
  id: string;
  role: 'agent' | 'user' | 'system' | 'card';
  text: string;
  // A native UI card the agent surfaced this turn (role 'card'). Rendered as its
  // own conversation artifact via `BeamCard`, separate from the text answer so it
  // never affects the agent-answer/recap/scroll-anchor bookkeeping.
  card?: BeamCardData;
  // Per-turn "thinking" trail, frozen onto the agent reply it produced. Rendered
  // as a collapsible "Thought for Ns · N steps" recap ABOVE this answer (the
  // ChatGPT / Claude pattern), so each turn keeps its own steps instead of one
  // floating trail under the whole log. Absent on user/system rows and on
  // scripted replies that ran no tools.
  activity?: BeamActivityStep[];
  elapsedMs?: number | null;
  // The durable per-turn answer id (from the completed event). Present only on
  // delivered Beam answers; gates the "report this answer" feedback affordance so
  // it can attach to a real server-side record.
  answerLogId?: string;
  // The completion-contract outcome for this turn (answered / needs_more_info /
  // pending). Drives the truthful recap label and whether final-answer feedback
  // shows — a "let me search first" stall is `pending`, never `answered`.
  outcome?: BeamTurnOutcome;
};

type AgentMode = 'fast' | 'research' | 'premium';
type ToneMode = 'playful' | 'balanced' | 'premium';

type FacetId =
  | 'mood'
  | 'occasion'
  | 'season'
  | 'projection'
  | 'budget'
  | 'genderExpression'
  | 'personality'
  | 'impression'
  | 'creativeDirection';

type FacetState = Partial<Record<FacetId, string>>;

type QuickReply = {
  facet: FacetId;
  label: string;
  value: string;
  destination?: ScentMissionDestination;
  energy?: ScentMissionEnergy;
};

const MODE_OPTIONS: Array<{ id: AgentMode; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }> }> = [
  { id: 'fast', label: 'Fast', icon: Zap },
  { id: 'research', label: 'Research', icon: Sparkles },
  { id: 'premium', label: 'Premium', icon: Lock },
];

const TONE_OPTIONS: Array<{ id: ToneMode; label: string }> = [
  { id: 'playful', label: 'Playful' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'premium', label: 'Premium' },
];

const FACET_LABELS: Record<FacetId, string> = {
  mood: 'Mood',
  occasion: 'Occasion',
  season: 'Season',
  projection: 'Projection',
  budget: 'Budget',
  genderExpression: 'Expression',
  personality: 'Personality',
  impression: 'Impression',
  creativeDirection: 'Direction',
};

const QUICK_REPLIES: QuickReply[] = [
  { facet: 'occasion', label: 'Work meeting', value: 'Work', destination: 'Work' },
  { facet: 'occasion', label: 'Date night', value: 'Date', destination: 'Date' },
  { facet: 'occasion', label: 'Night out', value: 'Night Out', destination: 'Night Out' },
  { facet: 'occasion', label: 'Staying in', value: 'Staying In', destination: 'Staying In' },
  { facet: 'mood', label: 'Calm', value: 'Calm', energy: 'Calm' },
  { facet: 'mood', label: 'Focused', value: 'Focused', energy: 'Focused' },
  { facet: 'mood', label: 'Confident', value: 'Confident', energy: 'Confident' },
  { facet: 'mood', label: 'Social', value: 'Social', energy: 'Social' },
  { facet: 'season', label: 'Summer heat', value: 'Summer heat' },
  { facet: 'season', label: 'Cool weather', value: 'Cool weather' },
  { facet: 'season', label: 'Rainy day', value: 'Rainy day' },
  { facet: 'projection', label: 'Skin-close', value: 'Skin-close' },
  { facet: 'projection', label: 'Moderate trail', value: 'Moderate trail' },
  { facet: 'projection', label: 'Statement', value: 'Statement' },
  { facet: 'budget', label: 'Use my vault', value: 'Use my vault' },
  { facet: 'budget', label: 'Under $150', value: 'Under $150' },
  { facet: 'budget', label: 'No budget cap', value: 'No budget cap' },
  { facet: 'genderExpression', label: 'Feminine leaning', value: 'Feminine leaning' },
  { facet: 'genderExpression', label: 'Masculine leaning', value: 'Masculine leaning' },
  { facet: 'genderExpression', label: 'Fluid', value: 'Fluid' },
  { facet: 'personality', label: 'Minimal', value: 'Minimal' },
  { facet: 'personality', label: 'Romantic', value: 'Romantic' },
  { facet: 'personality', label: 'Sharp', value: 'Sharp' },
  { facet: 'impression', label: 'Clean', value: 'Clean' },
  { facet: 'impression', label: 'Memorable', value: 'Memorable' },
  { facet: 'impression', label: 'Soft power', value: 'Soft power' },
  { facet: 'creativeDirection', label: 'Modern classic', value: 'Modern classic' },
  { facet: 'creativeDirection', label: 'Niche texture', value: 'Niche and textured' },
  { facet: 'creativeDirection', label: 'Dark elegant', value: 'Dark elegant' },
];

const RESOLUTION_SEQUENCE: ScentMissionNodeId[] = [
  'onboarding',
  'wardrobe-sync',
  'environment-scan',
  'resolution-standard',
];

const PROGRESS_COPY: Record<ScentMissionNodeId, string> = {
  onboarding: 'Locking your intent',
  'wardrobe-sync': 'Reading your vault',
  'environment-scan': 'Checking today air',
  'resolution-standard': 'Choosing the strongest match',
  'resolution-premium': 'Previewing premium depth',
};

// Shared "settle" easing for the panel's motion — a gentle decel that reads as
// expensive rather than springy. Matches the curve used across the Beam Agent.
const SCENT_EASE = SCENT_EASE_OUT;

// Minimum time the agent's typing bubble stays up on a chat turn. The API can
// answer in well under a second, which made the reply + cues snap in before the
// user had read anything; holding a short, deliberate "thinking" beat gives the
// turn the rhythm of a real concierge instead of an instant pop.
const MIN_THINKING_MS = 700;

// Hard ceiling on a single mission request. The Beam Agent backend is not always
// reachable (or can stall), and without this the typing dots would spin forever
// with no reply ever landing. On timeout we abort the fetch and surface a real
// message so the turn always resolves.
const MISSION_TIMEOUT_MS = 20000;

// The live Beam Agent calls an LLM plus catalog/research tools, so a single turn
// can legitimately run longer than the scripted mission. Cap it well above
// MISSION_TIMEOUT_MS; on timeout we abort and fall back to the scripted path.
const BEAM_AGENT_TIMEOUT_MS = 60000;

// Shared chat-bubble shell for the agent's typing indicator (used both on first
// open and while the agent is working a turn).
const BEAM_TYPING_BUBBLE_CLASS =
  'inline-flex max-w-[92%] items-center gap-1.5 self-start rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/18 bg-[linear-gradient(180deg,rgba(255,236,183,0.055),rgba(212,175,55,0.028)_42%,rgba(0,0,0,0.2))] px-4 py-3 shadow-[inset_0_1px_0_rgba(255,236,183,0.055),0_10px_24px_rgba(0,0,0,0.22)]';

// Three dots with an organic, staggered shimmer so the agent reads as genuinely
// "thinking" rather than mechanically blinking. `still` renders them static for
// OS reduced-motion, so those users keep a visible busy indicator without the
// pulse.
const BeamTypingDots: React.FC<{ still?: boolean }> = ({ still }) => (
  <>
    {[0, 1, 2].map((dot) =>
      still ? (
        <span key={dot} className="h-1.5 w-1.5 rounded-full bg-scent-accent/70" />
      ) : (
        <m.span
          key={dot}
          className="h-1.5 w-1.5 rounded-full bg-scent-accent/70"
          animate={{ opacity: [0.3, 1, 0.3], y: [0, -3, 0], scale: [1, 1.18, 1] }}
          transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut', delay: dot * 0.22 }}
        />
      ),
    )}
  </>
);

/* --------------------------------------------------------------------------
 * Answer feedback affordance ("report this answer")
 *
 * A deliberately quiet thumbs-down sits under a delivered Beam answer. Tapping it
 * reveals a compact set of reason chips; choosing one posts the verdict (tied to
 * the answer's durable id) and the control settles into a subtle "noted" state.
 * Visually subordinate to the answer — muted text, no heavy borders, chips wrap
 * gracefully and stay tappable on mobile — so it reads as curated, not bolted on.
 * ------------------------------------------------------------------------ */

type AnswerFeedbackStatus = 'idle' | 'open' | 'submitting' | 'submitted' | 'error';

const AnswerFeedbackControl: React.FC<{
  status: AnswerFeedbackStatus;
  onOpen: () => void;
  onPick: (reasonCode: string) => void;
  /** Close the reason chips without submitting (an accidental open backs out). */
  onDismiss: () => void;
  calmMotion: boolean;
}> = ({ status, onOpen, onPick, onDismiss, calmMotion }) => {
  if (status === 'submitted') {
    return (
      <p className="mt-1 inline-flex items-center gap-1.5 pl-1 text-[11px] text-scent-text-muted/70">
        <Check size={12} className="text-scent-accent/70" aria-hidden />
        Thanks — noted. We use this to sharpen future picks.
      </p>
    );
  }

  if (status === 'idle') {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="mt-1 inline-flex items-center gap-1.5 self-start pl-1 text-[11px] text-scent-text-muted/55 transition-colors hover:text-scent-text-muted focus:outline-none focus-visible:ring-1 focus-visible:ring-scent-accent/40 rounded-full"
        aria-label="This answer missed — tell us why"
      >
        <ThumbsDown size={12} strokeWidth={1.75} aria-hidden />
        Not quite right?
      </button>
    );
  }

  // open / submitting / error: the reason chips.
  const submitting = status === 'submitting';
  return (
    <m.div
      initial={calmMotion ? false : { opacity: 0, y: -2 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: SCENT_EASE }}
      className="mt-1.5 flex flex-col gap-1.5 pl-1"
      role="group"
      aria-label="What was off about this answer?"
    >
      <span className="text-[11px] text-scent-text-muted/70">What was off?</span>
      <div className="flex flex-wrap gap-1.5">
        {BEAM_FEEDBACK_REASONS.map((reason) => (
          <button
            key={reason.code}
            type="button"
            disabled={submitting}
            onClick={() => onPick(reason.code)}
            className="min-h-10 rounded-full border border-scent-accent/18 px-3 py-1.5 scent-type-chip text-[11px] text-scent-text-muted transition-colors hover:border-scent-accent/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-scent-accent/40 disabled:opacity-45"
          >
            {reason.label}
          </button>
        ))}
        {/* A borderless escape hatch: an accidental thumbs-down tap shouldn't
            trap the chips on screen with no way back but submitting a verdict. */}
        <button
          type="button"
          disabled={submitting}
          onClick={onDismiss}
          className="min-h-10 rounded-full px-2.5 py-1.5 text-[11px] text-scent-text-muted/55 transition-colors hover:text-scent-text-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-scent-accent/40 disabled:opacity-45"
        >
          Never mind
        </button>
      </div>
      {status === 'error' ? (
        <span className="text-[11px] text-red-300/80">Couldn’t send that — tap a reason to try again.</span>
      ) : null}
    </m.div>
  );
};

/* --------------------------------------------------------------------------
 * Beam Agent live activity trail
 *
 * The Beam run streams `status` / `tool_started` / `tool_completed` events. The
 * old UI collapsed every event into ONE overwritten line and threw away the
 * grounded `tool_completed.summary` — so a real, working run read as a generic
 * spinner that flickered "Searching the catalog…" on a loop. Instead we keep an
 * ordered trail: each tool/phase is its own row that resolves from a spinner to
 * a check + the real result ("12 fragrances found", "Top match · Aventus"), so
 * the wait reads as visible, intelligent progress.
 * ------------------------------------------------------------------------ */

type BeamActivityStep = {
  id: number;
  /** Present when the row is a tool call; absent for phase/status rows. */
  tool?: string;
  label: string;
  detail?: string;
  state: 'active' | 'done';
  tone?: 'error';
};

const BEAM_ACTIVITY_BUBBLE_CLASS =
  'flex max-w-[92%] flex-col gap-1.5 self-start rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/18 bg-[linear-gradient(180deg,rgba(255,236,183,0.055),rgba(212,175,55,0.028)_42%,rgba(0,0,0,0.2))] px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,236,183,0.055),0_10px_24px_rgba(0,0,0,0.22)]';

/** Human copy for each per-fragrance curate phase. */
const CURATE_STATUS_COPY: Record<'adding' | 'curating' | 'ready' | 'failed', string> = {
  adding: 'Adding',
  curating: 'Curating',
  ready: 'Ready ·',
  failed: 'Skipped',
};

/**
 * Turn a terse server summary into premium, tool-aware copy. The server keeps
 * summaries stable + terse ("12 result(s)", "picked Aventus"); presentation copy
 * lives here so it can read naturally per tool without a backend round-trip.
 */
function beamActivityDetail(tool: string, summary: string): string | undefined {
  // Drop placeholder "unknown …" dimensions before any branch runs — the server
  // emits e.g. "4 bottles · unknown family" when it can't infer a fragrance
  // family yet, and surfacing "unknown family" reads as broken data. Single
  // segment summaries ("12 result(s)", "picked Aventus") pass through unchanged.
  const s = summary
    .split('·')
    .map((part) => part.trim())
    .filter((part) => part && !/^unknown\b/i.test(part))
    .join(' · ')
    .trim();
  if (!s || s === 'done') return undefined;
  const count = s.match(/^(\d+)\s+(?:result|item|candidate)\(s\)$/);
  if (count) {
    const n = Number(count[1]);
    if (tool === 'beam_search_catalog') {
      // Never surface a bare "0 fragrances found" — a visible zero-result tool
      // log reads as the system failing and is a trust killer. Reframe the empty
      // case as the concierge's actual next move: lean on the vault.
      return n === 0 ? 'Prioritizing your vault' : `${n} ${n === 1 ? 'fragrance' : 'fragrances'} found`;
    }
    if (tool === 'beam_get_wardrobe') return `${n} ${n === 1 ? 'bottle' : 'bottles'} in your vault`;
    // A 0-count detail/lookup is internal noise — show only the (settled) label,
    // not a scary "0 …" tally.
    if (n === 0) return undefined;
    if (tool === 'beam_get_fragrance_details') return `${n} ${n === 1 ? 'fragrance' : 'fragrances'} detailed`;
    return `${n} ${n === 1 ? 'result' : 'results'}`;
  }
  if (s.startsWith('picked ')) return `Top match · ${s.slice('picked '.length)}`;
  if (s === 'no match') return 'No clear match yet';
  if (s === 'scored vault') return 'Ranked your vault';
  // Card/kit tool summaries. "compared" is the no-overlap-number fallback for a
  // card whose row label ("Setting them side by side") already says it all;
  // "kit incomplete — retrying" and "lined up N" read as internal transcript.
  if (s === 'compared') return undefined;
  if (s === 'kit incomplete — retrying') return 'Completing the kit';
  const linedUp = s.match(/^lined up (\d+)$/);
  if (linedUp) {
    const n = Number(linedUp[1]);
    return `${n} ${n === 1 ? 'pick' : 'picks'} ready`;
  }
  // "charted Aventus" → surface just the bottle name after the row label
  // ("Charting the scent profile · Aventus"), not the lowercase verb echo.
  if (s.startsWith('charted ')) return s.slice('charted '.length);
  const sources = s.match(/^researched \((\d+) source\(s\)\)$/);
  if (sources) {
    const n = Number(sources[1]);
    return `Cross-checked ${n} ${n === 1 ? 'source' : 'sources'}`;
  }
  if (s === 'no live result') return 'No fresh data — using catalog';
  // Already-grounded summaries ("8 bottles · woody, amber", "vault is empty").
  return s;
}

/** Mark the most recent row done — a new phase/tool implies the prior one finished. */
function sealLastActiveStep(steps: BeamActivityStep[]): BeamActivityStep[] {
  if (steps.length === 0) return steps;
  const last = steps[steps.length - 1];
  if (last.state !== 'active') return steps;
  return [...steps.slice(0, -1), { ...last, state: 'done' }];
}

function pushStatusStep(steps: BeamActivityStep[], id: number, label: string): BeamActivityStep[] {
  // Collapse a repeated status (e.g. the model re-emits the same phase label).
  if (steps.length > 0 && steps[steps.length - 1].label === label) return steps;
  return [...sealLastActiveStep(steps), { id, label, state: 'active' }];
}

function pushToolStep(steps: BeamActivityStep[], id: number, tool: string): BeamActivityStep[] {
  return [...sealLastActiveStep(steps), { id, tool, label: humanizeBeamTool(tool), state: 'active' }];
}

function completeToolStep(
  steps: BeamActivityStep[],
  fallbackId: number,
  tool: string,
  summary: string,
): BeamActivityStep[] {
  const failed = summary === 'failed' || summary === 'invalid arguments';
  const detail = failed
    ? summary === 'failed'
      ? 'Step failed'
      : 'Retrying that step'
    : beamActivityDetail(tool, summary);
  const tone = failed ? ('error' as const) : undefined;
  // Resolve the most recent in-flight row for this tool.
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].tool === tool && steps[i].state === 'active') {
      const next = steps.slice();
      next[i] = { ...next[i], state: 'done', detail, tone };
      return next;
    }
  }
  return [
    ...sealLastActiveStep(steps),
    { id: fallbackId, tool, label: humanizeBeamTool(tool), state: 'done', detail, tone },
  ];
}

const BeamActivityStepRow: React.FC<{ step: BeamActivityStep; spin: boolean }> = ({
  step,
  spin,
}) => (
  <div className="flex items-start gap-2">
    <span className="mt-[2px] flex h-4 w-4 shrink-0 items-center justify-center">
      {step.state === 'active' ? (
        <Loader2 size={13} className={`text-scent-accent ${spin ? 'animate-spin' : ''}`} aria-hidden />
      ) : step.tone === 'error' ? (
        <AlertTriangle size={12} className="text-scent-accent/55" aria-hidden />
      ) : (
        <Check size={13} className="text-scent-accent" aria-hidden />
      )}
    </span>
    <span className="min-w-0 flex-1 leading-snug">
      <span
        className={`text-[12px] ${
          step.state === 'active' ? 'text-foreground' : 'text-scent-text-muted'
        }`}
      >
        {/* Drop the trailing "…" once the step has settled — an ellipsis next to a
            check reads as still-in-progress. */}
        {step.state === 'active' ? step.label : step.label.replace(/[.…]+$/, '')}
      </span>
      {step.detail ? (
        <span className="ml-1 text-[11.5px] text-scent-accent/75">· {step.detail}</span>
      ) : null}
    </span>
  </div>
);

/**
 * Condensed "thinking" trail. While the run is live it shows a single summary
 * line (the most recent step) with a Details toggle; once the run settles it
 * collapses to a quiet "Thought for Ns · N steps" recap the user can reopen —
 * the ChatGPT / Claude pattern. The full tool-by-tool list only renders when the
 * user expands it, so the conversation never gets buried under the trail.
 */
const BeamActivityTrail: React.FC<{
  steps: BeamActivityStep[];
  calmMotion: boolean;
  // Whether the small working spinner rotates. Independent of calmMotion so iPad
  // keeps a live, moving spinner while still skipping the heavy layout motion.
  spin: boolean;
  running: boolean;
  expanded: boolean;
  elapsedMs: number | null;
  // The settled turn's completion-contract outcome. When absent (live trail) the
  // label tracks the spinner; once settled it drives a truthful recap label so a
  // stalled turn never reads as "Answered".
  outcome?: BeamTurnOutcome;
  onToggleExpand: () => void;
}> = ({ steps, calmMotion, spin, running, expanded, elapsedMs, outcome, onToggleExpand }) => {
  // Per-instance body id: a transcript renders one trail per settled turn (the
  // recaps) plus the live one, so a shared constant id would duplicate across
  // the document and point every toggle's aria-controls at the first recap.
  const bodyId = React.useId();

  if (steps.length === 0) return null;

  const activeCount = steps.filter((s) => s.state === 'active').length;
  const currentStep = [...steps].reverse().find((s) => s.state === 'active') ?? steps[steps.length - 1];
  // While the run is live the header must always read as in-progress. Between a
  // tool completing and the next event — and during final answer synthesis,
  // often the longest phase — every row is momentarily 'done'; gating the
  // spinner on `activeCount > 0` flashed a check + "Answered" mid-run.
  const showSpinner = running;
  const elapsedSeconds = elapsedMs != null ? Math.max(1, Math.round(elapsedMs / 1000)) : null;
  // A completed tool trail is not necessarily a completed recommendation. The
  // settled label is keyed off the turn's real outcome (answered vs pending vs
  // clarifying), never the bare fact that the run finished.
  const summaryLabel = running
    ? activeCount > 0
      ? currentStep.label
      : 'Composing your reply…'
    : recapLabelForOutcome(outcome ?? 'answered', elapsedSeconds);

  const body = (
    <div className="mt-2.5 flex flex-col gap-2 border-t border-scent-accent/10 pt-2.5">
      {steps.map((step) => (
        <BeamActivityStepRow key={step.id} step={step} spin={spin} />
      ))}
    </div>
  );

  return (
    <m.div
      layout={calmMotion ? false : 'position'}
      initial={calmMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
      transition={{ duration: 0.24, ease: SCENT_EASE }}
      className={BEAM_ACTIVITY_BUBBLE_CLASS}
      role="status"
      aria-live="polite"
      aria-busy={running}
      aria-label="Beam Agent progress"
    >
      <div className="flex items-center gap-2">
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          {showSpinner ? (
            <Loader2 size={13} className={spin ? 'animate-spin text-scent-accent' : 'text-scent-accent'} aria-hidden />
          ) : (
            <Check size={13} className="text-scent-accent" aria-hidden />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-snug text-foreground">
          {summaryLabel}
        </span>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          aria-controls={bodyId}
          className="-mr-1 flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-scent-accent/62 transition-colors hover:text-scent-accent focus:outline-none focus-visible:ring-1 focus-visible:ring-scent-accent/50"
        >
          <span>{expanded ? 'Hide actions' : 'View agent actions'}</span>
          <ChevronDown
            size={13}
            className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {expanded ? (
          calmMotion ? (
            <div id={bodyId}>{body}</div>
          ) : (
            <m.div
              id={bodyId}
              key="activity-body"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: SCENT_EASE }}
              className="overflow-hidden"
            >
              {body}
            </m.div>
          )
        ) : null}
      </AnimatePresence>
    </m.div>
  );
};

/**
 * Recover the page viewport after the iOS soft keyboard dismisses. WebKit
 * usually restores scroll itself, but when it leaves the page scrolled up we
 * correct it — only once the keyboard-driven `visualViewport` resize has settled
 * and only if still offset, using an instant scroll. A forced `behavior:'smooth'`
 * scroll fired immediately on blur fights the native dismissal and makes the page
 * shudder, so we deliberately avoid both.
 */
function recoverViewportAfterKeyboard(): void {
  if (typeof window === 'undefined') return;
  const correct = () => {
    // While the Beam panel is open (or just closing) the body scroll-lock owns
    // scroll restoration. On iPhone it pins <body> with position:fixed, so this
    // correction is a no-op while open and, on close, would fight the lock's own
    // deferred scrollTo — a race that surfaces as a viewport jump, especially
    // after an iOS screen-lock freezes the keyboard-dismiss resize/timer and the
    // recovery lands late. Defer to the lock entirely in that window.
    if (isBodyScrollLockActive()) return;
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0 });
      return;
    }
    // `scrollY` can already be 0 while the VISUAL viewport is still panned —
    // iOS lifts the focused composer with a visual-viewport pan (it sits inside
    // a translateZ(0) containing block), and that pan sometimes survives the
    // keyboard dismissal. `scrollTo(0,0)` is then a no-op and the page stays
    // shifted/cropped ("stuck zoomed-in"). A 1px scroll bump forces WebKit to
    // re-clamp the visual viewport to the layout viewport; both writes land in
    // the same frame, so nothing visibly moves.
    const vv = window.visualViewport;
    if (vv && (vv.offsetTop > 1 || vv.offsetLeft > 1)) {
      window.scrollTo({ top: 1 });
      window.scrollTo({ top: 0 });
    }
  };
  const vv = window.visualViewport;
  if (!vv) {
    window.setTimeout(correct, 280);
    return;
  }
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    vv.removeEventListener('resize', onResize);
    correct();
  };
  const onResize = () => finish();
  vv.addEventListener('resize', onResize);
  // Fallback when no resize fires (desktop, or keyboard already gone).
  window.setTimeout(finish, 320);
}

function newMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

// W-11 follow-up: persist the live Beam session id so a page reload can reload
// the durable transcript instead of starting a fresh thread. The value is bound
// to the auth token it was created under, so a different login (or a guest) on
// the same device never rehydrates a foreign session — belt-and-braces on top of
// the endpoint's own server-side user scoping. Written only on a real Beam
// completion; cleared by an explicit "start over".
const BEAM_SESSION_STORAGE_KEY = 'scent_beam_session';

function persistBeamSession(authToken: string | null, sessionId: string | undefined): void {
  if (!authToken || !sessionId) return;
  try {
    localStorage.setItem(BEAM_SESSION_STORAGE_KEY, JSON.stringify({ token: authToken, sessionId }));
  } catch {
    /* storage unavailable (private mode / quota) — reload continuity degrades, nothing else */
  }
}

function readBeamSession(authToken: string | null): string | undefined {
  if (!authToken) return undefined;
  try {
    const raw = localStorage.getItem(BEAM_SESSION_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { token?: unknown; sessionId?: unknown };
    // Only honor a session created under the current token — never replay one
    // captured by a previous account on this device.
    if (parsed.token !== authToken || typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
      return undefined;
    }
    return parsed.sessionId;
  } catch {
    return undefined;
  }
}

function clearBeamSession(): void {
  try {
    localStorage.removeItem(BEAM_SESSION_STORAGE_KEY);
  } catch {
    /* storage unavailable — nothing to clear */
  }
}

function initialAgentMessage(itemCount: number): string {
  if (itemCount > 0) {
    // Foreshadow the cue lane so it never feels like the chips "pop up" on the
    // user — the agent says it will offer taps, then they appear just beneath.
    return 'Welcome. Tell me about your day — the mood, the moment, the impression you want to leave. I will line up a few cues you can tap below, or just type.';
  }
  return 'Add a few fragrances from search first, then I can curate a real match for you here.';
}

/** Capitalize a free-text cue ("tokyo" → "Tokyo", "new york" → "New York"). */
function titleCaseCue(value: string): string {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

const CUE_LABELS: Record<string, string> = {
  ...FACET_LABELS,
  month: 'Month',
  destination: 'Destination',
  vibe: 'Vibe',
  direction: 'Direction',
};

// Accepts the merged cue record (tapped facets ∪ backend-extracted slots), so the
// screen-reader summary reflects free-text cues too, not only tapped chips.
function formatFacetLine(cues: Record<string, string>): string {
  const entries = Object.entries(cues)
    .filter(([, value]) => value.trim().length > 0)
    .slice(0, 5);
  if (entries.length === 0) return 'No cues captured yet';
  return entries
    .map(([key, value]) => `${CUE_LABELS[key] ?? titleCaseCue(key)}: ${value}`)
    .join(' · ');
}

const ENOUGH_CONTEXT_PROMPT =
  'That is enough for me to curate from your vault — tap Confirm whenever you are ready, or add one more detail.';

function hasEnoughContext(facets: FacetState, mission: ScentMissionState, mode: AgentMode): boolean {
  if (mode === 'fast') return Boolean(mission.calibration.destination || mission.calibration.energy || Object.keys(facets).length > 0);
  if (!mission.calibration.destination || !mission.calibration.energy) return false;
  // Premium keeps one extra layer of depth; standard/research curate as soon as
  // destination + energy are set so the agent stops interrogating the user.
  if (mode === 'premium') return Boolean(facets.projection && (facets.creativeDirection || facets.impression));
  return true;
}

/**
 * The single facet the agent still needs before it can curate, or null when it
 * has enough context. Drives both the next question and the contextual quick
 * replies, so the two never drift out of sync (and the agent never loops on a
 * question it has already answered).
 */
function nextNeededFacet(
  facets: FacetState,
  mission: ScentMissionState,
  mode: AgentMode,
  itemCount: number,
): FacetId | null {
  if (itemCount === 0) return null;
  if (!mission.calibration.destination) return 'occasion';
  if (!mission.calibration.energy) return 'mood';
  if (hasEnoughContext(facets, mission, mode)) return null;
  if (!facets.projection) return 'projection';
  if (mode === 'premium' && !facets.creativeDirection) return 'creativeDirection';
  return null;
}

function firstMissingPrompt(
  facets: FacetState,
  mission: ScentMissionState,
  mode: AgentMode,
  itemCount: number,
): string {
  if (itemCount === 0) {
    return 'Add fragrances to your vault first, then I can make this specific instead of generic.';
  }
  switch (nextNeededFacet(facets, mission, mode, itemCount)) {
    case 'occasion':
      return 'What setting should this serve: work, date, staying in, night out, or something else?';
    case 'mood':
      return 'What should it make you feel: calm, focused, confident, social, or relaxed?';
    case 'projection':
      return 'How much trail should it leave: skin-close, moderate, or a statement?';
    case 'creativeDirection':
      return 'Give me a creative direction, like modern classic, textured niche, fresh signature, or dark elegance.';
    default:
      return ENOUGH_CONTEXT_PROMPT;
  }
}

function safeAssistantText(text: string | undefined, fallback: string): string {
  const value = text?.trim();
  if (!value) return fallback;
  if (/(mission tree|execute analysis|resolution node|sync node|hit execute|work through the mission)/i.test(value)) {
    return fallback;
  }
  return value;
}

// Terminal failure codes that should silently fall back to the scripted mission
// with NO error shown: the model is not configured (`model_unavailable`) OR the
// agent is turned off via the runtime kill-switch (`beam_disabled`).
const BEAM_SCRIPTED_FALLBACK_FAILURE_CODES = new Set<string>(['model_unavailable', 'beam_disabled']);

// User-facing copy for the rare case a turn ends without an answer. Framed as the
// concierge's own caution (never the user's fault), with no internal jargon ("live
// run", "quality check", "turn budget"), and it always reassures that the session
// is kept so the next message continues the same conversation.
const BEAM_TERMINAL_FAILURE_COPY: Record<string, string> = {
  quality_gate_failed:
    "I'm not quite ready to commit to a pick for that one. Tell me a little more — an occasion, a mood, or a scent direction — and I'll line it up. Your session's saved.",
  max_turns:
    "That one took more digging than I expected. Point me at one direction — an occasion, a mood, or a scent family — and I'll pull it together. Your session's saved.",
  run_timeout:
    "That took a little longer than I'd like. Give me one concrete direction and I'll be quicker this time. Your session's saved.",
  agent_error:
    "Something tripped on my end before I could answer. Try that once more — your session's saved.",
  stopped:
    "Stopped there. Send your next note whenever you're ready — your session's saved.",
};

function shouldUseScriptedFallbackForBeamFailure(code: string): boolean {
  return BEAM_SCRIPTED_FALLBACK_FAILURE_CODES.has(code);
}

function beamTerminalFailureMessage(code: string): string {
  return (
    BEAM_TERMINAL_FAILURE_COPY[code] ??
    "I couldn't wrap that one up just now. Try again in a moment — your session's saved."
  );
}

function recommendationMessage(recommendation: ScentMissionRecommendation): string {
  const house = recommendation.brand ? ` by ${recommendation.brand}` : '';
  return `I would start with ${recommendation.name}${house}. ${recommendation.reason}`;
}

function modeInstruction(mode: AgentMode, tone: ToneMode, userMessage: string): string {
  const modeLine =
    mode === 'fast'
      ? 'Fast mode: answer briefly and curate as soon as enough context exists.'
      : mode === 'premium'
        ? 'Premium mode: keep the answer understated and prepare deeper scent architecture, without claiming premium is unlocked.'
        : 'Research mode: ask only the next high-value question before recommending.';
  return `${modeLine} Tone: ${tone}. User: ${userMessage}`;
}

function inferTextFacets(text: string): {
  facets: FacetState;
  destination?: ScentMissionDestination;
  energy?: ScentMissionEnergy;
} {
  const lower = text.toLowerCase();
  const facets: FacetState = {};
  let destination: ScentMissionDestination | undefined;
  let energy: ScentMissionEnergy | undefined;

  if (/\b(work|office|meeting|client|presentation)\b/.test(lower)) {
    facets.occasion = 'Work';
    destination = 'Work';
  } else if (/\b(date|romantic|dinner)\b/.test(lower)) {
    facets.occasion = 'Date';
    destination = 'Date';
  } else if (/\b(gym|workout|training|run)\b/.test(lower)) {
    facets.occasion = 'Gym';
    destination = 'Gym';
  } else if (/\b(night|bar|party|club|evening)\b/.test(lower)) {
    facets.occasion = 'Night Out';
    destination = 'Night Out';
  } else if (/\b(home|staying in|inside|indoors)\b/.test(lower)) {
    facets.occasion = 'Staying In';
    destination = 'Staying In';
  } else if (/\b(errands|day out|weekend|brunch)\b/.test(lower)) {
    facets.occasion = 'Going Out';
    destination = 'Going Out';
  }

  if (/\b(calm|quiet|soft|subtle)\b/.test(lower)) {
    facets.mood = 'Calm';
    energy = 'Calm';
  } else if (/\b(focused|focus|productive|sharp)\b/.test(lower)) {
    facets.mood = 'Focused';
    energy = 'Focused';
  } else if (/\b(confident|confidence|bold|commanding)\b/.test(lower)) {
    facets.mood = 'Confident';
    energy = 'Confident';
  } else if (/\b(social|approachable|friendly|chatty)\b/.test(lower)) {
    facets.mood = 'Social';
    energy = 'Social';
  } else if (/\b(relaxed|casual|easy)\b/.test(lower)) {
    facets.mood = 'Relaxed';
    energy = 'Relaxed';
  }

  if (/\b(summer|heat|hot)\b/.test(lower)) facets.season = 'Summer heat';
  if (/\b(winter|cold|cool)\b/.test(lower)) facets.season = 'Cool weather';
  if (/\b(rain|rainy|humid|humidity)\b/.test(lower)) facets.season = 'Rainy day';
  if (/\b(skin.?close|close to skin|intimate|subtle)\b/.test(lower)) facets.projection = 'Skin-close';
  if (/\b(moderate|balanced trail|office safe)\b/.test(lower)) facets.projection = 'Moderate trail';
  if (/\b(statement|strong|project|beast)\b/.test(lower)) facets.projection = 'Statement';
  if (/\b(feminine|femme)\b/.test(lower)) facets.genderExpression = 'Feminine leaning';
  if (/\b(masculine|masc)\b/.test(lower)) facets.genderExpression = 'Masculine leaning';
  if (/\b(unisex|fluid|androgynous)\b/.test(lower)) facets.genderExpression = 'Fluid';
  if (/\b(clean|fresh)\b/.test(lower)) facets.impression = 'Clean';
  if (/\b(memorable|notice|remembered)\b/.test(lower)) facets.impression = 'Memorable';
  if (/\b(soft power|polished|elegant)\b/.test(lower)) facets.impression = 'Soft power';
  if (/\b(modern classic|classic)\b/.test(lower)) facets.creativeDirection = 'Modern classic';
  if (/\b(niche|textured|artful)\b/.test(lower)) facets.creativeDirection = 'Niche and textured';
  if (/\b(dark|smoky|evening elegant)\b/.test(lower)) facets.creativeDirection = 'Dark elegant';

  return { facets, destination, energy };
}

function mergeCalibration(
  mission: ScentMissionState,
  destination?: ScentMissionDestination,
  energy?: ScentMissionEnergy,
): ScentMissionState {
  const nextDestination = destination && isScentMissionDestination(destination)
    ? destination
    : mission.calibration.destination;
  const nextEnergy = energy && isScentMissionEnergy(energy)
    ? energy
    : mission.calibration.energy;
  if (nextDestination === mission.calibration.destination && nextEnergy === mission.calibration.energy) {
    return mission;
  }
  return {
    ...mission,
    calibration: {
      ...mission.calibration,
      ...(nextDestination ? { destination: nextDestination } : {}),
      ...(nextEnergy ? { energy: nextEnergy } : {}),
    },
  };
}

/** Live progress surfaced to the host so the header can render outside the card. */
export interface ScentMissionStatus {
  progress: number;
  progressText: string;
  contextLine: string;
  /** Mission-aware header title; falls back to the calm default before any cue lands. */
  headerTitle: string;
}

/** Per-fragrance progress reported while a confirmed collection is being added. */
export type CollectionCurateProgress = {
  index: number;
  total: number;
  name: string;
  status: 'adding' | 'curating' | 'ready' | 'failed';
};

/**
 * Host-provided action that adds a confirmed set of proposed fragrances to the
 * vault through the app's NORMAL wardrobe path, reporting per-item progress so
 * the panel can hold a "curating" state until each is image+profile ready.
 */
export type CurateCollectionFn = (
  items: BeamProposalItem[],
  onProgress: (progress: CollectionCurateProgress) => void,
) => Promise<CurateCollectionResult>;

interface ScentMissionPanelProps {
  items: Fragrance[];
  withMeState: WithMeState;
  weather: WeatherData | null;
  authToken: string | null;
  /** Leave Beam Agent mode and restore the search interior. */
  onExit: () => void;
  /** Open the existing recommendation overlay with the resolved match. */
  onRevealMatch: (item: Fragrance, engine: ScentWeatherRecommendation, reason: string) => void;
  /**
   * Open a proposed fragrance in the wardrobe detail card (app-wide). Provided by
   * the host, which bridges to WardrobeContext's `openFragranceDetail`; the detail
   * modal then offers "Add to vault" since the pick is not yet owned. Absent → the
   * per-item "View" affordance is hidden.
   */
  onViewProposalItem?: (fragrance: Fragrance) => void;
  /** Report progress so the host can render the header strip above the card. */
  onStatusChange?: (status: ScentMissionStatus) => void;
  /**
   * Host-provided element, rendered BELOW the bordered card, into which the cue
   * (quick-reply / Confirm) lane is portaled. This keeps the impressions out of
   * the card interior so the conversation never shrinks to make room for them.
   * Falls back to inline rendering when absent.
   */
  cueBarContainer?: HTMLElement | null;
  /**
   * Add a confirmed collection of proposed fragrances to the vault. Provided by
   * the host (which owns the wardrobe add/sync). Absent → the proposal card's
   * Confirm is disabled with a sign-in hint.
   */
  onCurateCollection?: CurateCollectionFn;
}

/* --------------------------------------------------------------------------
 * Mission transcript row (memoized)
 *
 * The chat transcript previously rendered every message inline inside
 * `messages.map`, so each streaming token / keystroke (a single `messages`
 * state update) reconciled EVERY prior message — cost that grows with
 * conversation length. This row is `React.memo`'d and keyed by `message.id`,
 * and it receives only the per-row scalars it actually depends on:
 *   - derived booleans (`isIntroGreeting`, `typing`, `isLatestAgent`, `showRecap`)
 *     computed once by the parent, so the row never reads the whole `messages`
 *     array or live run flags directly;
 *   - per-row state pulled OUT of the parent's `Record`/`Set` containers
 *     (`feedbackStatus`, `recapExpanded`, `kitAdded`) — passing those containers
 *     whole would change identity on any update and defeat the memo;
 *   - stable `useCallback` handlers from the parent.
 * Result: a token landing on the newest turn re-renders only that one row.
 * ------------------------------------------------------------------------ */
interface MissionMessageRowProps {
  message: PanelMessage;
  calmMotion: boolean;
  /** First agent row currently acting as the intro greeting. */
  isIntroGreeting: boolean;
  /** Intro greeting still showing the typing dots (pre-`introReady`). */
  typing: boolean;
  /** This row is the newest agent answer (carries the scroll anchor). */
  isLatestAgent: boolean;
  /** This row has frozen recap steps. */
  hasRecap: boolean;
  /** The recap child should be visible this beat. */
  showRecap: boolean;
  /** Whether this row may ever show the feedback affordance right now. */
  showFeedback: boolean;
  /** This row's feedback UI state, lifted out of the parent's record. */
  feedbackStatus: AnswerFeedbackStatus;
  /** This row's recap expanded flag, lifted out of the parent's record. */
  recapExpanded: boolean;
  /** This row's "added to vault" flag, lifted out of the parent's Set. */
  kitAdded: boolean;
  /** A curation is in flight somewhere — kit Add buttons disable for its duration. */
  kitAdding: boolean;
  /** Resolved BeamCard handlers (undefined when the host capability is absent). */
  onAddKitPicks?: (items: BeamProposalItem[], proposalId?: string) => void | Promise<void>;
  onViewProposalItem?: (item: BeamProposalItem) => void;
  onToggleRecap: (messageId: string) => void;
  onOpenFeedback: (messageId: string) => void;
  onDismissFeedback: (messageId: string) => void;
  onSubmitFeedback: (answerLogId: string, messageId: string, reasonCode: string) => void;
  /** Live spinner rotation for the recap trail. */
  liveMotion: boolean;
}

function MissionMessageRowComponent({
  message,
  calmMotion,
  isIntroGreeting,
  typing,
  isLatestAgent,
  hasRecap,
  showRecap,
  showFeedback,
  feedbackStatus,
  recapExpanded,
  kitAdded,
  kitAdding,
  onAddKitPicks,
  onViewProposalItem,
  onToggleRecap,
  onOpenFeedback,
  onDismissFeedback,
  onSubmitFeedback,
  liveMotion,
}: MissionMessageRowProps) {
  // Native agent UI cards (radar / compare / kit board) render as their own
  // conversation artifact, outside the text-bubble + recap machinery.
  if (message.role === 'card' && message.card) {
    return (
      <m.div
        initial={calmMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: SCENT_EASE }}
        // min-w-0 lets the 92%-wide CardShell compute against the constrained
        // scroll box instead of the card's intrinsic content width.
        className="flex w-full min-w-0 flex-col box-border"
      >
        <BeamCard
          card={message.card}
          onAddNewPicks={onAddKitPicks}
          onViewItem={onViewProposalItem}
          added={kitAdded}
          adding={kitAdding}
        />
      </m.div>
    );
  }

  const recapSteps = message.role === 'agent' ? message.activity : undefined;
  const bubble = (
    <m.div
      // The newest agent reply carries the scroll-to-top anchor — unless a recap
      // wrapper above takes it — so a long answer lands at its FIRST line.
      data-scroll-anchor={isLatestAgent && !hasRecap ? 'latest-agent' : undefined}
      // Only the greeting morphs its box: `layout="size"` animates the grow from
      // thinking-pill to welcome-line. Other bubbles keep the simple fade/rise.
      layout={isIntroGreeting && !calmMotion ? 'size' : false}
      initial={calmMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.24,
        ease: SCENT_EASE,
        layout: { duration: 0.52, ease: SCENT_EASE },
      }}
      className={`relative max-w-[92%] min-w-0 break-words [overflow-wrap:anywhere] rounded-[calc(var(--radius-scent)-10px)] border px-3.5 py-2.5 text-[13px] leading-relaxed shadow-[inset_0_1px_0_rgba(255,236,183,0.04),0_10px_24px_rgba(0,0,0,0.2)] sm:text-sm ${
        message.role === 'user'
          ? 'self-end border-scent-accent/18 bg-[linear-gradient(180deg,rgba(255,247,236,0.082),rgba(58,45,30,0.16))] text-foreground'
          : message.role === 'system'
            ? 'self-start border-red-400/25 bg-red-500/10 text-red-100'
            : 'self-start border-scent-accent/18 bg-[linear-gradient(180deg,rgba(255,236,183,0.052),rgba(212,175,55,0.025)_42%,rgba(0,0,0,0.22))] text-scent-text-muted'
      }`}
      aria-label={typing ? 'Beam Agent is typing' : message.role === 'user' ? 'You' : message.role === 'agent' ? 'Beam Agent' : undefined}
    >
      {message.role === 'system' ? (
        <AlertTriangle size={13} className="mr-1.5 inline align-[-2px]" aria-hidden />
      ) : null}
      {isIntroGreeting ? (
        <AnimatePresence mode="popLayout" initial={false}>
          {typing ? (
            <m.span
              key="intro-dots"
              className="inline-flex items-center gap-1.5 py-0.5"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: SCENT_EASE }}
              aria-hidden
            >
              <BeamTypingDots />
            </m.span>
          ) : (
            // Fades up a beat into the box growth, so the text resolves as the
            // bubble settles rather than appearing before it expands.
            <m.span
              key="intro-text"
              className="block"
              initial={calmMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.36, ease: SCENT_EASE, delay: 0.08 }}
            >
              {message.text}
            </m.span>
          )}
        </AnimatePresence>
      ) : message.role === 'agent' ? (
        // Agent answers arrive as Markdown; render them through the structured
        // renderer so no raw `**` / `##` / `---` reaches the screen.
        <BeamMessage text={message.text} />
      ) : (
        message.text
      )}
    </m.div>
  );

  // Feedback affordance: only on a delivered agent answer with a durable id,
  // never on the newest turn while it's still settling, never on the greeting.
  const feedbackNode =
    showFeedback && message.answerLogId ? (
      <AnswerFeedbackControl
        status={feedbackStatus}
        calmMotion={calmMotion}
        onOpen={() => onOpenFeedback(message.id)}
        onDismiss={() => onDismissFeedback(message.id)}
        onPick={(reasonCode) => onSubmitFeedback(message.answerLogId as string, message.id, reasonCode)}
      />
    ) : null;

  if (!hasRecap) {
    // Whether this message can EVER show feedback — a fixed property of the
    // message, unlike `feedbackNode` which is null while the newest turn is
    // still settling. Keying the wrapper off the live `feedbackNode` would
    // remount the bubble and replay its entrance animation.
    const canShowFeedback =
      message.role === 'agent' && !!message.answerLogId && !isIntroGreeting;
    if (!canShowFeedback) return bubble;
    return (
      <div className="flex w-full flex-col gap-1">
        {bubble}
        {feedbackNode}
      </div>
    );
  }

  // Per-turn recap sits ABOVE its answer, both left-aligned in a column. The
  // wrapper carries the scroll anchor so a fresh reply lands on the "Thought for
  // Ns" line, then the answer. The recap child is held back for one beat.
  return (
    <div
      className="flex w-full flex-col gap-1.5"
      data-scroll-anchor={isLatestAgent ? 'latest-agent' : undefined}
    >
      {showRecap ? (
        <BeamActivityTrail
          steps={recapSteps ?? []}
          calmMotion={calmMotion}
          spin={liveMotion}
          running={false}
          expanded={recapExpanded}
          elapsedMs={message.elapsedMs ?? null}
          outcome={message.outcome}
          onToggleExpand={() => onToggleRecap(message.id)}
        />
      ) : null}
      {bubble}
      {feedbackNode}
    </div>
  );
}

const MissionMessageRow = React.memo(MissionMessageRowComponent);

export const ScentMissionPanel: React.FC<ScentMissionPanelProps> = ({
  items,
  withMeState,
  weather,
  authToken,
  onExit,
  onRevealMatch,
  onViewProposalItem,
  onStatusChange,
  cueBarContainer,
  onCurateCollection,
}) => {
  const reduceMotion = useReducedMotion();
  // Phone-class coarse-pointer devices (iPhone / small Android) carry the lowest
  // compositor budget. Running the panel's heavy spring + `layout` + staggered
  // reveal motion there is the same layer-churn profile tied to the iOS
  // "A problem repeatedly occurred" modal OOM — so they join iPad performance
  // mode and OS reduced-motion in dropping it. useCalmMotion is that canonical
  // gate (iPads keep full fidelity unless they are in performance mode).
  const calmMotion = useCalmMotion();
  // calmMotion drops the heavy layout / spring / reveal transitions on iPad,
  // phone-class touch devices, and for OS reduced-motion. The tiny live-progress affordances — the working
  // spinner and the "thinking" dots — are a single small rotating/pulsing icon,
  // negligible on WebKit's compositor. Freezing them under iPad performance mode
  // made a live Beam run read as a stuck loader that "doesn't move" and then
  // jumps to the answer. Animate those whenever the OS has not explicitly asked
  // for reduced motion, independent of iPad performance mode.
  const liveMotion = !reduceMotion;

  const [mission, setMission] = useState<ScentMissionState>(() => createScentMissionState());
  const [messages, setMessages] = useState<PanelMessage[]>(() => [
    {
      id: newMessageId(),
      role: 'agent',
      text: initialAgentMessage(items.length),
    },
  ]);
  const [facets, setFacets] = useState<FacetState>({});
  const [agentMode, setAgentMode] = useState<AgentMode>('research');
  const [tone, setTone] = useState<ToneMode>('balanced');
  const [composer, setComposer] = useState('');
  // Clear the placeholder the instant the field is tapped (native text-field
  // behavior) rather than holding the prompt copy under the caret.
  const [composerFocused, setComposerFocused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Stable, panel-owned portal target for the impressions / Confirm lane. We
  // portal into THIS node (which the panel owns for its whole lifetime) and only
  // attach it as a child of `cueBarContainer` while that host is mounted. The
  // host (`missionCueHost` in App.tsx) lives in a SEPARATE AnimatePresence from
  // this panel, so on close the two unmount independently; if the host node were
  // the direct portal target and detached first, React's portal teardown would
  // call removeChild on an already-removed node and throw — surfacing the
  // ErrorBoundary ("System Disruption" / reload). Portaling into an owned node
  // keeps the portal content a coherent subtree regardless of host teardown
  // order, so close always returns cleanly to the search view.
  const [cuePortalHost] = useState(() => {
    if (typeof document === 'undefined') return null;
    const node = document.createElement('div');
    node.dataset.beamCuePortal = 'true';
    return node;
  });
  // Pause the cue marquee while the user is pressing it, so a moving chip is
  // still easy to tap. Hover-pause (desktop) is handled in CSS.
  const [marqueePaused, setMarqueePaused] = useState(false);
  // The greeting bubble is held off the stage for a short beat after open, so
  // the panel never snaps in with the typing dots "already there." The agent
  // then arrives as a deliberate thinking pill once the open crossfade settles.
  // Skipped under reduced-motion / iPad performance mode (calmMotion).
  const [greetingMounted, setGreetingMounted] = useState(() => calmMotion);
  // Briefly show a typing indicator before the concierge's first line lands, so
  // the panel greets the user instead of snapping in a wall of copy. Skipped
  // entirely under reduced-motion / iPad performance mode (calmMotion).
  const [introReady, setIntroReady] = useState(() => calmMotion);
  // The impressions lane is held back until the greeting has settled, so the
  // panel never opens with a wall of cues — they fade in only once the agent
  // has actually asked for them.
  const [cuesReady, setCuesReady] = useState(() => calmMotion);
  // When a cue is tapped its value is staged into the composer (never sent as a
  // chat message). We hide the rest of that question's cues while a choice sits
  // in the box, so the lane reads as "you picked one — send or refine it".
  const [pendingCueFacet, setPendingCueFacet] = useState<FacetId | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressNote, setProgressNote] = useState('');
  // Ordered live-progress trail for a Beam agent run (status + tool steps).
  // Empty for the scripted `/api/scent-mission` path, which keeps the plain dots.
  const [activity, setActivity] = useState<BeamActivityStep[]>([]);
  // The thinking trail is condensed to a single summary line; the user taps to
  // expand the full tool-by-tool breakdown (ChatGPT / Claude pattern). Each new
  // run starts collapsed.
  const [activityExpanded, setActivityExpanded] = useState(false);
  // When the current run started, so a completed agent turn can freeze its
  // elapsed "Thought for Ns" onto the reply it produced.
  const runStartedAtRef = useRef<number | null>(null);
  // Latest snapshot of the live trail, so an agent reply can freeze its own steps
  // onto the message it produced (the per-turn recap) without threading state
  // through the async run. Synced from `activity` below.
  const activityListRef = useRef<BeamActivityStep[]>([]);
  // Expand state for each turn's frozen "Thought for Ns" recap, keyed by message
  // id. Each recap opens independently and defaults collapsed.
  const [expandedRecaps, setExpandedRecaps] = useState<Record<string, boolean>>({});
  const toggleRecap = useCallback(
    (id: string) => setExpandedRecaps((prev) => ({ ...prev, [id]: !prev[id] })),
    [],
  );
  // Per-answer feedback affordance. Keyed by message id: 'idle' shows just the
  // quiet thumbs-down; 'open' reveals the reason chips; then submitting →
  // submitted (a subtle confirmation) or error (a one-line retry hint). State
  // lives here, not on the message, so it never affects answer/scroll bookkeeping.
  type FeedbackUiState = 'idle' | 'open' | 'submitting' | 'submitted' | 'error';
  const [feedbackState, setFeedbackState] = useState<Record<string, FeedbackUiState>>({});
  const setFeedbackFor = useCallback(
    (id: string, status: FeedbackUiState) => setFeedbackState((prev) => ({ ...prev, [id]: status })),
    [],
  );
  const submitAnswerFeedback = useCallback(
    async (answerLogId: string, messageId: string, reasonCode: string) => {
      if (!authToken) {
        // The session lost its token between answer and verdict (sign-out in
        // another tab). Show the retry line instead of silently eating the tap.
        setFeedbackFor(messageId, 'error');
        return;
      }
      setFeedbackFor(messageId, 'submitting');
      try {
        await submitBeamFeedback({ answerLogId, reasonCode, authToken, apiBaseUrl: API_BASE_URL });
        setFeedbackFor(messageId, 'submitted');
      } catch {
        // Keep the chips up so the user can retry; a failed verdict is low-stakes.
        setFeedbackFor(messageId, 'error');
      }
    },
    [authToken, setFeedbackFor],
  );
  // Stable single-arg adapter so the memoized transcript row can open the
  // feedback chips without allocating a per-row closure each render.
  const handleOpenFeedback = useCallback(
    (messageId: string) => setFeedbackFor(messageId, 'open'),
    [setFeedbackFor],
  );
  // Back out of the reason chips without a verdict (the "Never mind" escape).
  const handleDismissFeedback = useCallback(
    (messageId: string) => setFeedbackFor(messageId, 'idle'),
    [setFeedbackFor],
  );
  // Tap-to-answer chips the agent offered with its last reply (e.g. trip-vibe
  // follow-ups). When set, these replace the static facet cues.
  const [agentSuggestions, setAgentSuggestions] = useState<BeamSuggestion[]>([]);
  // A collection the agent proposed adding to the vault, awaiting the user's
  // explicit Confirm. `curating` holds the per-item add/enrich progress while a
  // confirmed add runs; the completion summary lands as an agent chat line.
  const [proposal, setProposal] = useState<{ proposalId: string; items: BeamProposalItem[] } | null>(null);
  const [agentCardDelivered, setAgentCardDelivered] = useState(false);
  // Travel-kit cards whose "new" lane has been curated into the vault, keyed by
  // the card's proposalId — so a stale kit card flips to "Added" and can't double-write.
  const [curatedKitIds, setCuratedKitIds] = useState<Set<string>>(() => new Set());
  const [curating, setCurating] = useState<{
    total: number;
    progress: CollectionCurateProgress | null;
  } | null>(null);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [resolved, setResolved] = useState<{
    recommendation: ScentMissionRecommendation;
    item: Fragrance | null;
  } | null>(null);
  // Free-text cues + mission target the BACKEND extracted from the transcript
  // (the `slots` SSE event). The agent path never calls setFacets, so without
  // this a typed "Tokyo, August, artsy" would leave the captured-cue count at 0
  // and the header stuck on the generic title. The backend re-sends the full
  // merged state each turn, so we replace (not merge) on every slots event.
  const [agentCues, setAgentCues] = useState<BeamAgentSlots>({});
  const [agentMission, setAgentMission] = useState<BeamAgentMission | null>(null);
  // True once an agent turn reports the external catalog is unreachable/empty, so
  // the cue lane can offer recovery actions instead of vibe cues. Cleared on the
  // next user turn / a successful curation.
  const [catalogFailure, setCatalogFailure] = useState(false);
  // The completion-contract outcome of the most recent agent turn. Drives the
  // flow state machine (CTA / placeholder / status) so a stalled "let me search
  // first" turn is treated as a recoverable error, not a fresh answer.
  const [lastTurnOutcome, setLastTurnOutcome] = useState<BeamTurnOutcome | null>(null);
  // The last message the user actually sent — lets "Retry catalog search" re-run
  // the same turn without making them retype it.
  const [lastUserMessage, setLastUserMessage] = useState('');
  // Whether the conversation overflows past the top / bottom of its scroll box,
  // so the fade indicators only show when there is actually more to read.
  const [scrollEdges, setScrollEdges] = useState({ top: false, bottom: false });

  const abortRef = useRef<AbortController | null>(null);
  // True once the user tapped Stop for the CURRENT turn — dedupes a double-tap
  // so the calm confirmation line lands exactly once. Reset when a run begins.
  const stopIssuedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Whether the transcript should auto-follow new content. True while the user
  // sits at (or near) the bottom; flips false the moment they scroll up to read
  // earlier turns, so the streaming/anchor effects below stop yanking the box
  // back down mid-read (the "starting messages won't scroll / snap back" bug).
  // Re-armed on every user-initiated send, and again when the user returns to
  // the bottom on their own.
  const followStreamRef = useRef(true);
  // Set while a programmatic scroll is in flight so its own scroll events are
  // not misread as the user scrolling away — a smooth scroll passes through
  // "not near bottom" positions before it settles.
  const programmaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const quickReplyScrollRef = useRef<HTMLDivElement | null>(null);
  const cueTrackRef = useRef<HTMLDivElement | null>(null);
  const cueGroupRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLInputElement | null>(null);
  const composerFormRef = useRef<HTMLFormElement | null>(null);
  // The composer region (form + settings popover) — outside-tap dismissal for
  // the settings surface tests containment against this node.
  const settingsRegionRef = useRef<HTMLDivElement | null>(null);
  const sessionIdRef = useRef<string | undefined>(undefined);
  // Separate ref for the beam agent session — the scripted fallback path updates
  // sessionIdRef with its own session ID (via applyResponse), which would corrupt
  // the beam context on the next agent turn. This ref is only written on beam
  // completions, so the two paths never bleed into each other.
  const beamSessionIdRef = useRef<string | undefined>(undefined);
  const activityIdRef = useRef(0);
  // Per-run signals used to decide whether the turn's "thinking" recap is worth
  // keeping on the reply. A pure clarifying-question turn (it offered cue chips
  // and produced no card/proposal) should NOT carry a developer-style action
  // recap — that block reads as repetitive/fake when it appears on every turn.
  const runEmittedCuesRef = useRef(false);
  const runDeliveredResultRef = useRef(false);
  // Guards the one-shot transcript rehydration so it runs at most once per mount
  // even as `authToken` settles (guest → signed-in) and re-renders occur.
  const rehydratedRef = useRef(false);

  // Desktop click-drag for the cue strip; touch keeps native momentum scroll.
  useDragToScroll(quickReplyScrollRef);

  // Recompute whether the conversation overflows its box, so the top/bottom fade
  // hints only appear when there is genuinely clipped content above/below.
  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop > 6;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 6;
    // Only user-driven scrolls change the follow state; programmatic scrolls
    // (which pass through mid positions while smooth-animating) are excluded.
    if (!programmaticScrollRef.current) {
      followStreamRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 48;
    }
    setScrollEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  // All auto-scrolls of the transcript go through here so the scroll events
  // they raise never flip `followStreamRef` off (see updateScrollEdges). The
  // guard window outlives a smooth scroll; an instant one clears next tick.
  const scrollTranscriptTo = useCallback((top: number, behavior: ScrollBehavior) => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    el.scrollTo({ top, behavior });
    programmaticScrollTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      programmaticScrollTimerRef.current = null;
    }, behavior === 'smooth' ? 480 : 80);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  // The button that opened the chat is gone once it shows, which drops focus to
  // the top of the page. Focus the panel, not the input, so phones don't raise
  // the keyboard uninvited.
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  // Mount the owned portal host inside the App-provided cue container while it is
  // present, and detach it defensively on cleanup / host change. Because the panel
  // owns `cuePortalHost`, React's portal content always unmounts from a node we
  // control — never from a foreign node another tree may have already removed.
  useLayoutEffect(() => {
    if (!cueBarContainer || !cuePortalHost) return;
    cueBarContainer.appendChild(cuePortalHost);
    return () => {
      if (cuePortalHost.parentNode) cuePortalHost.parentNode.removeChild(cuePortalHost);
    };
  }, [cueBarContainer, cuePortalHost]);

  // Time each run (so a completed turn can freeze "Thought for Ns" onto its
  // reply) and reset the live trail to its collapsed summary whenever a fresh
  // run begins. Watching `busy` keeps this correct across every run path (agent
  // / scripted / resolution) without threading a start time through each one. The
  // elapsed value is read from `runStartedAtRef` at the moment the reply lands.
  useEffect(() => {
    if (busy) {
      runStartedAtRef.current = Date.now();
      stopIssuedRef.current = false;
      setActivityExpanded(false);
    }
  }, [busy]);

  useEffect(() => {
    activityListRef.current = activity;
  }, [activity]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // W-11 follow-up — rehydrate the durable transcript after a reload.
  //
  // `sessionId` lives only in React state, so a refresh drops the thread even
  // though the server keeps it. Here we read the token-bound session persisted on
  // the last completed turn and reload its turns from
  // GET /api/beam-agent/conversations/:sessionId, folding them over the pristine
  // greeting so the conversation continues where it left off. Runs once per mount
  // (rehydratedRef), best-effort (a failure keeps the greeting), and never
  // clobbers a thread the user has already started this session.
  useEffect(() => {
    if (rehydratedRef.current) return;
    if (!authToken) return;
    const storedSessionId = readBeamSession(authToken);
    if (!storedSessionId) return;
    rehydratedRef.current = true;

    const controller = new AbortController();
    void (async () => {
      try {
        const turns = await loadBeamConversation({
          sessionId: storedSessionId,
          authToken,
          apiBaseUrl: API_BASE_URL,
          signal: controller.signal,
        });
        if (turns.length === 0) return; // expired / nothing durable / foreign — keep the greeting
        // The durable store holds only role + text, so rehydrated turns are plain
        // bubbles (no per-turn recap/card/feedback — those aren't persisted).
        const historical: PanelMessage[] = [];
        for (const turn of turns) {
          if (turn.role === 'user') {
            historical.push({ id: newMessageId(), role: 'user', text: turn.content });
          } else {
            const { text } = formatAgentResponse(turn.content);
            if (text) historical.push({ id: newMessageId(), role: 'agent', text });
          }
        }
        if (historical.length === 0) return;
        let folded = false;
        setMessages((prev) => {
          // Only fold history in over the untouched intro; never clobber a thread
          // the user has already begun typing into this session.
          if (prev.length !== 1 || prev[0].role !== 'agent') return prev;
          folded = true;
          return [prev[0], ...historical];
        });
        // Adopt the reloaded session only when its history actually landed, so the
        // next turn continues the same server-side thread.
        if (folded) {
          beamSessionIdRef.current = storedSessionId;
          sessionIdRef.current = storedSessionId;
          setSessionId(storedSessionId);
        }
      } catch {
        /* best-effort: a reload hiccup just leaves the greeting in place */
      }
    })();

    return () => controller.abort();
  }, [authToken]);

  // Land the user at the START of a new answer, not scrolled to its end. When a
  // fresh agent reply (or the curated-match reveal) arrives we align its top to
  // the top of the box; for the user's own turn we follow to the bottom. This is
  // the fix for "dropped mid-response": long answers begin at the beginning.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Respect the reader: when the user has scrolled up (follow off), a new
    // message/anchor must not yank the box. Follow re-arms on their next send
    // or when they return to the bottom themselves.
    if (!followStreamRef.current) return;
    const behavior: ScrollBehavior = calmMotion ? 'auto' : 'smooth';
    const anchor =
      el.querySelector<HTMLElement>('[data-scroll-anchor="beam-proposal"]') ??
      el.querySelector<HTMLElement>('[data-scroll-anchor="resolved"]') ??
      el.querySelector<HTMLElement>('[data-scroll-anchor="latest-agent"]');
    if (anchor) {
      const top = anchor.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      scrollTranscriptTo(Math.max(top - 10, 0), behavior);
    } else {
      scrollTranscriptTo(el.scrollHeight, behavior);
    }
    // Re-measure the fade hints once the (possibly smooth) scroll has settled.
    const id = window.setTimeout(updateScrollEdges, calmMotion ? 0 : 280);
    return () => window.clearTimeout(id);
  }, [messages, resolved, proposal, busy, calmMotion, updateScrollEdges, scrollTranscriptTo]);

  // Keep the live agent output pinned in frame WHILE a turn is running. The
  // activity trail (and the typing bubble before it) is the last child of the
  // box and grows as each step lands; without following it, a long run scrolls
  // its newest step below the fold and the user watches a static older line.
  // This only runs while `busy` — the instant the turn settles, the answer-
  // anchoring effect above takes over and lands the reply at its first line, so
  // the two never fight. Keyed on the trail length + progress note so it nudges
  // on every new step, not just on message changes.
  useEffect(() => {
    if (!busy) return;
    const el = scrollRef.current;
    if (!el) return;
    // Same reader-respect guard as the answer-anchoring effect above: while the
    // user is reading earlier turns, each streamed activity step must not re-pin
    // the box to the bottom (this repin was why the opening queue of messages
    // felt frozen — every drag was instantly overridden).
    if (!followStreamRef.current) return;
    scrollTranscriptTo(el.scrollHeight, calmMotion ? 'auto' : 'smooth');
    const id = window.setTimeout(updateScrollEdges, calmMotion ? 0 : 280);
    return () => window.clearTimeout(id);
  }, [busy, activity.length, progressNote, calmMotion, updateScrollEdges, scrollTranscriptTo]);

  useEffect(() => {
    if (greetingMounted) return;
    // Let the open crossfade settle on an empty stage first, then bring the
    // agent in. This is the fix for the dots showing "from the jump": the
    // conversation opens clean and the thinking pill arrives as its own beat.
    const id = window.setTimeout(() => setGreetingMounted(true), 420);
    return () => window.clearTimeout(id);
  }, [greetingMounted]);

  useEffect(() => {
    if (introReady || !greetingMounted) return;
    // Once the thinking pill has landed, hold it just long enough to read as the
    // agent composing, then expand it into the welcome line.
    const id = window.setTimeout(() => setIntroReady(true), 760);
    return () => window.clearTimeout(id);
  }, [introReady, greetingMounted]);

  // Reveal the impressions lane a beat after the greeting finishes expanding
  // (introReady kicks off the ~0.52s pill→welcome morph), so the cues glide in
  // once the bubble has settled instead of arriving over the top of its growth.
  useEffect(() => {
    if (cuesReady || !introReady) return;
    const id = window.setTimeout(() => setCuesReady(true), 480);
    return () => window.clearTimeout(id);
  }, [cuesReady, introReady]);

  // The greeting is created in the useState initializer, but the wardrobe loads
  // asynchronously after sign-in — a user who opens the agent before that fetch
  // lands gets the empty-vault "add a few fragrances first" line even though
  // they own bottles (and it never corrects). Until the conversation starts
  // (the transcript is still just the untouched intro), keep the greeting
  // truthful to the live vault count.
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length !== 1 || prev[0].role !== 'agent') return prev;
      const nextText = initialAgentMessage(items.length);
      if (prev[0].text === nextText) return prev;
      return [{ ...prev[0], text: nextText }];
    });
  }, [items.length]);

  // Re-arm the cue lane once the staged choice leaves the composer (sent or
  // cleared), so the next question's impressions can surface.
  useEffect(() => {
    if (pendingCueFacet && composer.trim().length === 0) {
      setPendingCueFacet(null);
    }
  }, [composer, pendingCueFacet]);

  // Dismiss the settings popover like any transient surface: a tap/click outside
  // the composer region, or an Escape press, closes it — it no longer sits over
  // the conversation until the toggle is found again. Capture-phase pointerdown
  // so a tap that another handler swallows still dismisses.
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const region = settingsRegionRef.current;
      if (region && event.target instanceof Node && !region.contains(event.target)) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen]);

  const progress = missionProgress(mission);
  const enoughContext = hasEnoughContext(facets, mission, agentMode);

  // Captured cues = tapped chips (`facets`) UNIONED with the backend's free-text
  // slots (`agentCues`). The agent path never calls setFacets, so before this a
  // typed-only conversation showed "No cues captured yet" forever. Keyed merge
  // dedupes the keys the two spaces share (occasion / budget).
  const capturedCues = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(agentCues)) {
      if (typeof value === 'string' && value.trim()) out[key] = value.trim();
    }
    for (const [key, value] of Object.entries(facets)) {
      if (value && value.trim()) out[key] = value.trim();
    }
    return out;
  }, [agentCues, facets]);
  const capturedCount = useMemo(() => {
    const signatures: string[][] = [];
    for (const value of Object.values(capturedCues)) {
      const tokens = value.toLowerCase().split(/[^a-z]+/).filter((token) => token.length > 3);
      if (tokens.length > 0 && !signatures.some((prior) => tokens.some((token) => prior.includes(token)))) {
        signatures.push(tokens);
      }
    }
    return signatures.length;
  }, [capturedCues]);

  // The conversation is underway once the user has said anything (typed or tapped
  // a cue). The live agent path answers in free text and never sets `resolved`, so
  // without this the header would snap back to the cold-start "Tell me about your
  // day" prompt even while a full recommendation sits on screen.
  const conversationStarted = useMemo(() => messages.some((m) => m.role === 'user'), [messages]);

  // A REAL deliverable is on screen — a scripted resolved match OR the live
  // agent's proposal/kit. A clarifying question is NOT a match, so the header no
  // longer flips to "Match ready" the instant the agent replies with a question
  // (the old `hasDeliveredAnswer` = "any agent reply" bug). Also gates the
  // composer's "refine your match" placeholder below.
  const hasMatch = Boolean(resolved) || (proposal != null && proposal.items.length > 0) || agentCardDelivered;

  // The flow state machine — one derived source of truth for the CTA, composer
  // placeholder, and status affordances. `hasClarifyingCues` is filled in below
  // once the suggestion lane is computed; pass it through so a follow-up question
  // reads as needs_more_info, not a stalled answer.
  const flowState = useMemo(
    () =>
      deriveFlowState({
        busy,
        catalogFailure,
        hasMatch,
        lastTurnOutcome,
        hasClarifyingCues: agentSuggestions.length > 0,
        conversationStarted,
      }),
    [busy, catalogFailure, hasMatch, lastTurnOutcome, agentSuggestions.length, conversationStarted],
  );

  const progressText = useMemo(() => {
    if (progressNote) return progressNote;
    if (hasMatch && !busy) return 'Match ready';
    if (capturedCount > 0) return `${capturedCount} cue${capturedCount === 1 ? '' : 's'} captured`;
    // Cold start vs. mid-conversation: never show the opening prompt once the
    // exchange is live, so the header phase always matches what's on screen.
    return conversationStarted ? 'Curating with you' : 'Tell me about your day';
  }, [busy, capturedCount, conversationStarted, hasMatch, progressNote]);

  // Mission-aware header title. Free-text "Tokyo / August / date night" now drives
  // the title instead of the static "A scent for today." A travel kit reads as a
  // named kit; a single destination/occasion reads as a scent-for line. Falls back
  // to the calm default before any cue lands.
  // A human date/time context ("…Duluth mn tomorrow" → "Tomorrow"), parsed from
  // the user's own words since the backend slots carry no date field. Used to keep
  // the kit title truthful ("Your Duluth, MN · Tomorrow kit").
  const dateLabel = useMemo(() => parseDateLabel(lastUserMessage), [lastUserMessage]);

  const headerTitle = useMemo(() => {
    const destination = sanitizeDestination(agentMission?.destination || agentCues.destination);
    const month = (agentMission?.month || agentCues.month || '').trim();
    if (agentMission?.intent === 'travel_kit' && destination) {
      // Route the place through normalizeLocation so "duluth mn" reads as
      // "Duluth, MN" (never "Duluth Mn"), and preserve the date context.
      return formatKitTitle({ destination, month, dateLabel });
    }
    // A requested quantity ("give me three…") reads as a count, so the header
    // matches what's being delivered instead of always promising one scent.
    const recCount = agentMission?.intent === 'recommendation' ? agentMission.count ?? 0 : 0;
    const lead = recCount > 1 ? `${recCount} scents` : 'A scent';
    if (destination) return `${lead} for ${normalizeLocation(destination)}`;
    const occasion = (agentCues.occasion || '').trim();
    if (occasion) return `${lead} for ${occasion}`;
    return recCount > 1 ? `${recCount} scent picks` : 'A scent for today.';
  }, [agentCues, agentMission, dateLabel]);

  const contextLine = useMemo(() => {
    const destination = sanitizeDestination(agentMission?.destination || agentCues.destination);
    const month = (agentMission?.month || agentCues.month || '').trim();
    if (agentMission?.intent === 'travel_kit' && destination) {
      // Surface the requested lane counts so "2 from your vault + 2 new" is visible
      // up front instead of only inside the delivered kit card.
      const kitParts: string[] = [];
      if ((agentMission.ownedCount ?? 0) > 0) kitParts.push(`${agentMission.ownedCount} from your vault`);
      if ((agentMission.newCount ?? 0) > 0) kitParts.push(`${agentMission.newCount} new`);
      const countPhrase = kitParts.length > 0 ? ` · ${kitParts.join(' + ')}` : '';
      const place = normalizeLocation(destination);
      const when = month ? titleCaseCue(month) : dateLabel;
      return when
        ? `${place} / ${when} travel context${countPhrase}`
        : `${place} travel context${countPhrase}`;
    }
    const weatherParts = [
      typeof weather?.temperature === 'number' ? `${Math.round(weather.temperature)}°F` : null,
      typeof weather?.humidity === 'number' ? `${Math.round(weather.humidity)}% humidity` : null,
      typeof weather?.condition === 'string' ? weather.condition : null,
    ].filter(Boolean);
    return weatherParts.length > 0 ? weatherParts.join(' / ') : 'Weather context ready when available';
  }, [agentCues.destination, agentCues.month, agentMission, weather, dateLabel]);

  // Surface progress to the host so the title + progress + close can render in a
  // header strip above the bordered card rather than crowding the panel interior.
  useEffect(() => {
    onStatusChange?.({ progress, progressText, contextLine, headerTitle });
  }, [onStatusChange, progress, progressText, contextLine, headerTitle]);

  // The agent surfaces quick replies only for the cue it is currently asking
  // about, so they appear and disappear with the conversation instead of always
  // crowding the panel. Once there is enough context the lane is empty and the
  // Confirm action takes over.
  const neededFacet = nextNeededFacet(facets, mission, agentMode, items.length);
  const visibleQuickReplies = useMemo(() => {
    if (!neededFacet) return [];
    // A choice for the current question is already staged in the composer; keep
    // the lane clear until it is sent or cleared.
    if (pendingCueFacet === neededFacet) return [];
    return QUICK_REPLIES.filter((reply) => reply.facet === neededFacet);
  }, [neededFacet, pendingCueFacet]);

  const appendMessage = useCallback(
    (
      role: PanelMessage['role'],
      text: string,
      meta?: {
        activity?: BeamActivityStep[];
        elapsedMs?: number | null;
        answerLogId?: string;
        outcome?: BeamTurnOutcome;
      },
    ) => {
      setMessages((prev) => [
        ...prev,
        {
          id: newMessageId(),
          role,
          text,
          ...(meta?.activity && meta.activity.length > 0
            ? { activity: meta.activity, elapsedMs: meta.elapsedMs ?? null }
            : {}),
          ...(meta?.answerLogId ? { answerLogId: meta.answerLogId } : {}),
          ...(meta?.outcome ? { outcome: meta.outcome } : {}),
        },
      ]);
    },
    [],
  );

  // Append an agent line after running it through the formatter: strips internal
  // tool/debug wording, collapses repeated catalog status rows, and fronts a
  // catalog-unavailable answer with polished, user-facing copy. Flips the
  // catalog-failure flag so the cue lane can surface recovery actions.
  const pushAgentText = useCallback(
    (
      raw: string,
      meta?: {
        activity?: BeamActivityStep[];
        elapsedMs?: number | null;
        answerLogId?: string;
        outcome?: BeamTurnOutcome;
      },
    ): { catalogUnavailable: boolean } => {
      const { text, catalogUnavailable } = formatAgentResponse(raw);
      if (catalogUnavailable) setCatalogFailure(true);
      if (text) appendMessage('agent', text, meta);
      return { catalogUnavailable };
    },
    [appendMessage],
  );

  const callMission = useCallback(
    async (
      body: {
        action: 'chat' | 'execute_node';
        nodeId?: ScentMissionNodeId;
        userMessage?: string;
      },
      missionState: ScentMissionState,
    ): Promise<ScentMissionResponse | null> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Distinguish a timeout-abort (surface a real message) from a
      // supersede-abort (a newer request replaced this one — stay silent).
      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, MISSION_TIMEOUT_MS);

      try {
        const res = await apiFetch(SCENT_MISSION_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({
            ...body,
            sessionId: sessionIdRef.current,
            mission: missionState,
            context: {
              weather: buildMissionWeather(weather),
              wardrobe: buildMissionWardrobe(effectiveWithMeItems(items, withMeState)),
              wardrobeAvailability: { enabled: withMeState.enabled },
            },
          }),
        });

        const data = (await res.json().catch(() => null)) as
          | (ScentMissionResponse & { error?: string })
          | null;
        if (!res.ok || !data) {
          throw new Error(data?.error || 'The Beam Agent is unreachable right now. Try again in a moment.');
        }
        return data;
      } catch (err) {
        // A timeout reads as a normal failure (not an AbortError), so the turn's
        // catch handler shows a "try again" line instead of silently hanging.
        if (didTimeout) {
          throw new Error('The Beam Agent took too long to respond. Try again.');
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [authToken, items, weather, withMeState],
  );

  // Conversational turns go to the live Beam Agent (tool-calling, grounded in the
  // signed-in user's vault). Returns `handled: true` when the agent answered,
  // surfaced a live-run terminal failure, or the turn was superseded by a newer
  // one. `false` is reserved for cases where the live model is unavailable or the
  // run did not start, so the scripted path can still provide a reply.
  const runAgentTurn = useCallback(
    async (message: string): Promise<{ handled: boolean }> => {
      // Guests have no token; the agent requires auth, so use the scripted path.
      if (!authToken) return { handled: false };

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Fresh trail per run — each turn tells its own story of steps. Any cues,
      // proposal, OR curated-match reveal from a previous reply are now stale (the
      // user just answered). `resolved` belongs to the scripted resolution path and
      // is NOT produced by the agent; if a prior scripted turn left one mounted it
      // would otherwise linger pinned at the bottom of the scroll, decoupled from
      // the live conversation (the "curated match stuck under the chat" bug).
      activityIdRef.current = 0;
      runEmittedCuesRef.current = false;
      runDeliveredResultRef.current = false;
      setLastTurnOutcome(null);
      setActivity([]);
      setAgentSuggestions([]);
      setProposal(null);
      setAgentCardDelivered(false);
      setCurating(null);
      setResolved(null);

      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, BEAM_AGENT_TIMEOUT_MS);

      try {
        const result = await runBeamAgentMission({
          message,
          sessionId: beamSessionIdRef.current,
          weather: buildMissionWeather(weather),
          authToken,
          apiBaseUrl: API_BASE_URL,
          signal: controller.signal,
          onEvent: (event) => {
            // Build the ordered activity trail AND keep the one-line header note
            // (progressNote) in sync for the host strip above the card.
            if (event.type === 'status') {
              setProgressNote(event.label);
              const id = (activityIdRef.current += 1);
              setActivity((prev) => pushStatusStep(prev, id, event.label));
            } else if (event.type === 'tool_started') {
              setProgressNote(humanizeBeamTool(event.tool));
              const id = (activityIdRef.current += 1);
              setActivity((prev) => pushToolStep(prev, id, event.tool));
            } else if (event.type === 'tool_completed') {
              const id = (activityIdRef.current += 1);
              setActivity((prev) => completeToolStep(prev, id, event.tool, event.summary));
            } else if (event.type === 'suggestions') {
              // Stored now; rendered as cue chips once the run settles (!busy).
              if (event.items.length > 0) runEmittedCuesRef.current = true;
              setAgentSuggestions(event.items);
            } else if (event.type === 'proposal') {
              // The agent lined up a collection — surface a confirmation card
              // once the run settles. Nothing is added until the user taps Confirm.
              if (event.items.length > 0) {
                runDeliveredResultRef.current = true;
                setProposal({ proposalId: event.proposalId, items: event.items });
              }
            } else if (event.type === 'card') {
              runDeliveredResultRef.current = true;
              setAgentCardDelivered(true);
              // The agent surfaced a native UI card (radar / compare / kit board).
              // Drop it into the conversation as its own artifact the moment it
              // arrives, so it reads as "shown, then explained" before the answer.
              setMessages((prev) => [
                ...prev,
                { id: newMessageId(), role: 'card', text: '', card: event.card },
              ]);
            } else if (event.type === 'slots') {
              // The backend extracted structured cues from the user's free text.
              // Mirror them so the captured-cue count + mission-aware header
              // advance from typing alone, not just tapped chips. Full merged
              // state arrives each turn, so replace rather than merge.
              setAgentCues(event.slots ?? {});
              setAgentMission(event.mission ?? null);
            } else if (event.type === 'message_delta') {
              // Synthesis is streaming the answer — hold a stable phase note
              // rather than flashing raw partial text. Neutral wording because
              // this same pass also streams clarifying-question turns.
              setProgressNote('Composing your reply');
            }
          },
        });

        // Failed turns still persist extracted slots server-side. Retain the
        // returned session so fallback/retry does not silently start over.
        beamSessionIdRef.current = result.sessionId;
        sessionIdRef.current = result.sessionId;
        setSessionId(result.sessionId);
        // Durably remember the session (bound to this token) so a page reload can
        // rehydrate the transcript from GET /conversations/:sessionId (W-11).
        persistBeamSession(authToken, result.sessionId);
        if (result.status === 'completed') {
          // The user's Stop can also race a run that finishes anyway: if the
          // stream's completed frame lands before the local abort settles, the
          // full answer (and its recap + outcome flip) would render right after
          // the "Stopped there" confirmation — the agent visibly talking past
          // the stop. Settle silently, exactly like the stopped-frame race
          // below; the session keeps the turn server-side for the next note.
          if (stopIssuedRef.current) {
            setAgentSuggestions([]);
            return { handled: true };
          }
          // Freeze this run's trail onto the reply: seal any still-active row (the
          // run is over) and capture the elapsed time, so the answer carries its
          // own collapsible "Thought for Ns" recap above it.
          const frozenSteps = activityListRef.current.map((step) =>
            step.state === 'active' ? { ...step, state: 'done' as const } : step,
          );
          const elapsedMs =
            runStartedAtRef.current != null ? Date.now() - runStartedAtRef.current : null;
          // Only keep the per-turn "thinking" recap on turns that actually deliver
          // a result. A pure clarifying-question turn (offered cue chips, produced
          // no card/proposal) drops it, so the action trail no longer repeats on
          // every back-and-forth and reads as developer noise.
          const isClarifyingTurn = runEmittedCuesRef.current && !runDeliveredResultRef.current;
          // Completion contract: decide what this turn actually was before we let
          // the UI call it "Answered". A delivered card/proposal or real text
          // picks → answered; a "let me search the catalog first" stall → pending;
          // a clarifying question → needs_more_info. The recap label, the primary
          // CTA, and the feedback affordance all key off this — never off the bare
          // fact that the run finished.
          const outcome = classifyTurnOutcome({
            text: result.response,
            deliveredResult: runDeliveredResultRef.current,
            emittedCues: runEmittedCuesRef.current,
          });
          setLastTurnOutcome(outcome);
          // Feedback attaches to substantive answers only — a pure clarifying
          // question ("what's the occasion?") or an unfinished stall isn't
          // something to report. The server still logs that turn for diagnosis; it
          // just gets no final-answer UI verdict. Only a real `answered` turn
          // carries the durable answerLogId that opens the feedback control.
          pushAgentText(
            result.response,
            isClarifyingTurn
              ? { outcome }
              : {
                  activity: frozenSteps,
                  elapsedMs,
                  outcome,
                  ...(result.answerLogId && outcome === 'answered'
                    ? { answerLogId: result.answerLogId }
                    : {}),
                },
          );
          return { handled: true };
        }
        // The user's Stop races the server's cooperative stop: if the stream's
        // `failed { code: 'stopped' }` frame lands before the local abort
        // settles, this branch would append a SECOND "Stopped there" line and
        // flip the flow state to error ("Try again") after a deliberate stop.
        // The stop handler already appended the calm confirmation — settle
        // silently, exactly like the abort path below.
        if (result.code === 'stopped' && stopIssuedRef.current) {
          setAgentSuggestions([]);
          return { handled: true };
        }
        if (shouldUseScriptedFallbackForBeamFailure(result.code)) {
          setAgentSuggestions([]);
          return { handled: false };
        }
        // The turn ended without an answer. Any chips streamed mid-run belong to
        // an answer that never arrived — clearing them keeps the cue lane's
        // "Answer this question…" header from framing a failure message. Marking
        // the outcome `pending` flips the completion contract to its error state,
        // so the primary CTA reads "Try again" instead of a stale "Recommend now".
        setAgentSuggestions([]);
        setLastTurnOutcome('pending');
        pushAgentText(beamTerminalFailureMessage(result.code));
        return { handled: true };
      } catch (err) {
        // A supersede-abort (newer turn replaced this one) or an explicit
        // user-stop must stay silent and NOT trigger the fallback. A
        // timeout-abort or network error falls back to the scripted path; either
        // way, chips from the broken run would frame the wrong reply — drop them.
        setAgentSuggestions([]);
        if (controller.signal.aborted && !didTimeout) {
          return { handled: true };
        }
        return { handled: false };
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [authToken, pushAgentText, weather],
  );

  const applyResponse = useCallback(
    (
      response: ScentMissionResponse,
      base: ScentMissionState,
      options?: { appendAssistant?: boolean },
    ) => {
      sessionIdRef.current = response.sessionId;
      setSessionId(response.sessionId);
      const nextMission = applyScentMissionUpdates(base, response.nodeUpdates, response.missionPatch);
      setMission(nextMission);

      const patchedCalibration = response.missionPatch?.calibration;
      if (patchedCalibration?.destination || patchedCalibration?.energy) {
        setFacets((prev) => ({
          ...prev,
          ...(patchedCalibration.destination ? { occasion: patchedCalibration.destination } : {}),
          ...(patchedCalibration.energy ? { mood: patchedCalibration.energy } : {}),
        }));
      }

      if (response.recommendation) {
        setResolved({
          recommendation: response.recommendation,
          item: findWardrobeMatch(items, response.recommendation),
        });
      }

      if (options?.appendAssistant) {
        const text = response.recommendation
          ? recommendationMessage(response.recommendation)
          : response.premiumLock
            ? 'Premium mode is staged for deeper note architecture. Standard curation remains ready here.'
            : response.assistantMessage;
        if (text) appendMessage('agent', text);
      }
      return nextMission;
    },
    [appendMessage, items],
  );

  const updateFacetsAndMission = useCallback(
    (
      nextFacetPatch: FacetState,
      calibration?: { destination?: ScentMissionDestination; energy?: ScentMissionEnergy },
      baseMission = mission,
    ) => {
      const nextFacets = { ...facets, ...nextFacetPatch };
      const nextMission = mergeCalibration(baseMission, calibration?.destination, calibration?.energy);
      setFacets(nextFacets);
      setMission(nextMission);
      return { nextFacets, nextMission };
    },
    [facets, mission],
  );

  const runResolution = useCallback(
    async (
      trigger: 'fast' | 'curate',
      startingMission = mission,
      startingFacets = facets,
    ) => {
      if (busy) return;
      // A deliberate user action starts this turn — re-arm transcript follow so
      // the run's output is kept in frame even if they had scrolled up before.
      followStreamRef.current = true;
      if (items.length === 0) {
        appendMessage('agent', firstMissingPrompt(startingFacets, startingMission, agentMode, items.length));
        return;
      }

      const fastDefaults = trigger === 'fast' ? missionWithDefaultsForFast(startingMission) : null;
      let currentMission = fastDefaults ? fastDefaults.mission : startingMission;

      // "Just go" stays available, but be honest: if the user gave no occasion
      // or mood, say the pick is a flexible everyday read rather than letting it
      // imply a brief they never set.
      if (fastDefaults?.usedDefaults) {
        appendMessage(
          'agent',
          "No occasion or mood set yet — I'll keep this flexible and pull a versatile match for today's air. Tell me the setting or the vibe and I'll sharpen it.",
        );
      }

      if (!currentMission.calibration.destination || !currentMission.calibration.energy) {
        appendMessage('agent', firstMissingPrompt(startingFacets, currentMission, agentMode, items.length));
        setMission(currentMission);
        return;
      }

      setBusy(true);
      setResolved(null);
      setActivity([]);
      setAgentSuggestions([]);
      setProposal(null);
      setCurating(null);
      setCatalogFailure(false);
      setMission(currentMission);
      setProgressNote(trigger === 'fast' ? 'Fast curation in progress' : 'Curating from your vault');

      try {
        for (const nodeId of RESOLUTION_SEQUENCE) {
          const nodeStatus = currentMission.nodes[nodeId];
          if (nodeStatus === 'complete') continue;
          if (nodeStatus === 'locked') {
            appendMessage('system', 'The Beam Agent needs one more cue before it can continue.');
            break;
          }

          const runningMission: ScentMissionState = {
            ...currentMission,
            nodes: { ...currentMission.nodes, [nodeId]: 'running' },
          };
          setMission(runningMission);
          setProgressNote(PROGRESS_COPY[nodeId]);
          const response = await callMission({ action: 'execute_node', nodeId }, runningMission);
          if (!response) continue;
          currentMission = applyResponse(response, runningMission, {
            appendAssistant: nodeId === 'resolution-standard',
          });
          if (response.recommendation) break;
        }
      } catch (err) {
        if (!(err instanceof Error && err.name === 'AbortError')) {
          appendMessage(
            'system',
            err instanceof Error ? err.message : 'The Beam Agent could not complete that turn. Try again.',
          );
        }
      } finally {
        setBusy(false);
        setProgressNote('');
      }
    },
    [agentMode, appendMessage, applyResponse, busy, callMission, facets, items.length, mission],
  );

  const handleQuickReply = useCallback(
    (reply: QuickReply) => {
      if (busy) return;
      // A cue is a shortcut for typing — it drops the option straight into the
      // composer instead of firing a chat message. The user reviews it and hits
      // send (or refines it) so nothing is committed behind their back, and the
      // conversation stays clean. We deliberately do not focus the field, so the
      // mobile keyboard stays down and the next cue is a tap away.
      setComposer(reply.label);
      setPendingCueFacet(reply.facet);
    },
    [busy],
  );

  // An agent-offered chip (follow-up question answer). Same low-friction pattern
  // as a facet cue — it fills the composer so the user reviews + sends — but it
  // carries no facet, so the staged-cue Confirm/Cancel pair is not implied.
  const handleAgentSuggestion = useCallback(
    (suggestion: BeamSuggestion) => {
      if (busy) return;
      setComposer(suggestion.value || suggestion.label);
      setPendingCueFacet(null);
    },
    [busy],
  );

  // The user approved the proposed collection. Add each through the host's
  // normal wardrobe path, holding a "curating" state until they're ready, then
  // report back. This is the only place the flow writes to the vault.
  const handleConfirmProposal = useCallback(async () => {
    if (!proposal || !onCurateCollection || curating) return;
    // Confirming the proposal is a deliberate user action — keep its progress
    // and result in frame.
    followStreamRef.current = true;
    const collection = proposal.items;
    setCurating({ total: collection.length, progress: null });
    try {
      const result = await onCurateCollection(collection, (p) => {
        setCurating({ total: collection.length, progress: p });
      });
      setCurating(null);
      setProposal(result.failedItems.length > 0 ? { ...proposal, items: result.failedItems } : null);
      const failedNames = result.failedItems.map((item) => item.name);
      const summary = result.added === 0
        ? "I couldn't add those to your vault just now. The failed picks are ready to retry."
        : result.added === result.total
          ? `Done — all ${result.total} are in your vault and curated. Ready to wear.`
          : `Added ${result.added} of ${result.total}. ${failedNames.join(', ')} failed and can be retried below.`;
      appendMessage('agent', summary);
    } catch {
      setCurating(null);
      appendMessage('system', 'Adding the collection ran into a problem. Please try again.');
    }
  }, [proposal, onCurateCollection, curating, appendMessage]);

  const handleDeclineProposal = useCallback(() => {
    if (curating) return;
    setProposal(null);
    appendMessage('agent', "No problem — I'll hold off. Tell me what to change and I'll line up a different set.");
  }, [curating, appendMessage]);

  // The user tapped "Add new to vault" on a travel-kit card. Same vault-write
  // path as confirming a proposal, just sourced from the card's new lane — so a
  // kit board is fully actionable without a separate proposal card.
  const handleAddKitPicks = useCallback(
    async (items: BeamProposalItem[], proposalId?: string) => {
      if (!onCurateCollection || curating || items.length === 0) return;
      if (proposalId && curatedKitIds.has(proposalId)) return; // already added — don't double-write
      setCurating({ total: items.length, progress: null });
      try {
        const result = await onCurateCollection(items, (p) => {
          setCurating({ total: items.length, progress: p });
        });
        setCurating(null);
        if (proposalId && result.failedItems.length === 0) setCuratedKitIds((prev) => new Set(prev).add(proposalId));
        if (result.failedItems.length > 0) {
          setProposal({ proposalId: proposalId ?? `retry-${Date.now()}`, items: result.failedItems });
        }
        const failedNames = result.failedItems.map((item) => item.name);
        const summary = result.added === 0
          ? "I couldn't add those to your vault just now. The failed picks are ready to retry."
          : result.added === result.total
            ? `Done — all ${result.total} new picks are in your vault.`
            : `Added ${result.added} of ${result.total}. ${failedNames.join(', ')} failed and can be retried below.`;
        appendMessage('agent', summary);
      } catch {
        setCurating(null);
        appendMessage('system', 'Adding those to your vault ran into a problem. Please try again.');
      }
    },
    [onCurateCollection, curating, curatedKitIds, appendMessage],
  );

  // The core send path, decoupled from the form event so recovery actions (e.g.
  // "Retry catalog search") can re-run a turn without retyping. `echoUser` adds
  // the user bubble (false for an automatic retry of the prior turn).
  const submitMessage = useCallback(
    async (rawText: string, opts?: { echoUser?: boolean }) => {
      const trimmed = rawText.trim();
      if (!trimmed || busy || curating !== null) return;
      const echoUser = opts?.echoUser ?? true;
      // The user just sent a message — re-arm transcript follow so their turn
      // (and the streaming reply) is kept in frame even if they had scrolled up.
      followStreamRef.current = true;

      // A fresh turn clears any prior catalog-failure recovery state.
      setCatalogFailure(false);
      setLastUserMessage(trimmed);
      if (echoUser) appendMessage('user', trimmed);

      const inferred = inferTextFacets(trimmed);
      const { nextFacets, nextMission } = updateFacetsAndMission(
        inferred.facets,
        { destination: inferred.destination, energy: inferred.energy },
      );
      const canCurate = hasEnoughContext(nextFacets, nextMission, agentMode);

      // Routing. Fast mode is the express scripted lane: skip the conversation
      // and curate straight into the "Curated match" reveal card. Every other
      // mode sends free text to the live tool-calling agent (the conversational
      // brain) — it answers in the chat, grounded in the real vault + catalog.
      // The scripted reveal card is reserved for the EXPLICIT Confirm / Curate
      // button so the two engines never interleave inside one conversation (the
      // bug where a typed request surprised the user with a reveal card while
      // they were mid-chat with the agent).
      if (agentMode === 'fast') {
        await runResolution('fast', nextMission, nextFacets);
        return;
      }

      setBusy(true);
      setProgressNote('Thinking');
      const thinkingStartedAt = Date.now();
      try {
        // Try the live tool-calling agent first. If it answers (or is superseded)
        // we're done; otherwise fall through to the scripted mission path below.
        const agentTurn = await runAgentTurn(trimmed);
        if (agentTurn.handled) {
          return;
        }
        // Agent declined/failed — drop its trail so the scripted fallback shows
        // its own plain thinking beat, not a half-built agent timeline.
        setActivity([]);

        const response = await callMission(
          { action: 'chat', userMessage: modeInstruction(agentMode, tone, trimmed) },
          nextMission,
        );
        // Hold the typing beat for a deliberate minimum so the reply (and the
        // next set of cues) never snaps in before the user can read it.
        const elapsed = Date.now() - thinkingStartedAt;
        if (!calmMotion && elapsed < MIN_THINKING_MS) {
          await new Promise((resolve) => setTimeout(resolve, MIN_THINKING_MS - elapsed));
        }
        if (response) {
          applyResponse(response, nextMission, { appendAssistant: false });
        }
        const fallback = firstMissingPrompt(nextFacets, nextMission, agentMode, items.length);
        const assistantText = canCurate ? ENOUGH_CONTEXT_PROMPT : fallback;
        pushAgentText(safeAssistantText(response?.assistantMessage, assistantText));
      } catch (err) {
        if (!(err instanceof Error && err.name === 'AbortError')) {
          appendMessage('system', err instanceof Error ? err.message : 'The Beam Agent is unreachable. Try again.');
          appendMessage('agent', firstMissingPrompt(nextFacets, nextMission, agentMode, items.length));
        }
      } finally {
        setBusy(false);
        setProgressNote('');
      }
    },
    [
      agentMode,
      appendMessage,
      applyResponse,
      busy,
      calmMotion,
      callMission,
      curating,
      items.length,
      pushAgentText,
      runAgentTurn,
      runResolution,
      tone,
      updateFacetsAndMission,
    ],
  );

  const handleSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = composer.trim();
      if (!trimmed || busy || curating !== null) return;
      setComposer('');
      setSettingsOpen(false);
      await submitMessage(trimmed, { echoUser: true });
    },
    [busy, composer, curating, submitMessage],
  );

  // The user halts the current turn (the send control becomes Stop while the
  // agent works). Aborting the controller cancels the run POST / SSE stream, and
  // the client's abort path fires the cooperative server stop
  // (`POST /runs/:id/stop`) so the backend loop doesn't keep working a turn the
  // user walked away from. The aborted promise settles through the existing
  // silent supersede path (no error bubble); the calm confirmation line is
  // appended here instead, once, and the session is preserved for the next note.
  const handleStopTurn = useCallback(() => {
    if (!busy || stopIssuedRef.current) return;
    stopIssuedRef.current = true;
    abortRef.current?.abort();
    appendMessage('agent', BEAM_TERMINAL_FAILURE_COPY.stopped);
  }, [busy, appendMessage]);

  // ── State-aware recovery / refinement actions ──────────────────────────────
  // Catalog-failure recovery: re-run the same turn, curate from the vault, or
  // invite the user to name bottles to search.
  const retryCatalog = useCallback(() => {
    if (busy) return;
    const msg = lastUserMessage.trim();
    if (msg) void submitMessage(msg, { echoUser: false });
    else void runResolution('curate');
  }, [busy, lastUserMessage, runResolution, submitMessage]);

  const recommendNow = useCallback(() => {
    if (busy) return;
    void submitMessage('Recommend now with what you know. You decide.', { echoUser: true });
  }, [busy, submitMessage]);

  const promptManualBottles = useCallback(() => {
    if (busy) return;
    setCatalogFailure(false);
    appendMessage(
      'agent',
      "Tell me the bottles you'd like me to look at — type a name or two and I'll work them into the rotation.",
    );
    composerRef.current?.focus();
  }, [appendMessage, busy]);

  // Completed-state actions: refine the pick, look at more bottles, or restart.
  const refinePick = useCallback(() => {
    if (busy) return;
    appendMessage(
      'agent',
      'Happy to adjust — tell me what to change: lighter, bolder, a different vibe, or a new setting.',
    );
    composerRef.current?.focus();
  }, [appendMessage, busy]);

  const startOver = useCallback(() => {
    if (busy) return;
    abortRef.current?.abort();
    setResolved(null);
    // Clear the live-agent deliverables too, or `hasMatch` (resolved || proposal)
    // would keep the header on "Match ready" after a cold-start reset.
    setProposal(null);
    setAgentCardDelivered(false);
    beamSessionIdRef.current = undefined;
    // Drop the persisted session too — an explicit fresh start must not rehydrate
    // the old thread on the next reload.
    clearBeamSession();
    setCurating(null);
    setCatalogFailure(false);
    setLastTurnOutcome(null);
    setFacets({});
    setAgentCues({});
    setAgentMission(null);
    setMission(createScentMissionState());
    setComposer('');
    setPendingCueFacet(null);
    setProgressNote('');
    appendMessage('agent', 'Fresh start — tell me about your day and I will curate again.');
  }, [appendMessage, busy]);

  const handlePremiumPreview = useCallback(async () => {
    if (busy) return;
    setAgentMode('premium');
    setBusy(true);
    setProgressNote(PROGRESS_COPY['resolution-premium']);
    try {
      const response = await callMission({ action: 'execute_node', nodeId: 'resolution-premium' }, mission);
      if (response) applyResponse(response, mission, { appendAssistant: true });
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        appendMessage('system', err instanceof Error ? err.message : 'Premium preview is unavailable.');
      }
    } finally {
      setBusy(false);
      setProgressNote('');
    }
  }, [appendMessage, applyResponse, busy, callMission, mission]);

  const handleReveal = useCallback(() => {
    if (!resolved?.item) return;
    onRevealMatch(resolved.item, resolved.recommendation.engine, resolved.recommendation.reason);
  }, [onRevealMatch, resolved]);

  // Bridge the live agent's structured pick to the SAME immersive overlay the
  // scripted resolver opens. The agent's proposal already carries the catalog
  // profile, so we score the hero (item[0]) client-side against the current
  // weather + calibration and project it into the reveal — no second server
  // round-trip, and it stays coherent with the chat (it's this turn's own pick).
  const proposalReveal = useMemo(
    () =>
      proposal && proposal.items.length > 0
        ? buildAgentReveal(proposal.items[0], mission.calibration, buildMissionWeather(weather))
        : null,
    [proposal, mission.calibration, weather],
  );

  const handleRevealProposalHero = useCallback(() => {
    if (!proposalReveal) return;
    onRevealMatch(proposalReveal.fragrance, proposalReveal.engine, proposalReveal.reason);
  }, [onRevealMatch, proposalReveal]);

  // Per-item "View": open a proposed (not-yet-owned) fragrance in the wardrobe
  // detail card, where the user can add it to the vault. Builds a throwaway
  // `Fragrance` from the proposal item via the same mapping the reveal uses.
  const handleViewProposalItem = useCallback(
    (item: BeamProposalItem) => {
      onViewProposalItem?.(proposalItemToFragrance(item));
    },
    [onViewProposalItem],
  );

  // The placeholder doubles as the instructions: tap a cue below to fill this
  // field, or type — then send. Keeps the flow self-evident with no extra chrome.
  // Once a recommendation is on screen the composer is no longer a cold-start
  // prompt — it's a follow-up line, so the copy advances to invite refinement
  // instead of repeating "describe your day" beneath an answer.
  // State-aware placeholder: the contract helper owns the post-answer / pending /
  // error / needs-more-info copy; cold-start states fall through to the
  // mode-specific opening line so the field always tells the user what to do next.
  const composerPlaceholder =
    composerPlaceholderForState(flowState) ??
    (agentMode === 'fast'
      ? 'Tap a cue or type'
      : agentMode === 'premium'
        ? 'Describe the impression'
        : 'Describe your day');

  const actionControls = (
    <div ref={settingsRegionRef} className="relative mx-auto mt-4 w-full max-w-[52rem] sm:mt-5">
      <div className="mb-2 flex min-h-[1.25rem] items-center justify-end gap-2 pr-1">
        {/* No status text lives next to the avatar anymore. It used to echo the
            exact live phase ("Reading your vault", "Searching the catalog") that
            the in-log activity trail already shows step-by-step — so the user saw
            the same line twice, once in the chat bubble and once beside the icon.
            The trail is now the single source of granular progress; the avatar's
            pulse alone signals the concierge is working here, and the calm phase
            still reads in the header strip above the card (a different register,
            not adjacent duplication). */}
        {/* Pulse the avatar while the agent is busy OR composing its opening
            greeting, so the open reads as the agent coming alive and writing —
            not a static panel that suddenly drops dots into an empty box. */}
        <span
          className="scent-beam-avatar"
          data-thinking={busy || !introReady ? 'true' : undefined}
        >
          <img
            src="/scent-concierge-avatar.png"
            alt="ScentCast Beam Agent"
            width={36}
            height={36}
            loading="lazy"
            decoding="async"
            className="h-9 w-9 rounded-full border border-scent-accent/35 object-cover shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
          />
        </span>
      </div>
      <form
        ref={composerFormRef}
        onSubmit={handleSubmit}
        className="scent-lux-input scent-vault-search-input scent-beam-composer scent-command-control flex w-full items-center gap-2 rounded-full px-2.5 sm:px-3"
      >
        <button
          type="button"
          onClick={() => setSettingsOpen((open) => !open)}
          aria-expanded={settingsOpen}
          aria-controls="scent-mission-settings"
          className="scent-beam-composer-control inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-scent-accent focus-visible:outline-none sm:h-11 sm:w-11"
          aria-label="Adjust Beam Agent settings"
          title="Adjust settings"
        >
          <SlidersHorizontal size={17} strokeWidth={1.8} aria-hidden />
        </button>
        <input
          ref={composerRef}
          type="text"
          value={composer}
          onChange={(event) => setComposer(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
          onFocus={() => setComposerFocused(true)}
          onBlur={() => {
            setComposerFocused(false);
            // Always recover the viewport once the keyboard settles — including
            // the send path, where the field disabling itself (busy) forces this
            // blur. Skipping that case left the page stranded wherever the iOS
            // keyboard had displaced it ("stuck cropped after send"): nothing
            // else ever restored scroll, because busy never re-runs recovery
            // when it clears. recoverViewportAfterKeyboard waits for the
            // visualViewport resize to settle before its instant correction, so
            // it does not yank the page mid-dismiss.
            recoverViewportAfterKeyboard();
          }}
          // While the concierge is composing, lock the field and swap the
          // placeholder to a calm status line so it never looks like the user is
          // meant to keep typing mid-generation (no ambiguous "can I type / cancel /
          // wait?" state). The send button shows the spinner alongside.
          disabled={busy}
          placeholder={busy ? 'Composing your pick…' : composerFocused ? '' : composerPlaceholder}
          aria-label="Message the Beam Agent"
          autoComplete="off"
          className={`min-w-0 flex-1 bg-transparent px-1 ${composer ? 'text-left' : 'text-center'} text-[16px] font-medium tracking-[0.015em] text-foreground caret-[#f5bd69] outline-none placeholder-shown:text-ellipsis placeholder:text-[14px] placeholder:text-[#d8c9b5]/72 disabled:cursor-not-allowed disabled:placeholder:text-[#d8c9b5]/55`}
        />
        {busy ? (
          // While a turn runs the slot becomes a live Stop control (the standard
          // chat pattern): the user can halt a long run instead of being locked
          // out for the full timeout with only a spinner to look at.
          <button
            type="button"
            onClick={handleStopTurn}
            className="scent-beam-composer-control inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-scent-accent focus-visible:outline-none sm:h-11 sm:w-11"
            aria-label="Stop this response"
            title="Stop"
          >
            <Square size={13} fill="currentColor" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!composer.trim() || curating !== null}
            className="scent-beam-composer-control inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-scent-accent focus-visible:outline-none disabled:opacity-40 sm:h-11 sm:w-11"
            aria-label="Send message"
          >
            <Send size={16} aria-hidden />
          </button>
        )}
      </form>

      <AnimatePresence initial={false}>
        {settingsOpen ? (
          <m.div
            id="scent-mission-settings"
            initial={calmMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            transition={calmMotion ? { duration: 0.18, ease: SCENT_EASE } : { type: 'spring', stiffness: 380, damping: 30 }}
            className="absolute bottom-full left-0 right-0 z-20 mb-3 rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/22 bg-[#0c0a07]/95 p-3 text-center shadow-[0_-10px_34px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,236,183,0.06)]"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="scent-type-label mb-1.5 text-center text-scent-accent/90">Response mode</p>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {MODE_OPTIONS.map(({ id, label, icon: Icon }) => {
                    const selected = agentMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setAgentMode(id)}
                        aria-pressed={selected}
                        className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 py-1.5 scent-type-chip transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-scent-accent/40 ${
                          selected
                            ? 'border-scent-accent/78 bg-scent-accent/13 text-foreground'
                            : 'border-white/20 text-scent-text-muted hover:border-scent-accent/45 hover:text-foreground'
                        }`}
                      >
                        <Icon size={12} strokeWidth={2} aria-hidden />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <p className="scent-type-label mb-1.5 text-center text-scent-accent/90">Tone</p>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {TONE_OPTIONS.map(({ id, label }) => {
                    const selected = tone === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTone(id)}
                        aria-pressed={selected}
                        className={`min-h-10 rounded-full border px-3 py-1.5 scent-type-chip transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-scent-accent/40 ${
                          selected
                            ? 'border-scent-accent/70 text-foreground'
                            : 'border-white/18 text-scent-text-muted hover:border-scent-accent/42 hover:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );

  // The impressions / Confirm lane lives BELOW the card (portaled into the host
  // container) so it never crowds or shrinks the conversation. When there are
  // more than two contextual cues they scroll as a marquee any time the agent is
  // waiting on input; two or fewer stay centered and static.
  const showCueMarquee = !calmMotion && visibleQuickReplies.length > 2;

  // Changes whenever the cue set changes, the cue bar becomes ready, or the portal
  // container is resolved. This ensures the swipe listeners attach against the live DOM node.
  const cueMarqueeKey = `${cuesReady}-${Boolean(cueBarContainer)}|` +
    visibleQuickReplies.map((reply) => `${reply.facet}-${reply.value}`).join('|');

  // Make the cue marquee swipeable like every other marquee in the app (hero,
  // atmosphere, community) instead of a pause-only CSS ticker — and, critically,
  // give it the iOS pan-y/touchmove contract the shared hook owns so horizontal
  // drags survive Safari's pointercancel.
  useMarqueeSwipe(cueTrackRef, {
    distanceVar: '--cue-marquee-distance',
    durationVar: '--cue-marquee-duration',
    resetKey: cueMarqueeKey,
  });

  // Feed the hook the live loop distance: the `-50%` keyframe advances by exactly
  // one group's width per loop, so the measured group width is the px distance.
  useLayoutEffect(() => {
    if (!showCueMarquee) return;
    const track = cueTrackRef.current;
    const group = cueGroupRef.current;
    if (!track || !group) return;
    let cancelled = false;
    let raf = 0;
    // A hidden portal host or a mid-transition frame can measure the group at
    // 0 width. Retry across a few frames instead of silently leaving the track
    // un-armed (`marqueeReady` stuck false no-ops useMarqueeSwipe's pointerdown
    // while `touch-action: pan-y` blocks native horizontal panning — the lane
    // would freeze under the finger). The ResizeObserver below still covers
    // later size changes beyond this bounded window.
    let zeroWidthRetries = 0;

    const measure = () => {
      if (cancelled) return;
      const distance = group.getBoundingClientRect().width;
      if (distance <= 0) {
        if (zeroWidthRetries < 20) {
          zeroWidthRetries += 1;
          raf = window.requestAnimationFrame(measure);
        }
        return;
      }
      track.style.setProperty('--cue-marquee-distance', `${distance}px`);
      track.dataset.marqueeReady = 'true';
    };

    track.dataset.marqueeReady = 'false';
    // Arm the swipe hook against the CURRENT layout immediately — waiting for
    // fonts.ready + rAF left a window where the first touch found the track
    // un-armed. The font-settle re-measure below only refines the distance.
    measure();
    const start = () => {
      raf = window.requestAnimationFrame(measure);
    };
    // Fonts changing width after load would desync the loop; measure once they settle.
    if (document.fonts?.ready) {
      void document.fonts.ready.then(start);
    } else {
      start();
    }

    const resizeObserver = new ResizeObserver(() => measure());
    resizeObserver.observe(group);
    window.addEventListener('resize', measure);

    return () => {
      cancelled = true;
      if (raf) window.cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [showCueMarquee, cueMarqueeKey]);

  const cueChipClass =
    'scent-beam-cue inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 scent-type-chip focus-visible:outline-none disabled:opacity-45';

  // The marquee's second copy only fills the loop: tappable, but not a tab stop.
  const renderCueChip = (reply: QuickReply, key: string, isLoopCopy: boolean) => (
    <button
      key={key}
      type="button"
      tabIndex={isLoopCopy ? -1 : undefined}
      onClick={() => handleQuickReply(reply)}
      disabled={busy}
      data-facet={reply.facet}
      className={cueChipClass}
      title={`${FACET_LABELS[reply.facet]}: ${reply.value}`}
    >
      {reply.label}
    </button>
  );

  // The curated-match reveal is the payoff of the whole flow, so it does not
  // simply pop in: the card eases up while its lines stagger in beneath it.
  const revealContainer = useMemo(
    () => ({
      hidden: calmMotion ? {} : { opacity: 0, y: 12, scale: 0.985 },
      show: {
        opacity: 1,
        y: 0,
        scale: 1,
        transition: calmMotion
          ? { duration: 0 }
          : { duration: 0.46, ease: SCENT_EASE, staggerChildren: 0.07, delayChildren: 0.1 },
      },
    }),
    [calmMotion],
  );
  const revealItem = useMemo(
    () => ({
      hidden: calmMotion ? {} : { opacity: 0, y: 8 },
      show: {
        opacity: 1,
        y: 0,
        transition: calmMotion ? { duration: 0 } : { duration: 0.36, ease: SCENT_EASE },
      },
    }),
    [calmMotion],
  );

  const hasConfirmAction = items.length > 0 && (enoughContext || agentMode === 'fast');
  // The primary "Recommend now" CTA changes meaning with the flow state: it's
  // hidden once an answer is on screen, disabled + "Finding picks…" while
  // thinking, and "Try again" after a stalled turn — never a stale "Recommend
  // now" that loops with the same meaning after an answer or pending response.
  const recommendCta = recommendCtaForState(flowState);
  const hasRecommendNowAction =
    items.length > 0 && conversationStarted && !recommendCta.hidden;
  const hasPreviewAction = agentMode === 'premium';
  const hasActionRow = hasConfirmAction || hasRecommendNowAction || hasPreviewAction;
  // A cue has been tapped into the composer but not sent yet. Tapping a cue used
  // to blank the lane entirely, forcing the user to hunt for the small send
  // arrow; instead we surface an explicit Confirm / Cancel pair right where the
  // cues were.
  const hasStagedCue = Boolean(pendingCueFacet) && composer.trim().length > 0;
  // ── State-aware cue lane ───────────────────────────────────────────────────
  // The lane's content tracks the conversation state instead of always showing
  // vibe cues: after a catalog failure it offers recovery actions; after a
  // curated match it offers refine / search-more / restart. These take over the
  // lane (the vibe cues, agent suggestions, and Confirm row are suppressed) so
  // the chips below the card always match what just happened.
  type StateAction = { key: string; label: string; icon: LucideIcon; onClick: () => void };
  const recoveryActions: StateAction[] =
    catalogFailure && !resolved
      ? [
          { key: 'retry', label: 'Retry catalog search', icon: RefreshCw, onClick: retryCatalog },
          {
            key: 'vault',
            label: 'Build from my vault',
            icon: Sparkles,
            onClick: () => void runResolution('curate'),
          },
          { key: 'manual', label: "I'll name bottles to search", icon: Search, onClick: promptManualBottles },
        ]
      : [];
  const completedActions: StateAction[] = resolved
    ? [
        { key: 'refine', label: 'Refine this pick', icon: Wand2, onClick: refinePick },
        { key: 'more', label: 'Search more bottles', icon: Search, onClick: promptManualBottles },
        { key: 'restart', label: 'Start over', icon: RotateCcw, onClick: startOver },
      ]
    : [];
  const stateActions = recoveryActions.length ? recoveryActions : completedActions;
  const hasStateActions = stateActions.length > 0;
  const stateActionLabel = recoveryActions.length ? 'Catalog unavailable — pick a path' : 'What next?';

  // The agent asked a follow-up and offered tap chips. While they're showing
  // they own the lane — they ARE the answer to its question — so they take
  // precedence over the static facet cues until the user taps or types. A strong
  // conversation state (catalog failure / resolved match) still outranks them.
  const showAgentSuggestions = agentSuggestions.length > 0 && !busy && !hasStateActions;
  // Hold the whole lane back until the greeting has settled, so the panel never
  // opens with a row of cues already sitting there.
  const cueBar =
    !cuesReady ||
    (!hasStateActions &&
      !showAgentSuggestions &&
      visibleQuickReplies.length === 0 &&
      !hasActionRow &&
      !hasStagedCue) ? null : (
      <m.div
        initial={calmMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
        transition={{ duration: 0.42, ease: SCENT_EASE }}
        className="mx-auto w-full max-w-[52rem]"
        aria-label="Beam Agent quick replies"
        data-testid="scent-mission-cue-bar"
      >
        {hasStateActions ? (
          <div data-testid="scent-mission-state-actions">
            <p className="scent-type-label text-center text-scent-text-subtle">{stateActionLabel}</p>
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
              {stateActions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.key}
                    type="button"
                    onClick={action.onClick}
                    disabled={busy}
                    className={cueChipClass}
                  >
                    <Icon size={12} aria-hidden />
                    {action.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : showAgentSuggestions ? (
          <div className="flex flex-col items-center" data-testid="beam-agent-suggestions">
            <p className="scent-type-label text-center text-scent-text-subtle">
              Answer this question, then I will recommend
            </p>
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
              {agentSuggestions.map((suggestion, index) => (
                <m.button
                  key={`${suggestion.label}-${index}`}
                  type="button"
                  onClick={() => handleAgentSuggestion(suggestion)}
                  disabled={busy}
                  initial={calmMotion ? false : { opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.18, ease: SCENT_EASE, delay: calmMotion ? 0 : index * 0.045 }}
                  className={cueChipClass}
                  title={suggestion.label}
                >
                  {suggestion.label}
                </m.button>
              ))}
            </div>
          </div>
        ) : (
          <>
        {hasActionRow ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {hasConfirmAction ? (
              <button
                type="button"
                onClick={() => void runResolution(agentMode === 'fast' ? 'fast' : 'curate')}
                disabled={busy}
                className="scent-primary-button scent-beam-confirm-button inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[var(--radius-scent)] px-7 py-2.5 text-[12px] font-bold uppercase tracking-[0.18em] disabled:opacity-55"
              >
                <Sparkles size={13} strokeWidth={2} aria-hidden />
                {/* State the action, not a bare "Confirm": the tap visibly
                    curates a match from the user's vault, so it never reads as
                    the agent silently switching into an auto mode. */}
                <span>Curate my match</span>
              </button>
            ) : null}
            {hasRecommendNowAction && !hasConfirmAction ? (
              <button
                type="button"
                onClick={flowState === 'error' && !catalogFailure ? retryCatalog : recommendNow}
                disabled={busy || recommendCta.disabled}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-scent-accent/42 px-5 py-2.5 text-[12px] font-semibold text-foreground transition-colors hover:bg-scent-accent/10 disabled:opacity-45"
              >
                {recommendCta.disabled ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <Zap size={13} aria-hidden />
                )}
                {recommendCta.label}
              </button>
            ) : null}
            {hasPreviewAction ? (
              <button
                type="button"
                onClick={() => void handlePremiumPreview()}
                disabled={busy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-scent-accent/42 px-3 py-1.5 scent-type-chip text-scent-accent transition-colors hover:bg-scent-accent/10 disabled:opacity-45"
              >
                <Lock size={12} aria-hidden />
                Preview
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Contextual cues for the agent's current question. A single quiet line
            spells out the flow so the lane needs no thinking: tap → it fills the
            box → send. */}
        {visibleQuickReplies.length > 0 ? (
          <>
          <p className={`scent-type-label text-center text-scent-text-subtle ${hasActionRow ? 'mt-2.5' : ''}`}>
            Choose a cue or type your own
          </p>
          {showCueMarquee ? (
            <div
              className="scent-cue-marquee mt-1.5"
              data-marquee-paused={marqueePaused || busy ? 'true' : undefined}
              onPointerDown={() => setMarqueePaused(true)}
              onPointerUp={() => setMarqueePaused(false)}
              onPointerCancel={() => setMarqueePaused(false)}
              onPointerLeave={() => setMarqueePaused(false)}
            >
              <div
                ref={cueTrackRef}
                className="scent-cue-marquee-track"
                style={{ '--cue-marquee-duration': `${Math.max(visibleQuickReplies.length * 3.2, 9)}s` } as React.CSSProperties}
              >
                {[0, 1].map((copy) => (
                  <div
                    className="scent-cue-marquee-group"
                    key={copy}
                    ref={copy === 0 ? cueGroupRef : undefined}
                    aria-hidden={copy === 1}
                  >
                    {visibleQuickReplies.map((reply) =>
                      renderCueChip(reply, `${copy}-${reply.facet}-${reply.value}`, copy === 1),
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              ref={quickReplyScrollRef}
              className="mt-1.5 flex flex-nowrap items-center justify-center gap-1.5 overflow-x-auto px-3 pb-1 scrollbar-hide select-none"
              style={{ touchAction: 'pan-x', overscrollBehaviorX: 'contain' }}
            >
              <AnimatePresence initial={false} mode="popLayout">
                {visibleQuickReplies.map((reply) => (
                  <m.button
                    key={`${reply.facet}-${reply.value}`}
                    type="button"
                    onClick={() => handleQuickReply(reply)}
                    disabled={busy}
                    data-facet={reply.facet}
                    initial={calmMotion ? false : { opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={calmMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                    transition={{ duration: 0.18, ease: SCENT_EASE }}
                    className={cueChipClass}
                    title={`${FACET_LABELS[reply.facet]}: ${reply.value}`}
                  >
                    {reply.label}
                  </m.button>
                ))}
              </AnimatePresence>
            </div>
          )}
          </>
        ) : null}

        {/* Staged choice: a cue is sitting in the composer waiting to be sent.
            Give it an explicit Confirm / Cancel pair instead of a blank lane. */}
        {visibleQuickReplies.length === 0 && !hasActionRow && hasStagedCue ? (
          <div className="-mt-2 flex flex-col items-center">
            <p className="scent-type-label mb-1.5 text-center text-scent-text-subtle">
              Send this, or edit it above
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => composerFormRef.current?.requestSubmit()}
                disabled={busy}
                className="scent-primary-button inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[var(--radius-scent)] px-5 py-2 text-[11px] font-bold uppercase tracking-[0.16em] disabled:opacity-55"
              >
                <Send size={12} aria-hidden />
                <span>Send</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposer('');
                  setPendingCueFacet(null);
                }}
                disabled={busy}
                className="inline-flex min-h-10 items-center justify-center rounded-full border border-white/20 px-4 py-1.5 scent-type-chip text-[11px] text-scent-text-muted transition-colors hover:border-scent-accent/42 hover:text-foreground disabled:opacity-45"
              >
                <span>Cancel</span>
              </button>
            </div>
          </div>
        ) : null}
          </>
        )}
      </m.div>
    );

  // Anchor the scroll-to-top behavior on the newest agent reply (its top is
  // aligned to the top of the box). Only the LAST message qualifies, so the
  // user's own turn still follows to the bottom.
  const lastMessage = messages[messages.length - 1];
  const latestAgentId = lastMessage && lastMessage.role === 'agent' ? lastMessage.id : null;

  return (
    <div ref={panelRef} tabIndex={-1} role="group" aria-label="Beam Agent chat" className="scent-night-panel relative flex min-h-0 w-full min-w-0 flex-col text-center outline-none" data-testid="scent-mission-panel">
      {/* The title, progress, and close control now live in a header strip above
          the card (see App.tsx) so this surface is just the conversation. */}
      <div className="relative mx-auto w-full max-w-[52rem] overflow-hidden rounded-[calc(var(--radius-scent)-14px)]">
      {/* Subtle top/bottom fade hints — shown only when the conversation actually
          overflows above/below, so a long answer reads as "more to scroll"
          rather than a hard clip. Pointer-events-none keeps them non-blocking.
          The top fade's midpoint stays LIGHT (/45): at /80 the band was still
          near-opaque halfway down its 40px, so with only pt-3 of content
          padding the first message's top lines vanished under it and read as
          clipped text rather than a scroll hint (live iPhone report). */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-10 rounded-t-[calc(var(--radius-scent)-14px)] bg-gradient-to-b from-[#050403] via-[#050403]/45 to-transparent transition-opacity duration-300 ${scrollEdges.top ? 'opacity-100' : 'opacity-0'}`}
      />
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 rounded-b-[calc(var(--radius-scent)-14px)] bg-gradient-to-t from-[#050403] via-[#050403]/82 to-transparent transition-opacity duration-300 ${scrollEdges.bottom ? 'opacity-100' : 'opacity-0'}`}
      />
      {/* Cap-and-scroll instead of a fixed height: the box fits short turns (no
          dead space above the input) and only scrolls once a long answer exceeds
          the cap (no more cramped clip into a too-short window). The cap is sized
          so the panel reads as a real chat surface rather than a mini search
          window — ~20% taller on phones, ~18% on tablet/desktop. The panel's top
          edge is pinned by the header above it, so this extra height always grows
          the box DOWNWARD; the framer `layout` on the host animates the delta
          when crossing between the search and composer states. */}
      <div
        ref={scrollRef}
        onScroll={updateScrollEdges}
        // Reserve real bottom padding so the final answer line is never swallowed
        // by the bottom fade overlay (h-8) or pinned behind the composer below it
        // — the "last line hidden behind the input" mobile clip. Honors the iOS
        // safe-area inset so it also clears the home indicator on notched phones.
        // `svh` (not `dvh`) for the cap: dvh re-resolves live while iOS Safari
        // collapses/expands its toolbar on composer focus, so the whole box
        // visibly grew/shrank under the keyboard ("the screen swims"). svh is
        // frozen at the small-viewport size, stable across focus/blur; in the
        // installed PWA the two units are identical, so nothing changes there.
        className="flex w-full min-h-[13.5rem] max-h-[min(55svh,29rem)] flex-col gap-3 overflow-y-auto px-1.5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-3 text-left scrollbar-hide sm:min-h-[15.5rem] sm:max-h-[min(57svh,33rem)] sm:px-2 sm:pb-9 sm:pt-4"
        // Contain the transcript's scroll so dragging it past its top/bottom does
        // NOT chain to the document and drag the page behind the panel. This is
        // the iOS-safe replacement for the old body scroll-lock: it keeps the
        // page from scrolling under the (inline) Beam panel without pinning
        // <body> with position:fixed, whose teardown caused the iPhone
        // "tap Close -> gray screen" freeze. Same pattern as the cue lane above.
        // `WebkitOverflowScrolling: 'touch'` restores native momentum/inertial
        // scrolling for this nested overflow container on older iOS / PWA WKWebView
        // contexts, where its omission makes the transcript feel sticky. Matches the
        // idiom already used on .scent-weather-context-row.
        style={{ overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch' }}
        role="log"
        aria-live="polite"
        aria-label="Beam Agent conversation"
      >
        {/* Intro: the greeting opens as a compact pill holding just the typing
            dots — the agent visibly "thinking" — then the pill GROWS into its
            full first line (`layout="size"`, ~0.52s) while the welcome text
            fades up inside it. The dots are popped out of flow the instant the
            line is ready, so the bubble measures straight to its final size and
            the box morph carries that growth in one smooth pass. This morph is
            the open's "appeal" beat; only the greeting runs it — every other
            turn (and the greeting itself, once introReady) renders real TEXT,
            never a permanent dots placeholder. */}
        {messages.map((message, index) => {
          // Per-row derived flags computed here (cheap scalar reads) and handed
          // to the memoized row so it never touches the whole `messages` array,
          // the live run flags, or the parent's record/Set containers directly.
          const isIntroGreeting = index === 0 && message.role === 'agent';
          // Keep the stage empty until the greeting beat — the bubble (and its
          // dots) only mount once the open transition has settled (420ms).
          if (isIntroGreeting && !greetingMounted) return null;
          // The greeting shows dots until the compose hold elapses (introReady),
          // then morphs into its line. No other message is ever in "typing".
          const typing = isIntroGreeting && !introReady;
          const isLatestAgent = message.id === latestAgentId;
          // `hasRecap` is a fixed property of the message (its frozen steps), so
          // the wrapper structure never changes across a busy→settled flip and
          // the answer bubble never remounts. `showRecap` only gates the recap's
          // visibility — held one beat on the newest turn while the live trail
          // below animates out, so the two never stack.
          const hasRecap =
            message.role === 'agent' && !!message.activity && message.activity.length > 0;
          const showRecap = hasRecap && (!busy || !isLatestAgent);
          // Feedback shows only on a delivered agent answer with a durable id,
          // never on the newest turn while it's still settling (busy), never on
          // the greeting — the verdict is about a finished answer.
          const showFeedback =
            message.role === 'agent' && !!message.answerLogId && !isIntroGreeting && !(isLatestAgent && busy);
          const kitAdded =
            message.role === 'card' &&
            message.card?.kind === 'travel_kit' &&
            !!message.card.proposalId
              ? curatedKitIds.has(message.card.proposalId)
              : false;
          return (
            <MissionMessageRow
              key={message.id}
              message={message}
              calmMotion={calmMotion}
              liveMotion={liveMotion}
              isIntroGreeting={isIntroGreeting}
              typing={typing}
              isLatestAgent={isLatestAgent}
              hasRecap={hasRecap}
              showRecap={showRecap}
              showFeedback={showFeedback}
              feedbackStatus={feedbackState[message.id] ?? 'idle'}
              recapExpanded={!!expandedRecaps[message.id]}
              kitAdded={kitAdded}
              kitAdding={curating !== null}
              onAddKitPicks={onCurateCollection ? handleAddKitPicks : undefined}
              onViewProposalItem={onViewProposalItem ? handleViewProposalItem : undefined}
              onToggleRecap={toggleRecap}
              onOpenFeedback={handleOpenFeedback}
              onDismissFeedback={handleDismissFeedback}
              onSubmitFeedback={submitAnswerFeedback}
            />
          );
        })}

        {/* Live progress WHILE the agent works the current turn. When a run
            streams real steps we show the condensed thinking trail (one summary
            line, tap to expand the tool-by-tool breakdown); before the first
            event (or on the scripted path) we fall back to the quiet typing dots.
            Once the run settles this unmounts and the steps live on as a
            collapsible "Thought for Ns" recap ABOVE the answer they produced
            (rendered per-message above). Calm motion keeps the trail but drops
            the animation. */}
        <AnimatePresence initial={false}>
          {introReady && !resolved && busy ? (
            activity.length > 0 ? (
              <BeamActivityTrail
                key="agent-activity"
                steps={activity}
                calmMotion={calmMotion}
                spin={liveMotion}
                running={busy}
                expanded={activityExpanded}
                elapsedMs={null}
                onToggleExpand={() => setActivityExpanded((v) => !v)}
              />
            ) : (
              // Always show the typing bubble while a turn runs and no trail has
              // started — including under OS reduced-motion, where the dots hold
              // still but the busy state stays visible (previously nothing at
              // all rendered in the transcript for those users).
              <m.div
                key="agent-typing"
                initial={calmMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: 0.24, ease: SCENT_EASE }}
                className={BEAM_TYPING_BUBBLE_CLASS}
                aria-label="Beam Agent is typing"
              >
                <BeamTypingDots still={!liveMotion} />
              </m.div>
            )
          ) : null}
        </AnimatePresence>

        {/* The agent's pick, rendered as the cinematic payoff — not a flat list.
            "Reveal Match" opens the SAME immersive overlay the scripted resolver
            uses, seeded client-side from this turn's hero pick. "Add to vault"
            still curates the full collection; nothing is written until tapped. */}
        <AnimatePresence initial={false}>
          {proposal && proposalReveal && !busy && !curating ? (
            <m.div
              key="beam-proposal"
              data-scroll-anchor="beam-proposal"
              variants={revealContainer}
              initial={calmMotion ? false : 'hidden'}
              animate="show"
              exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
              className="scent-match-reveal max-w-[92%] self-start rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/32 bg-[linear-gradient(180deg,rgba(212,175,55,0.07),rgba(0,0,0,0.28))] p-4 text-left"
              data-testid="beam-proposal-card"
              data-calm={calmMotion ? 'true' : undefined}
              role="group"
              aria-label={`Beam recommends ${proposalReveal.fragrance.name}`}
            >
              <m.p variants={revealItem} className="scent-type-label text-scent-accent/90">
                Your match
              </m.p>
              {/* Hero packshot: the proposal item already carries the pipeline-
                  processed image, so the match reads as a bottle — not a caption.
                  Skipped entirely when the catalog record has no artwork (no
                  dashed placeholder in the conversation). */}
              {proposalReveal.fragrance.imageUrl?.trim() ? (
                <m.div variants={revealItem} className="mx-auto mt-2 h-28 w-28">
                  <BottleImage
                    src={proposalReveal.fragrance.imageUrl}
                    alt={`${proposalReveal.fragrance.brand ?? ''} ${proposalReveal.fragrance.name}`.trim()}
                    variant="thumb"
                    className="h-full w-full"
                  />
                </m.div>
              ) : null}
              {proposalReveal.fragrance.brand ? (
                <m.p variants={revealItem} className="mt-2 font-serif text-xs uppercase tracking-[0.2em] text-scent-text-muted">
                  {proposalReveal.fragrance.brand}
                </m.p>
              ) : null}
              <m.p variants={revealItem} className="font-serif italic text-2xl leading-tight text-foreground">
                {proposalReveal.fragrance.name}
              </m.p>
              <m.p variants={revealItem} className="mt-2 text-sm italic leading-relaxed text-scent-text-muted">
                {proposalReveal.reason}
              </m.p>

              <m.div variants={revealItem} className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleRevealProposalHero}
                  aria-label={`Reveal your match: ${proposalReveal.fragrance.name}`}
                  className="scent-primary-button inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-scent)] px-5 py-2.5"
                >
                  <Sparkles size={15} aria-hidden />
                  <span className="font-serif italic text-base">Reveal Match</span>
                </button>
                {onViewProposalItem ? (
                  <button
                    type="button"
                    onClick={() => handleViewProposalItem(proposal.items[0])}
                    aria-label={`View details for ${proposalReveal.fragrance.name}`}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-scent)] border border-scent-accent/42 px-4 py-2.5 scent-type-chip text-[12px] text-foreground transition-colors hover:bg-scent-accent/12"
                  >
                    <Eye size={14} aria-hidden />
                    <span>View</span>
                  </button>
                ) : null}
              </m.div>

              {proposal.items.length > 1 ? (
                <m.div variants={revealItem} className="mt-4">
                  <div className="mb-3 h-px bg-gradient-to-r from-transparent via-scent-accent/12 to-transparent" />
                  <p className="scent-type-label text-scent-text-subtle">Also lined up</p>
                  <ul className="mt-1.5 flex flex-col gap-1.5">
                    {proposal.items.slice(1, 4).map((item, index) => (
                      <li key={`${item.brand}-${item.name}-${index}`} className="flex min-w-0 items-baseline justify-between gap-3">
                        <span className="min-w-0 flex-1 truncate font-serif italic text-[13px] text-foreground sm:text-sm">{item.name}</span>
                        <span className="scent-type-label shrink-0 text-scent-text-subtle">{item.brand}</span>
                        {onViewProposalItem ? (
                          <button
                            type="button"
                            onClick={() => handleViewProposalItem(item)}
                            aria-label={`View details for ${item.name}`}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 scent-type-label text-scent-accent transition-colors hover:text-foreground"
                          >
                            <Eye size={13} aria-hidden />
                            <span>View</span>
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {proposal.items.length > 4 ? (
                    <p className="mt-1.5 scent-type-label text-scent-text-subtle">
                      +{proposal.items.length - 4} more
                    </p>
                  ) : null}
                </m.div>
              ) : null}

              <m.div variants={revealItem} className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmProposal()}
                  disabled={!onCurateCollection}
                  className="inline-flex min-h-10 items-center justify-center rounded-full border border-scent-accent/42 px-4 py-1.5 scent-type-chip text-[11px] text-foreground transition-colors hover:bg-scent-accent/12 disabled:opacity-55"
                >
                  {proposal.items.length > 1 ? `Add ${proposal.items.length} to vault` : 'Add to vault'}
                </button>
                <button
                  type="button"
                  onClick={handleDeclineProposal}
                  className="inline-flex min-h-10 items-center justify-center px-2 py-1.5 scent-type-chip text-[11px] text-scent-text-subtle transition-colors hover:text-foreground"
                >
                  Not now
                </button>
              </m.div>
              {!onCurateCollection ? (
                <m.p variants={revealItem} className="mt-2 scent-type-label text-scent-text-subtle/70">Sign in to save to your vault.</m.p>
              ) : null}
            </m.div>
          ) : null}
        </AnimatePresence>

        {/* Curating hold: each pick is added through the normal wardrobe path and
            we wait until it's image + profile ready before reporting back. */}
        <AnimatePresence initial={false}>
          {curating ? (
            <m.div
              key="beam-curating"
              initial={calmMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.24, ease: SCENT_EASE }}
              className="max-w-[92%] self-start rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/24 bg-[linear-gradient(180deg,rgba(212,175,55,0.05),rgba(0,0,0,0.2))] px-3.5 py-3 text-left"
              role="status"
              aria-label="Curating your collection"
            >
              <div className="flex items-center gap-2">
                <Loader2 size={13} className={liveMotion ? 'animate-spin text-scent-accent' : 'text-scent-accent'} aria-hidden />
                <span className="scent-type-label text-scent-accent">Curating your collection…</span>
              </div>
              <p className="mt-1.5 text-[12.5px] text-scent-text-muted">
                {curating.progress
                  ? `${CURATE_STATUS_COPY[curating.progress.status]} ${curating.progress.name} (${Math.min(curating.progress.index + 1, curating.total)}/${curating.total})`
                  : 'Preparing your collection…'}
              </p>
            </m.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {resolved ? (
            <m.div
              key="resolved"
              // The reveal is the payoff; align its top to the box top so the
              // user reads the curated match from the brand line down.
              data-scroll-anchor="resolved"
              variants={revealContainer}
              initial={calmMotion ? false : 'hidden'}
              animate="show"
              exit={calmMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
              className="scent-match-reveal max-w-[92%] self-start rounded-[calc(var(--radius-scent)-10px)] border border-scent-accent/32 bg-[linear-gradient(180deg,rgba(212,175,55,0.07),rgba(0,0,0,0.28))] p-4 text-left"
              data-calm={calmMotion ? 'true' : undefined}
            >
              <m.p variants={revealItem} className="scent-type-label text-scent-accent/90">Curated match</m.p>
              {resolved.recommendation.brand ? (
                <m.p variants={revealItem} className="mt-2 font-serif text-xs uppercase tracking-[0.2em] text-scent-text-muted">
                  {resolved.recommendation.brand}
                </m.p>
              ) : null}
              <m.p variants={revealItem} className="font-serif italic text-2xl leading-tight text-foreground">
                {resolved.recommendation.name}
              </m.p>
              <m.p variants={revealItem} className="mt-2 text-sm italic leading-relaxed text-scent-text-muted">
                {resolved.recommendation.reason}
              </m.p>
              {resolved.item ? (
                <m.button
                  variants={revealItem}
                  type="button"
                  onClick={handleReveal}
                  className="scent-primary-button mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-scent)] px-5 py-2.5"
                >
                  <Sparkles size={15} aria-hidden />
                  <span className="font-serif italic text-base">Reveal Match</span>
                </m.button>
              ) : (
                <m.p variants={revealItem} className="mt-3 text-[12px] text-scent-text-subtle">
                  This pick is no longer in your local vault, so the full overlay is unavailable.
                </m.p>
              )}
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
      </div>

      <p className="sr-only">
        {formatFacetLine(capturedCues)}
      </p>
      {actionControls}
      {/* Impressions lane: portaled below the card into the host container. A
          host passes the prop (as `null` for one frame until its ref attaches),
          so when it's `null` we render nothing and let the host's reserved slot
          hold the space — rendering the inline fallback here first would yank the
          lane down into the portal on the next frame. Only a consumer that omits
          the prop entirely (`undefined`) gets the inline fallback. */}
      {cueBarContainer && cuePortalHost
        ? createPortal(<AnimatePresence initial={false}>{cueBar}</AnimatePresence>, cuePortalHost)
        : cueBarContainer === null
          ? null
          : cueBar
            ? <div className="mt-3"><AnimatePresence initial={false}>{cueBar}</AnimatePresence></div>
            : null}
    </div>
  );
};
