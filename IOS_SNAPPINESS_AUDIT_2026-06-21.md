# iOS / iPad Snappiness & Animation-Polish Audit — 2026-06-21

**Scope:** `huge_monorepo/artifacts/scent-cast/` (React 19 + Vite SPA). Research only — **no code was changed.** All paths below are repo-relative to that SPA root.

**Method:** 6 parallel read-only agents, each through a different lens (WebKit render budget · animation smoothness · iOS memory pressure · touch/gesture · iPad device-class gating · image rendering). Findings that appeared in **more than one** lens are treated as high-confidence.

---

## TL;DR

The app is **already exceptionally well-hardened**. There's a mature render-budget system (`platform.ts` → `useRenderBudget` → `.scent-ipad-safari-perf` / `.scent-touch-perf` / `.scent-low-render-perf` shell classes), and the overwhelming majority of heavy effects, timers, listeners, and gestures are correctly gated and cleaned up. There are **no classic leaks** and **no broken gestures**.

The wins are a small set of **gaps where a heavy effect escapes the budget system** — almost all instances of the *same root pattern*. They are surgical, additive, and reuse levers that already exist in the codebase, so they're genuinely low-regression.

---

## The one overlapping root cause (3 lenses converged here)

> **Heavy compositor effects gated on framer-motion's OS-only `useReducedMotion()` instead of the project's device budget (`isLowRenderBudget()` / `isIpadSafariPerformanceMode()`).**

`useReducedMotion()` only returns true if the user has flipped the OS "Reduce Motion" toggle. **Almost nobody does.** So on a normal iPhone/iPad, these components run the full desktop path — blur filters, gold glow box-shadows, per-frame `drop-shadow`/`brightness` filter interpolation, layout-animating `height`/`margin` tweens — exactly the IOSurface-thrashing constructs the budget system was built to suppress.

The fix in every case is the same: **swap the gate to include the device-budget signals**, falling back to the opacity-only path that *already exists* in each component. This is the established pattern (`NotePyramid`, `PageTransitionOverlay`, `ScentMissionPanel` already do it correctly).

| Instance | Location | What runs heavy on iPhone/iPad today |
|---|---|---|
| **ScentIntelligenceLoader** (fires on *every* search / add-to-vault) | `components/ScentIntelligenceLoader.tsx:80-81` (gate), heavy bits at `:96` `blur(6px)`, `:63` boxShadow, `:69-73`/`:162-178` animated `drop-shadow`+`brightness`, 4 infinite anims | Full blur halo + animated emblem filter interpolated every frame |
| Beam mission-header close | `App.tsx:1073` (gate at `App.tsx:749`) | framer animates `height`/`marginTop`/`marginBottom` → 0 (per-frame reflow) |
| ReviewsPanel controls reveal | `components/ReviewsPanel.tsx:310-312` (gate `:123-124`) | `height: 0 → auto` numeric tween (per-frame reflow) |

**Why it's the top pick:** ScentIntelligenceLoader is on the hottest path in the app (every search) and is the single most expensive un-gated construct found anywhere — it's a prime suspect for both jank *and* the documented "A problem repeatedly occurred" iPhone OOM. The parent (`FragranceCapture.tsx:358`) **already computes** `ipadSafariPerformanceMode` — the flag just needs threading in.

---

## Ranked: high-value, easily-winnable, non-regressive

Confidence "★ multi-lens" = independently surfaced by 2+ agents.

### Tier 1 — do these first

1. **Thread the device budget into ScentIntelligenceLoader.** ★ multi-lens (animation + iPad)
   `components/ScentIntelligenceLoader.tsx:80-81`. Add a `lightweightEffects` path (drop `blur`/`boxShadow` to static, stop the per-frame filter interpolation) mirroring `NotePyramid.tsx:733`. Keep full fidelity on desktop. *Do not* re-tween `rotate` to a fixed angle on complete (documented snap bug, file header).

2. **Gate the card-frame `mix-blend-mode: screen` for touch/iPad.** ★ (WebKit lens, isolated but high-impact)
   `index.css:1174` (`.scent-card-frame::before`). It's the one heavy compositing effect on a *scrolling, repeated* surface (vault/search grids) with **no** perf override anywhere. Add `.scent-touch-perf` / `.scent-ipad-safari-perf` overrides setting `mix-blend-mode: normal` — the radial-gradient specular still reads. No shadow change → no gold-glow-ban risk.

3. **Don't mount `AtmosphereCanvas` on the constrained path.** ★ (memory lens — best remaining OOM lead)
   `components/NotePyramid.tsx:1063` (component `:632-700`). On phones the rAF loop is already dead, but the `<canvas>` still allocates a content-sized backing store on **every detail-modal open** and frees it on close — the exact GPU-surface allocate/free thrash the crash trail describes. It's `aria-hidden` decorative; gate the *mount* off when `lightweightEffects` is true (one conditional). Invisible to phone users.

4. **Swap the two layout-animating framer gates** (Beam header close `App.tsx:1073`, ReviewsPanel `ReviewsPanel.tsx:310-312`) to the device budget. Both already have an opacity-only fallback wired — just broaden the gate. The Beam one matters because it coincides with scroll-lock teardown (known iOS gray-frame hotspot).

### Tier 2 — quick, safe, lower impact

5. **Remove `maximum-scale=1` from the viewport meta.** `index.html:5`. Blocks pinch-zoom for everyone on iOS (accessibility / WCAG issue). The 300ms tap delay does **not** return — `width=device-width` + per-element `touch-action: manipulation` already cover it. Keep `viewport-fit=cover` (safe-area insets depend on it).

6. **Raise sub-44px tap targets** on secondary chips: `ScentMissionPanel.tsx:2321` (`min-h-9`), `:304`/`:2215`/`:2239` (`min-h-8`) → `min-h-11`. Check the cue-marquee row height after. (Main nav already correct at 44px.)

7. **Extend the Beam "thinking" avatar perf override to `.scent-touch-perf`.** `index.css:3390-3394` currently covers only iPad. One-selector addition; stops two infinite scaling pseudo-animations on iPhone during Beam responses.

8. **Cache the static CSS vars in the marquee drag loop.** `hooks/useMarqueeSwipe.ts:121,141` call `getComputedStyle` every rAF for values that don't change during a gesture — one forced style-flush per frame while dragging. Cache at drag start (effect already re-runs on `resetKey`).

### Tier 3 — micro-polish (batch into one cosmetic commit)

9. **Logo CLS + decode hints.** Brand logos use `h-* w-auto` with no width/height → small first-paint nudge. Add intrinsic `width`/`height` (mirroring `pages/community.tsx:356`) and `decoding="async"` to: `App.tsx:1407`, `pages/arena.tsx:172`, `components/SharePage.tsx:725/837/887`, `components/AuthModal.tsx:58`, `components/AppTopNav.tsx:309/320`, `pages/not-found.tsx:9`. Add `loading="lazy"` to the **footer** copies only (`App.tsx:1407`, `SharePage.tsx:887`) — never the top-nav/above-fold ones.

---

## Same-root cluster: gates keyed on the Safari UA token miss non-Safari iPad WebKit

`isIpadSafariPerformanceMode()` is Safari/standalone-only by design, but **all iOS browsers are WebKit** and hit the same compositor ceiling. So an iPad in Chrome/Firefox/Edge renders the heaviest surfaces full-fat:

- `components/NotePyramid.tsx:731-733` and `components/ScentNotesInfographic.tsx:330` — `lightweightEffects` derivation excludes generic iPad WebKit (**medium** — heaviest surface in the app).
- `index.css:346-355` — `content-visibility: auto; contain-intrinsic-size: 3200px` containment is only dropped for `.scent-ipad-safari-perf` / ≤640px, so iPad alt-shells can clip under-fold content. ★ (iPad + image lenses both flagged this).

**Fix pattern:** broaden the iPad arm of these gates to `isIpadDevice()` (or a new `isIpadWebKit()` helper). Small, safe. **Must not** pull true desktop into lightweight mode.

---

## Deliberately *not* recommending (verified good — preserve as-is)

These were checked and are correct; a future refactor must **not** "simplify" them away:

- **ThreadBackground** — iPhone gets `static` mode (no rAF loop, `will-change:auto`), iPad gets `ipad-optimized` (forced `filter:none`), rAF self-pauses on `visibilitychange`. The 34 promoted layers behind the modal are already on the cheap path; touching it risks a close-flash for marginal gain. (memory: *iPad thread-bg freeze*.)
- **`useMarqueeSwipe` non-passive `touchmove` `preventDefault`** (`:237-255`) — this is the iOS `pan-y`/`pointercancel` survival fix. Do not strip.
- **`use-modal-behavior.ts`** deferred one-rAF scroll-lock restore + iPad `root-overflow` mode — anti-gray-flash. Do not "clean up".
- **`BottleImage.tsx`** full fade/skeleton/retry/proxy-fallback/budget-gating system, and all the `aspect-*` artboard slots reserving space (no meaningful CLS on grids).
- **Beam SSE** (`beamAgentClient.ts:279-322`) reader/abort cleanup; all rAF/observer/timer loops audited have correct `useEffect` teardown.
- **`crashTrace.ts`** instrumentation — synchronous `localStorage` writes per detail cycle are overhead, **but** it's the team's active diagnostic for the OOM and is prod-invisible (`?__mcdiag`-gated). Remove only when the team is done measuring — not part of this pass.

---

## Bigger items intentionally left as "diagnose-only" (not easy wins)

- **Wardrobe grid not memoized** (`Wardrobe.tsx:2165-2213`, `VaultCard.tsx`) — full grid subtree re-renders on unrelated parent state (search input, 5-min poll). `React.memo` on `VaultCard` is low-risk, but doing it right needs stable `useCallback` identities and must not break the shared-bottle `layoutId` morph (`:2192`). Medium effort, needs its own verified change.
- **Marquee renders 2–3 duplicate `<img>` copies** (`BottleMarquee.tsx:214-272`) — structural for the seamless loop, already capped on low-budget devices. Reducing copies risks a visible seam on wide viewports.
- **Card-frame 15-layer box-shadow base stack** (`index.css:1122-1144`) — paint cost on grids, but it's the owner's deliberate "museum case" look and reductions are a fidelity judgement, not a pure win. **Hover** variants are already correctly behind `(hover:hover)`.

---

## Regression guardrails for whoever implements

1. **Never touch desktop fidelity** — every gate change must keep `isLowRenderBudget()===false && !isIpad…` on the full path.
2. **Reuse existing fallbacks** — each Tier-1 item already has an opacity-only / static branch; broaden the gate, don't write new visuals.
3. **No new shadows** — the `no-projected-gold-glow` ban stands; fix #2 only *removes* a blend, adds nothing.
4. **No visible debug badges** in prod (owner rejected; `crashTrace` is the sanctioned invisible channel).
5. **Verify per `verify-without-regression`** — typecheck the changed package, build, eyeball on an actual iPhone + iPad (Safari and one alt-shell) and on desktop. These are small enough to land as separate scoped commits.

---

## Suggested landing order (each its own scoped commit)

1. ScentIntelligenceLoader budget gate (Tier 1 #1) — biggest single win.
2. Card-frame blend override + Beam-avatar override (Tier 1 #2 + Tier 2 #7) — CSS-only, one commit.
3. AtmosphereCanvas mount gate (Tier 1 #3) — OOM lead.
4. Two framer layout-tween gates (Tier 1 #4).
5. Viewport pinch-zoom + chip tap targets (Tier 2 #5, #6).
6. iPad-WebKit gate broadening (the Safari-token cluster).
7. Marquee var caching (#8) + logo CLS/decode polish (#9) — micro batch.
