# ScentBeam PWA Shell Layout & Component Specification

This document details the slot-based architecture of the ScentBeam PWA Layout Shell.

```
+-----------------------------------------------------------------------+
|  [SLOT: TOP_NAV] (Sticky / Glassmorphism)                             |
|  [Logo / Brand] | [Dynamic Search Bar / Input] | [Actions] | [User]  |
+-----------------------------------------------------------------------+
|  [SLOT: GLOBAL_BANNER] (PWA Install / Offline / System Alert)         |
+-----------------------------------------------------------------------+
|                                                                       |
|  [SLOT: MAIN_ROUTER_VIEW] (Fluid Dynamic Grid / Page Slot)            |
|  +-----------------------------------------------------------------+  |
|  |  [SLOT: HERO_HEADER] (Contextual Business Banner / Controls)     |  |
|  +-----------------------------------------------------------------+  |
|  |  [SLOT: CONTENT_GRID] (Cards, Interactive Modules, Lists)        |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
+-----------------------------------------------------------------------+
|  [SLOT: DRAWER_SHEET] (Slide-Over Detail / Filter / Intent Panel)     |
+-----------------------------------------------------------------------+
|  [SLOT: BOTTOM_NAV] (Mobile PWA Tab Bar - Fixed at bottom on mobile) |
|  [ Home ]  |  [ Search/Explore ]  |  [ Action/Cart ]  |  [ Profile ] |
+-----------------------------------------------------------------------+
```

## Slot Breakdown & Responsibilities

1. **`[SLOT: TOP_NAV]`**:
   - Class: `.pwa-top-nav`
   - Sticky header with backdrop blur (`backdrop-filter: blur(16px)`).
   - Contains Brand Identity (`.pwa-brand`), Live Filter Input (`.pwa-search-input`), and Actions.

2. **`[SLOT: HERO_HEADER]`**:
   - Class: `.pwa-hero-header`
   - Holds page main H1 title, subtitle, and primary call-to-action controls.

3. **`[SLOT: CONTENT_GRID]`**:
   - Class: `.pwa-grid`
   - Responsive card layout (`repeat(auto-fill, minmax(280px, 1fr))`).
   - Cards (`.pwa-card`) trigger micro-interaction scale transforms on hover and open the slide drawer on click.

4. **`[SLOT: DRAWER_SHEET]`**:
   - Classes: `.pwa-drawer-backdrop` and `.pwa-drawer`
   - Slide-over sheet panel sliding in from the right edge for detailed views, filter controls, or checkout options.

5. **`[SLOT: BOTTOM_NAV]`**:
   - Class: `.pwa-bottom-nav`
   - Fixed mobile tab bar for screens < 768px with safe-area padding (`env(safe-area-inset-bottom)`) and minimum 44x44px touch targets.
