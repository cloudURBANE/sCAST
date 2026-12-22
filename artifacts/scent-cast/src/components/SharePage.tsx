import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import {
  Activity,
  CalendarDays,
  CircleDollarSign,
  Info,
  Maximize2,
  ShoppingBag,
  ThumbsUp,
  X,
} from 'lucide-react';
import { BottleImage } from '@/components/BottleImage';
import { BrandGoldLabel } from '@/components/BrandGoldLabel';
import { VaultCard } from '@/components/VaultCard';
import { VaultGridModeToggle } from '@/components/VaultGridModeToggle';
import type { BottleImageAdjustment } from '@/lib/bottleImageAdjustment';
import { apiFetch as fetch } from '@/lib/apiFetch';
import { APP_BRAND_MARK } from '@/lib/appBrand';
import { useNavigate } from 'react-router';
import { useToast } from '@/hooks/use-toast';
import { useVaultGridPreference } from '@/hooks/useVaultGridPreference';
import { publicShareBuyLinksEndpoint } from '@/lib/shareLinks';
import { ScentNotesInfographic } from '@/components/ScentNotesInfographic';
import { CyclingTilePair, type CyclingPart } from '@/components/CyclingTilePair';
import {
  collectMainAccordDisplayRows,
  extractDetailReviews,
  normalizeSourceCoverage,
  resolveSourceStatus,
  type DerivedMetrics,
  type FragranceDetail,
  type SourceCoverage,
} from '@/lib/fragranceApi';
import { ReviewsPanel } from '@/components/ReviewsPanel';
import { useModalBehavior } from '@/hooks/use-modal-behavior';
import { isTouchPerformanceMode } from '@/lib/platform';

interface ScentVector {
  freshness: number;
  sweetness: number;
  woodiness: number;
  spice: number;
  warmth: number;
  musk: number;
}

interface Fragrance {
  id: string;
  _dbId?: string;
  name: string;
  brand: string;
  product?: { name?: string; brand?: string; perfumer?: string };
  house?: string;
  year?: number | null;
  gender?: string | null;
  imageUrl: string;
  imageAdjustment?: BottleImageAdjustment | null;
  /** Orientation Engine geometry from the API; flags a normalized square so
   *  BottleImage can enable the baseline-anchored / detail-scale CSS. */
  imageProperties?: { orientationVersion?: string | null } | null;
  season?: string;
  notes?: string[];
  concentration?: string;
  scent_vector?: ScentVector;
  family?: string;
  performance?: { sillage: number; longevity: number };
  pyramid?: { top: string[]; heart: string[]; base: string[] };
  source_coverage?: SourceCoverage;
  derived_metrics?: DerivedMetrics | null;
  enrichment?: FragranceDetail["enrichment"];
  raw_engine_detail?: FragranceDetail | null;
}

interface ShareData {
  fragrances: Fragrance[];
  hideImages: boolean;
  buyLinks?: Record<string, BuyLink>;
}

interface BuyLink {
  buyUrl: string | null;
  provider: string;
  status: string;
}

function entryName(item: Fragrance): string {
  return item.name || item.product?.name || "";
}

function entryBrand(item: Fragrance): string {
  return item.brand || item.product?.brand || "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatScore100(value: unknown): string | null {
  return isFiniteNumber(value) ? `${Math.round(value)}/100` : null;
}

function formatLegacyTenPointScore(value: unknown): string | null {
  return isFiniteNumber(value) ? `${value}/10` : null;
}

function scoreNumber(value: unknown): number | null {
  return isFiniteNumber(value) ? Math.max(0, Math.min(100, Math.round(value))) : null;
}

function percentFromMetricValue(value: unknown): number | null {
  if (!isFiniteNumber(value)) return null;
  if (value >= 0 && value <= 1) return Math.max(0, Math.min(100, Math.round(value * 100)));
  if (value >= 0 && value <= 10) return Math.max(0, Math.min(100, Math.round(value * 10)));
  return Math.max(0, Math.min(100, Math.round(value)));
}

function percentFromTenPoint(value: unknown): number | null {
  return isFiniteNumber(value) ? Math.max(0, Math.min(100, Math.round(value * 10))) : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function formatYear(value: unknown): string | null {
  return isFiniteNumber(value) ? String(Math.round(value)) : null;
}

function joinDisplayParts(parts: Array<string | null | undefined>): string | null {
  const cleaned = parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return cleaned.length > 0 ? cleaned.join(" · ") : null;
}

function formatNoteList(values?: string[]): string | null {
  const cleaned = values?.map((value) => value.trim()).filter(Boolean) ?? [];
  return cleaned.length > 0 ? cleaned.join(", ") : null;
}

function formatWearProfile(wear?: DerivedMetrics["wear_profile"] | null): string | null {
  if (!wear) return null;
  const seasons = wear.primary_seasons?.filter(Boolean) ?? [];
  const seasonOrder = ["Winter", "Spring", "Summer", "Autumn", "Autumn/Fall", "Fall"];
  const rank = (season: string) => {
    const index = seasonOrder.indexOf(season);
    return index === -1 ? seasonOrder.length : index;
  };
  const seasonLabel = [...seasons].sort((a, b) => rank(a) - rank(b)).join("/");
  const time = wear.primary_time?.trim() || null;
  if (seasonLabel && time) return `${seasonLabel} · ${time}`;
  return seasonLabel || time;
}

function entryNotes(item: Fragrance): string {
  const dm = item.raw_engine_detail?.derived_metrics ?? item.derived_metrics;
  const dmNotes = dm?.notes;
  if (dmNotes) {
    const engineLine = joinDisplayParts([
      formatNoteList(dmNotes.top),
      formatNoteList(dmNotes.heart),
      formatNoteList(dmNotes.base),
      formatNoteList(dmNotes.flat),
    ]);
    if (engineLine) return engineLine;
    const summary = dm?.main_accords?.accord_summary?.trim();
    if (summary) return summary;
  }

  const notes = item.notes?.filter(Boolean);
  if (notes && notes.length > 0) return notes.join(" · ");
  const pyramidNotes = [
    ...(item.pyramid?.top ?? []),
    ...(item.pyramid?.heart ?? []),
    ...(item.pyramid?.base ?? []),
  ].filter(Boolean);
  if (pyramidNotes.length > 0) return pyramidNotes.slice(0, 8).join(" · ");

  const accordLabels = collectMainAccordDisplayRows(dm?.main_accords)
    .slice(0, 6)
    .map((row) => row.label);
  if (accordLabels.length > 0) return accordLabels.join(" · ");

  return "Notes unavailable for this fragrance.";
}

function hasDerivedMetricNotes(metrics?: DerivedMetrics | null): boolean {
  const notes = metrics?.notes;
  if (!notes) return false;
  return Boolean(
    formatNoteList(notes.top) ||
      formatNoteList(notes.heart) ||
      formatNoteList(notes.base) ||
      formatNoteList(notes.flat),
  );
}

function hasDerivedMetricsContent(metrics?: DerivedMetrics | null): boolean {
  if (!metrics) return false;
  return Boolean(
    metrics.headline?.summary?.trim() ||
      formatScore100(metrics.headline?.crowd_consensus_score) ||
      metrics.headline?.label?.trim() ||
      metrics.performance_score ||
      metrics.value_score ||
      formatWearProfile(metrics.wear_profile) ||
      formatScore100(metrics.community_interest_score?.score) ||
      metrics.main_accords?.accord_summary?.trim() ||
      collectMainAccordDisplayRows(metrics.main_accords).length > 0 ||
      hasDerivedMetricNotes(metrics),
  );
}

function FragrancePanel({
  title,
  children,
  className = "",
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`border border-white/[0.04] bg-gradient-to-b from-white/[0.018] to-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.025)] ${className}`}>
      <div className="border-b border-white/[0.05] px-4 py-3 text-center">
        <p className="text-[11px] uppercase tracking-[0.34em] text-white/70 font-bold">
          {title}
        </p>
      </div>
      {children}
    </section>
  );
}

function SourceStatusPanel({
  coverage,
  enrichment,
}: {
  coverage?: SourceCoverage;
  enrichment?: FragranceDetail["enrichment"];
}) {
  const sourceStatus = resolveSourceStatus(coverage, enrichment);

  const badges = [
    sourceStatus.sourceCountLabel,
    sourceStatus.metricsLabel,
  ].filter((badge): badge is string => Boolean(badge));

  if (!sourceStatus.hasCoverage && !sourceStatus.statusText) return null;

  return (
    <FragrancePanel title="Source Status" className="overflow-hidden">
      <div className="space-y-3 px-4 py-4">
        <div className="flex items-center justify-center gap-3">
          {sourceStatus.badgeLabel ? (
            <span className={`shrink-0 text-[8px] uppercase tracking-[0.24em] font-bold px-2.5 py-1 border ${
              sourceStatus.complete
                ? 'border-scent-accent/45 text-scent-accent bg-scent-accent/10'
                : 'border-white/12 text-white/50 bg-white/[0.04]'
            }`}>
              {sourceStatus.badgeLabel}
            </span>
          ) : null}
          <p className="text-center text-sm italic text-white/62 font-serif leading-relaxed">
            {sourceStatus.statusText}
          </p>
        </div>
        {sourceStatus.shouldShowEnrichmentMessage ? (
          <p className="text-center text-[10px] uppercase tracking-[0.18em] text-white/38 font-bold leading-relaxed">
            {sourceStatus.enrichmentMessage}
          </p>
        ) : null}
        {badges.length > 0 ? (
          <div className="flex flex-wrap justify-center gap-2">
            {badges.map((badge) => (
              <span
                key={badge}
                className="border border-white/10 bg-black/22 px-2.5 py-1 text-[8px] uppercase tracking-[0.16em] text-white/45 font-bold"
              >
                {badge}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </FragrancePanel>
  );
}

function DetailMetaStrip({ rows }: { rows: Array<{ label: string; value: string }> }) {
  if (rows.length === 0) return null;

  return (
    <div className="w-full max-w-4xl border border-white/[0.08] bg-black/22 px-3 py-2 sm:px-4 sm:py-2.5">
      <div className="flex min-w-0 flex-col divide-y divide-white/[0.08] sm:flex-row sm:divide-x sm:divide-y-0">
        {rows.map(({ label, value }) => (
          <div
            key={label}
            className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-2 py-3 text-center sm:min-h-[3.125rem] sm:px-2.5"
          >
            <p className="text-[8px] font-semibold uppercase tracking-[0.2em] text-white/50">{label}</p>
            <p
              className="max-w-full text-balance break-words text-[11px] font-medium leading-snug text-white/[0.82] sm:text-[12px]"
              title={value}
            >
              {value}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function toTitleCase(value: string): string {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildWearProfileParts(
  wear: DerivedMetrics["wear_profile"] | null | undefined,
): CyclingPart[] {
  if (!wear) return [];
  const seasonOrder = ["Winter", "Spring", "Summer", "Autumn", "Autumn/Fall", "Fall"];
  const rank = (season: string) => {
    const index = seasonOrder.indexOf(season);
    return index === -1 ? seasonOrder.length : index;
  };
  const seasons = (wear.primary_seasons?.filter(Boolean) ?? [])
    .slice()
    .sort((a, b) => rank(a) - rank(b));
  const time = wear.primary_time?.trim() || null;
  const parts: CyclingPart[] = [];
  for (const season of seasons) parts.push({ primary: season, secondary: "Season" });
  if (time) parts.push({ primary: time, secondary: "Time" });
  return parts;
}

function buildPerformanceParts(
  performance: DerivedMetrics["performance_score"] | null | undefined,
): CyclingPart[] {
  const parts: CyclingPart[] = [];
  const sillage = performance?.sillage_label?.trim();
  const longevity = performance?.longevity_label?.trim();
  if (sillage) parts.push({ primary: toTitleCase(sillage), secondary: "Sillage" });
  if (longevity) parts.push({ primary: toTitleCase(longevity), secondary: "Longevity" });
  return parts;
}

function buildLegacyPerformanceParts(
  performance: Fragrance["performance"] | null | undefined,
): CyclingPart[] {
  const parts: CyclingPart[] = [];
  const sillage = formatLegacyTenPointScore(performance?.sillage);
  const longevity = formatLegacyTenPointScore(performance?.longevity);
  if (sillage) parts.push({ primary: sillage, secondary: "Sillage" });
  if (longevity) parts.push({ primary: longevity, secondary: "Longevity" });
  return parts;
}

type PriceSignalTone = "standard" | "accent";
const PRICE_SIGNAL_REPEAT_COUNT = 2;

function PriceValueSignal({
  symbols,
  label,
  tone = "standard",
}: {
  symbols: string;
  label: string;
  tone?: PriceSignalTone;
}) {
  const reduceMotion = useReducedMotion();
  const touchPerformanceMode = React.useRef(isTouchPerformanceMode()).current;
  const intensity = symbols.length;
  const baseClass =
    tone === "accent"
      ? "inline-flex font-serif italic text-scent-accent font-bold drop-shadow-[0_0_10px_rgba(212,175,55,0.7)] whitespace-nowrap"
      : "inline-flex font-serif italic text-white/90 whitespace-nowrap";
  const animate = reduceMotion || touchPerformanceMode
    ? undefined
    : intensity >= 4
      ? { y: [0, -2, 1, 0], opacity: [0.82, 1, 0.9, 0.82] }
      : intensity === 3
        ? { y: [0, -2, 0], rotate: [0, -4, 0], opacity: [0.88, 1, 0.88] }
        : intensity === 2
          ? { y: [0, -1.5, 0], scale: [1, 1.05, 1] }
          : { y: [0, -2, 0], opacity: [0.9, 1, 0.9] };
  const duration = intensity >= 4 ? 1.35 : intensity === 3 ? 1.55 : 1.8;

  return (
    <span className={`${baseClass} flex-col items-center gap-0.5`} aria-label={label}>
      <span className="inline-flex items-center">
        {symbols.split("").map((symbol, index) => (
          <m.span
            key={`${symbol}-${index}`}
            aria-hidden="true"
            className="inline-block"
            animate={animate}
            transition={
              reduceMotion || touchPerformanceMode
                ? undefined
                : {
                  duration,
                  delay: index * 0.11,
                  repeat: PRICE_SIGNAL_REPEAT_COUNT,
                  repeatType: "mirror",
                  ease: "easeInOut",
                }
            }
          >
            {symbol}
          </m.span>
        ))}
      </span>
      {/* Make the verdict legible — the dollar glyphs alone are ambiguous. */}
      <span aria-hidden="true" className="font-sans not-italic font-normal text-[10px] uppercase tracking-[0.14em] opacity-70 whitespace-nowrap">
        {label}
      </span>
    </span>
  );
}

function renderValueSignal(label: string | null | undefined): React.ReactNode {
  if (!label) return null;
  const normalized = label.trim().toLowerCase();
  if (normalized === "way overpriced") {
    return <PriceValueSignal symbols="$$$$" label={label} />;
  }
  if (normalized === "overpriced") {
    return <PriceValueSignal symbols="$$$" label={label} />;
  }
  if (normalized === "okay" || normalized === "ok") {
    return <PriceValueSignal symbols="$$" label={label} />;
  }
  if (normalized === "good value") {
    return <PriceValueSignal symbols="$" label={label} />;
  }
  if (normalized === "great value") {
    return <PriceValueSignal symbols="$" label={label} tone="accent" />;
  }
  if (normalized.includes("way overpriced")) return <PriceValueSignal symbols="$$$$" label={label} />;
  if (normalized.includes("overpriced")) return <PriceValueSignal symbols="$$$" label={label} />;
  if (normalized.includes("ok")) return <PriceValueSignal symbols="$$" label={label} />;
  if (normalized.includes("great")) {
    return <PriceValueSignal symbols="$" label={label} tone="accent" />;
  }
  if (normalized.includes("value") || normalized.includes("good")) return <PriceValueSignal symbols="$" label={label} />;

  return <span className="font-serif italic text-white/90">{label}</span>;
}

function ProfileScorePanel({
  metrics,
  coverage,
  legacyPerformance,
}: {
  metrics?: DerivedMetrics | null;
  coverage?: SourceCoverage;
  legacyPerformance?: Fragrance["performance"];
}) {
  const headline = metrics?.headline ?? null;
  const performance = metrics?.performance_score ?? null;
  const value = metrics?.value_score ?? null;
  const consensusScore = scoreNumber(headline?.crowd_consensus_score);
  const communityScore = scoreNumber(metrics?.community_interest_score?.score);
  const wearProfile = formatWearProfile(metrics?.wear_profile);

  if (!metrics || !hasDerivedMetricsContent(metrics)) {
    if (!coverage) return null;
    return (
      <FragrancePanel title="Derived Intelligence">
        <div className="px-4 py-5 text-center">
          <p className="text-sm italic text-white/45 font-serif">
            {coverage.complete === false
              ? "Enhanced metrics pending."
              : "Derived fragrance intelligence unavailable."}
          </p>
        </div>
      </FragrancePanel>
    );
  }

  const wearParts = buildWearProfileParts(metrics?.wear_profile);
  const derivedPerfParts = buildPerformanceParts(performance);
  const perfParts =
    derivedPerfParts.length > 0 ? derivedPerfParts : buildLegacyPerformanceParts(legacyPerformance);
  const valueLabel = value?.dominant_label?.trim() || null;

  type StatCard = {
    icon: typeof CalendarDays;
    label: string;
    cycle: CyclingPart[];
    value: React.ReactNode;
    sub: string | null;
  };
  const statCards: StatCard[] = [
    {
      icon: CalendarDays,
      label: "Wear Profile",
      cycle: wearParts,
      value: wearProfile ?? "Universal",
      sub: "Season / Time",
    },
    {
      icon: Activity,
      label: "Performance",
      cycle: perfParts,
      value: null,
      sub: perfParts.length > 0 ? "Longevity / Sillage" : null,
    },
    {
      icon: ThumbsUp,
      label: "Community",
      cycle: [],
      value: communityScore !== null ? `${communityScore}/100` : null,
      sub: communityScore !== null ? "Interest" : null,
    },
    {
      icon: CircleDollarSign,
      label: "PRICE VALUE",
      cycle: [],
      value: renderValueSignal(valueLabel),
      sub: null,
    },
  ];

  return (
    <div className="space-y-3 sm:space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-[1.15fr_1.3fr_0.9fr_0.9fr_0.9fr] border-y border-white/[0.04]">
        <div className="col-span-2 sm:col-span-4 lg:col-span-1 flex flex-col items-center justify-center px-4 py-5 border-b lg:border-b-0 lg:border-r border-white/[0.04] text-center">
          <p className="text-[10px] uppercase tracking-[0.28em] text-white/64 font-bold">Profile Score</p>
          <div className="mt-1 flex items-end justify-center gap-2 whitespace-nowrap">
            <span className="font-serif italic text-6xl leading-none text-scent-accent">
              {consensusScore ?? "--"}
            </span>
            <span className="pb-2 text-xl text-white/76">/100</span>
          </div>
          <p className="mt-1 text-sm text-scent-accent/90">{headline?.label ?? "Intelligence profile"}</p>
        </div>
        {statCards.map((stat, idx) => {
          const Icon = stat.icon;
          const borderClass =
            idx === 0 ? "border-r border-b sm:border-b-0 sm:border-r" :
            idx === 1 ? "border-b sm:border-b-0 sm:border-r" :
            idx === 2 ? "border-r sm:border-r" :
            "last:border-r-0";
          return (
            <div
              key={stat.label}
              className={`min-w-0 h-full min-h-[6.15rem] sm:min-h-0 flex flex-col items-center justify-center gap-1 border-white/[0.04] px-1 py-2.5 sm:px-4 sm:py-5 text-center ${borderClass}`}
            >
              <Icon size={18} strokeWidth={1.75} className="text-scent-accent" />
              {stat.cycle.length > 0 ? (
                <CyclingTilePair
                  parts={stat.cycle}
                  primaryClass="font-serif italic text-[11px] sm:text-2xl text-white leading-tight truncate max-w-full"
                  secondaryClass="min-h-[2.35em] sm:min-h-[2.5em] flex items-center justify-center px-0 sm:px-1 text-[9px] sm:text-[10px] leading-tight sm:leading-snug text-white/42"
                />
              ) : (
                <>
                  {stat.value !== null ? (
                    <p className="font-serif italic text-[11px] sm:text-2xl text-white leading-tight truncate max-w-full">{stat.value}</p>
                  ) : (
                    <p className="font-serif italic text-[11px] sm:text-2xl text-white/55 leading-tight" aria-hidden>—</p>
                  )}
                  <p className="min-h-[2.35em] sm:min-h-[2.5em] flex items-center justify-center px-0 sm:px-1 text-[9px] sm:text-[10px] leading-tight sm:leading-snug text-white/42">
                    {stat.sub ?? ""}
                  </p>
                </>
              )}
              <p className="mt-auto max-w-full text-[7px] sm:text-[9px] leading-tight uppercase tracking-[0.04em] sm:tracking-[0.2em] text-white/50 font-bold [overflow-wrap:anywhere]">{stat.label}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const SharePage: React.FC<{ userId: string }> = ({ userId }) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { gridMode, setGridMode, isCompactGrid } = useVaultGridPreference();
  const [data, setData] = useState<ShareData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [enlargeOpen, setEnlargeOpen] = useState(false);
  const [buyLinks, setBuyLinks] = useState<Record<string, BuyLink>>({});
  const [retryTrigger, setRetryTrigger] = useState(0);
  const detailModalRef = React.useRef<HTMLDivElement | null>(null);
  const detailCloseButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const enlargeModalRef = React.useRef<HTMLDivElement | null>(null);
  const enlargeCloseButtonRef = React.useRef<HTMLButtonElement | null>(null);

  const selectedItem = useMemo(() => {
    if (!data || !selectedItemId) return null;
    return data.fragrances.find((item) => (item._dbId ?? item.id) === selectedItemId) ?? null;
  }, [data, selectedItemId]);

  const selectedMetrics = selectedItem?.derived_metrics ?? selectedItem?.raw_engine_detail?.derived_metrics ?? null;
  const selectedCoverage = normalizeSourceCoverage(
    selectedItem?.source_coverage ?? selectedItem?.raw_engine_detail?.source_coverage,
    selectedMetrics,
    selectedItem?.enrichment ?? selectedItem?.raw_engine_detail?.enrichment ?? undefined,
  );
  const selectedEnrichment =
    selectedItem?.enrichment ?? selectedItem?.raw_engine_detail?.enrichment ?? undefined;
  const selectedBuyLink = selectedItem ? buyLinks[selectedItem._dbId ?? selectedItem.id] : undefined;
  const selectedBuyUrl = selectedBuyLink?.status === 'active' ? selectedBuyLink.buyUrl : null;
  const selectedDetailMetaRows = selectedItem
    ? [
        { label: 'Year', value: formatYear(selectedItem.year) },
        { label: 'Gender', value: stringValue(selectedItem.gender) },
        { label: 'Concentration', value: stringValue(selectedItem.concentration) },
        { label: 'Environment', value: stringValue(selectedItem.season) },
      ].filter((row): row is { label: string; value: string } => Boolean(row.value))
    : [];

  const closeSelectedDetail = useCallback(() => {
    setSelectedItemId(null);
    setEnlargeOpen(false);
  }, []);

  const closeEnlargedBottle = useCallback(() => {
    setEnlargeOpen(false);
  }, []);

  useModalBehavior({
    isOpen: Boolean(selectedItem),
    containerRef: detailModalRef,
    initialFocusRef: detailCloseButtonRef,
    onDismiss: closeSelectedDetail,
  });

  useModalBehavior({
    isOpen: Boolean(selectedItem && enlargeOpen),
    containerRef: enlargeModalRef,
    initialFocusRef: enlargeCloseButtonRef,
    onDismiss: closeEnlargedBottle,
    lockScroll: false,
  });

  useEffect(() => {
    setLoading(true);
    setError(null);
    setData(null);
    setSelectedItemId(null);
    setEnlargeOpen(false);
    setBuyLinks({});
    fetch(`/api/share/${userId}`)
      .then(async (r) => {
        // Infrastructure failures (edge proxy 502/503, backend down) return HTML,
        // not JSON — surface a human message instead of the raw parse error.
        if (!r.ok) throw new Error('This shared vault could not be loaded right now. Please try again.');
        return r.json().catch(() => {
          throw new Error('This shared vault could not be loaded right now. Please try again.');
        });
      })
      .then(d => {
        if (d.error) throw new Error(d.error);
        setData(d);

        const fragranceIds = Array.isArray(d.fragrances)
          ? d.fragrances.map((item: Fragrance) => item._dbId ?? item.id).filter(Boolean)
          : [];

        if (fragranceIds.length) {
          const embeddedBuyLinks = d?.buyLinks && typeof d.buyLinks === 'object' && !Array.isArray(d.buyLinks)
            ? d.buyLinks as Record<string, BuyLink>
            : {};
          const unavailable = Object.fromEntries(
            fragranceIds.map((fragranceId: string) => [
              fragranceId,
              { provider: 'rakuten', buyUrl: null, status: 'unavailable' },
            ]),
          );
          const missingBuyLinkIds = fragranceIds.filter(
            (fragranceId: string) => !Object.prototype.hasOwnProperty.call(embeddedBuyLinks, fragranceId),
          );

          setBuyLinks({ ...unavailable, ...embeddedBuyLinks });

          if (missingBuyLinkIds.length === 0) return;

          fetch(publicShareBuyLinksEndpoint(userId, missingBuyLinkIds))
            .then(async (response) => {
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              return response.json();
            })
            .then((payload) => {
              const links = payload?.buyLinks && typeof payload.buyLinks === 'object'
                ? payload.buyLinks
                : {};
              setBuyLinks((current) => ({ ...current, ...links }));
            }).catch((e) => {
              console.error('Failed to load public share buy links', e);
              toast({
                title: "Buying options unavailable",
                description: "We could not load current purchase links for this shared vault.",
                variant: "destructive"
              });
            });
        } else {
          setBuyLinks({});
        }
      })
      .catch(e => {
        setError(e.message || 'Failed to load vault');
        toast({
          title: "Failed to load share vault",
          description: e.message || "We encountered an issue downloading this collection.",
          variant: "destructive"
        });
      })
      .finally(() => setLoading(false));
  }, [userId, toast, retryTrigger]);

  return (
    // The public share page is an intentionally all-dark, cinematic showcase:
    // every surface and modal here is hardcoded dark with `text-white/*` copy.
    // It renders inside the themed app shell, whose canvas (`bg-scent-bg`) goes
    // light under `[data-theme="light"]` — and the ambient thread backdrop is
    // `background: transparent` in light theme (ThreadBackground.css) — so
    // without our own opaque floor the white copy would sit on the light shell
    // and be illegible for light-theme visitors. Painting an opaque `#030201`
    // floor (identical to the dark thread-field base) keeps dark theme
    // pixel-identical while giving light theme a legible dark base.
    <div className="scent-night-panel min-h-[100svh] relative overflow-x-hidden bg-[#030201]">
      <nav aria-label="Primary" className="fixed top-0 left-0 right-0 h-[calc(4rem+env(safe-area-inset-top))] sm:h-[calc(72px+env(safe-area-inset-top))] border-b border-white/5 bg-black/78 backdrop-blur-sm z-50 px-4 sm:px-8 pt-[env(safe-area-inset-top)]">
        <div className="max-w-[1400px] mx-auto h-16 sm:h-[72px] flex items-center justify-center">
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-label="Back to dashboard"
            className="flex items-center gap-2 text-white hover:opacity-85 transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-white/30 rounded-sm"
          >
            <img
              src="/nav/scentbeam-nav-logo.png"
              srcSet="/nav/scentbeam-nav-logo.png 1x, /nav/scentbeam-nav-logo@2x.png 2x"
              alt="ScentBeam"
              className="h-8 w-auto min-[390px]:h-9 sm:h-12"
              draggable={false}
            />
          </button>
        </div>
      </nav>

      <div className="h-[calc(4rem+env(safe-area-inset-top))] sm:h-[calc(72px+env(safe-area-inset-top))]" />

      <main className="relative z-10 px-4 sm:px-8 max-w-[1760px] mx-auto py-16 sm:py-20">
        {loading && (
          <div className="flex items-center justify-center py-40">
            <p className="font-serif italic text-white/40 text-3xl animate-pulse">Loading vault...</p>
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center justify-center py-40 gap-6">
            <p className="font-serif italic text-red-400/60 text-2xl">{error}</p>
            <button
              type="button"
              onClick={() => setRetryTrigger(t => t + 1)}
              className="scent-primary-button px-8 py-3 rounded-scent font-serif italic text-lg"
            >
              <span>Retry</span>
            </button>
          </div>
        )}

        {data && (
          <div className="space-y-14 sm:space-y-16">
            <div className="text-center space-y-7 sm:space-y-8">
              <div className="space-y-3">
                <p className="text-[10px] uppercase tracking-[0.6em] text-white/50 font-bold">Shared Vault</p>
                {/* Fixed warm-white (== dark-theme --color-foreground) so the
                    hero stays legible now that the page floor is always dark;
                    `text-foreground` would flip to dark ink under light theme
                    and vanish against the dark base. */}
                <h2 className="font-serif italic text-[clamp(2.65rem,8vw,5.35rem)] text-foreground tracking-normal leading-none">Vault of Aromas</h2>
              </div>
              <VaultGridModeToggle
                mode={gridMode}
                onChange={setGridMode}
                className="sm:hidden"
              />
              <div className="scent-full-bleed w-full">
                <div className="scent-entry-count w-full font-serif italic text-xl sm:text-2xl whitespace-nowrap">
                  <span>{data.fragrances.length} {data.fragrances.length === 1 ? 'Entry' : 'Entries'}</span>
                </div>
              </div>
              {data.hideImages ? (
                <p className="text-[10px] uppercase tracking-[0.3em] text-scent-gold-200/65 font-bold">
                  Owner currently hides bottle images on public view
                </p>
              ) : null}
            </div>

            {data.fragrances.length > 0 ? (
            <div
              className={`scent-vault-grid grid ${
                isCompactGrid ? 'grid-cols-2 gap-2' : 'grid-cols-1 gap-3'
              } sm:grid-cols-2 sm:gap-4 lg:gap-5 xl:grid-cols-4 pb-24`}
              data-compact={isCompactGrid ? 'true' : 'false'}
            >
              {data.fragrances.map((item, i) => {
                const fragranceId = item._dbId ?? item.id;
                const name = entryName(item);
                const brand = entryBrand(item);

                return (
                  <m.div
                    key={fragranceId}
                    initial={{ opacity: 0, y: 24 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.05 }}
                    className="group cursor-pointer relative h-full min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-scent-accent/45"
                    role="button"
                    tabIndex={0}
                    aria-label={`${name} by ${brand}`}
                    onClick={() => setSelectedItemId(fragranceId)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedItemId(fragranceId);
                      }
                    }}
                  >
                    <VaultCard tone="share" compact={isCompactGrid} brand={brand} name={name}>
                      {!data.hideImages ? (
                        <BottleImage
                          variant="grid"
                          src={item.imageUrl}
                          alt={name}
                          adjustment={item.imageAdjustment}
                          imageProperties={item.imageProperties}
                          className="absolute inset-0 z-10"
                          imgClassName="scent-hover-scale brightness-[1.1] transition-transform duration-500 motion-reduce:transition-none"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
                          <div>
                            <p className="text-[9px] uppercase tracking-[0.5em] text-white/50 font-bold">{brand}</p>
                            <p className="font-serif italic text-2xl text-white leading-tight">{name}</p>
                          </div>
                        </div>
                      )}
                    </VaultCard>
                  </m.div>
                );
              })}
            </div>
            ) : (
              <div className="py-40 text-center border border-dashed border-white/10 rounded-scent">
                <p className="font-serif italic text-4xl text-white/45">This vault is empty</p>
                <p className="mt-3 text-sm text-white/50 font-sans">No fragrances have been shared yet.</p>
              </div>
            )}

            <div className="text-center pt-16 border-t border-white/5">
              <p className="text-[9px] uppercase tracking-[0.4em] text-white/50 font-bold mb-3">Powered by</p>
              <div className="flex items-center justify-center opacity-30">
                <img
                  src="/nav/scentbeam-nav-logo.png"
                  srcSet="/nav/scentbeam-nav-logo.png 1x, /nav/scentbeam-nav-logo@2x.png 2x"
                  alt="ScentBeam"
                  className="h-5 w-auto"
                  draggable={false}
                />
              </div>
            </div>
          </div>
        )}
      </main>

      {typeof document !== 'undefined' ? createPortal(
      <AnimatePresence>
        {selectedItem ? (
          <div
            ref={detailModalRef}
            className="scent-night-panel fixed inset-0 z-[100] flex items-center justify-center overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-fragrance-detail-title"
          >
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeSelectedDetail}
              className="absolute inset-0 bg-black/95"
            />
            <m.div
              initial={{ opacity: 0, y: 18, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.99 }}
              transition={{ duration: 0.24 }}
              className="relative w-full h-full sm:h-[94dvh] sm:max-w-[100rem] sm:mx-4 bg-[#030303] shadow-2xl overflow-hidden flex flex-col border-0 sm:border border-white/8"
            >
              <div
                className="flex items-center justify-between px-5 sm:px-8 pb-3 shrink-0 border-b border-white/[0.06] bg-black/35"
                style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
              >
                <button
                  ref={detailCloseButtonRef}
                  type="button"
                  onClick={closeSelectedDetail}
                  className="-ml-2 min-h-11 min-w-11 px-2 text-[10px] uppercase tracking-[0.22em] text-white/58 hover:text-white transition-colors"
                >
                  Close
                </button>
                <div className="flex items-center gap-3 text-white/92">
                  <img
                    src="/nav/scentbeam-nav-logo.png"
                    srcSet="/nav/scentbeam-nav-logo.png 1x, /nav/scentbeam-nav-logo@2x.png 2x"
                    alt="ScentBeam"
                    className="h-5 sm:h-6 w-auto opacity-90"
                    draggable={false}
                  />
                </div>
                <button
                  type="button"
                  onClick={closeSelectedDetail}
                  aria-label="Close profile"
                  className="shrink-0 inline-flex min-h-11 min-w-11 items-center justify-center bg-white/5 hover:bg-white/10 transition-colors rounded-full border border-white/10 text-white group"
                >
                  <X size={18} strokeWidth={1.75} className="group-hover:rotate-90 transition-transform duration-300" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto scrollbar-hide px-4 sm:px-7 lg:px-10 pb-4">
                <div className="mx-auto max-w-[92rem] space-y-6 sm:space-y-8 py-5 sm:py-7">
                  <header className="mx-auto max-w-3xl grid text-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-10">
                    <p className="text-[10px] uppercase tracking-[0.36em] text-scent-accent font-bold order-1 sm:order-2 sm:col-start-2 sm:row-start-1 sm:self-center sm:text-right sm:max-w-[14rem] sm:pl-2">
                      Intelligence Profile
                    </p>
                    <div className="order-2 sm:order-1 sm:col-start-1 sm:row-start-1 space-y-2">
                      <h2
                        id="share-fragrance-detail-title"
                        className="font-serif italic text-5xl sm:text-7xl lg:text-8xl leading-[0.92] text-foreground tracking-normal uppercase"
                      >
                        {entryName(selectedItem)}
                      </h2>
                      <BrandGoldLabel
                        brand={entryBrand(selectedItem)}
                        className="font-serif text-lg sm:text-2xl uppercase tracking-[0.28em] text-white/84"
                      />
                    </div>
                  </header>

                  <ProfileScorePanel
                    metrics={selectedMetrics}
                    coverage={selectedCoverage}
                    legacyPerformance={selectedItem.performance}
                  />

                  <div className="grid grid-cols-1 lg:grid-cols-[1.12fr_1.95fr_1fr] gap-3 sm:gap-4">
                    <div className="space-y-3 sm:space-y-4">
                      <ScentNotesInfographic
                        derivedMetrics={selectedMetrics}
                        legacyPyramid={selectedItem.pyramid}
                        scentAxesFallback={selectedItem.scent_vector ?? null}
                        variant="accords"
                      />
                    </div>

                    <div className="space-y-3 sm:space-y-4">
                      <ScentNotesInfographic
                        derivedMetrics={selectedMetrics}
                        legacyPyramid={selectedItem.pyramid}
                        variant="notes"
                      />
                    </div>

                    <div className="space-y-3 sm:space-y-4">
                      <FragrancePanel title="Bottle Visual">
                        <div className="flex flex-col p-4">
                          <div className="relative h-56 sm:h-72 lg:h-64 min-h-0 w-full shrink-0 overflow-hidden">
                            {!data?.hideImages ? (
                              <BottleImage
                                key={selectedItem.imageUrl || 'missing-image'}
                                variant="detail"
                                src={selectedItem.imageUrl}
                                alt={entryName(selectedItem)}
                                adjustment={selectedItem.imageAdjustment}
                                imageProperties={selectedItem.imageProperties}
                                className="absolute inset-0"
                                imgClassName="transition-[opacity,filter] duration-300"
                                loading="eager"
                              />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center border border-dashed border-white/10 bg-white/[0.025] px-5 text-center">
                                <p className="font-serif italic text-2xl leading-tight text-white/72">
                                  Bottle image hidden by owner.
                                </p>
                              </div>
                            )}
                          </div>
                          {!data?.hideImages && selectedItem.imageUrl ? (
                            <div className="mt-3 flex w-full shrink-0 justify-center">
                              <button
                                type="button"
                                onClick={() => setEnlargeOpen(true)}
                                className="relative inline-flex items-center gap-1.5 rounded-sm border border-white/12 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] bg-white/[0.05] px-3 py-1.5 text-[9px] uppercase tracking-[0.18em] font-bold text-white/62 hover:bg-white/[0.1] hover:text-white transition-colors"
                                aria-label="Enlarge bottle image"
                              >
                                <Maximize2 size={13} strokeWidth={1.75} />
                                Enlarge
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </FragrancePanel>
                    </div>
                  </div>

                  <FragrancePanel title="About This Fragrance">
                    <div className="flex flex-col items-center justify-center gap-3 px-4 py-4 text-center">
                      <Info size={18} strokeWidth={1.75} className="shrink-0 text-white/55" />
                      <p className="mx-auto max-w-3xl text-sm leading-relaxed text-white/56">
                        {selectedMetrics?.main_accords?.accord_summary?.trim() ??
                          entryNotes(selectedItem)}
                      </p>
                      <DetailMetaStrip rows={selectedDetailMetaRows} />
                    </div>
                  </FragrancePanel>

                  <ReviewsPanel
                    name={entryName(selectedItem)}
                    brand={entryBrand(selectedItem)}
                    reviews={extractDetailReviews(selectedItem.raw_engine_detail)}
                  />

                </div>
              </div>

              <div
                className="px-5 pt-3 shrink-0 border-t border-white/5"
                style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
              >
                {selectedBuyUrl ? (
                  <a
                    href={selectedBuyUrl}
                    target="_blank"
                    rel="nofollow sponsored noopener"
                    className="flex items-center justify-center gap-2 w-full py-3.5 bg-scent-accent text-black uppercase tracking-[0.28em] text-[10px] font-bold hover:opacity-90 transition-opacity active:scale-[0.98]"
                  >
                    <ShoppingBag size={13} strokeWidth={1.75} />
                    Buy Now
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="flex items-center justify-center gap-2 w-full py-3.5 bg-white/[0.02] border border-white/8 text-[10px] uppercase tracking-[0.22em] text-white/28 font-bold cursor-not-allowed"
                  >
                    <ShoppingBag size={13} strokeWidth={1.75} />
                    Buying options unavailable
                  </button>
                )}
                <p className="mt-2 text-center text-[9px] leading-relaxed text-white/50 font-sans">
                  {APP_BRAND_MARK} may earn a commission from purchases made through this link.
                </p>
              </div>
            </m.div>

            <AnimatePresence>
              {enlargeOpen && selectedItem.imageUrl && !data?.hideImages ? (
                <m.div
                  ref={enlargeModalRef}
                  key="share-bottle-enlarge"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Enlarged bottle image"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="scent-night-panel fixed inset-0 z-[130] flex flex-col items-center justify-center bg-black/93 px-4 py-12"
                  onClick={() => setEnlargeOpen(false)}
                >
                  <button
                    ref={enlargeCloseButtonRef}
                    type="button"
                    onClick={() => setEnlargeOpen(false)}
                    className="absolute top-4 right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 transition-colors"
                    aria-label="Close enlarged view"
                  >
                    <X size={22} strokeWidth={1.75} />
                  </button>
                  <div
                    className="relative w-full max-w-[min(100%,28rem)] aspect-[3/4] max-h-[78dvh] min-h-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <BottleImage
                      variant="grid"
                      src={selectedItem.imageUrl}
                      alt={entryName(selectedItem)}
                      adjustment={selectedItem.imageAdjustment}
                      imageProperties={selectedItem.imageProperties}
                      className="absolute inset-0"
                      imgClassName="brightness-[1.08] scale-[1.02]"
                      loading="eager"
                    />
                  </div>
                  <p className="mt-5 text-[10px] uppercase tracking-[0.35em] text-white/50 font-bold font-sans">
                    Tap outside<span className="hidden [@media(hover:hover)]:inline"> or press Esc</span> to close
                  </p>
                </m.div>
              ) : null}
            </AnimatePresence>
          </div>
        ) : null}
      </AnimatePresence>,
      document.body,
      ) : null}
    </div>
  );
};
