# Compiled UI Skills & Visual Design Doctrine

This document synthesizes all visual design standards, responsive engineering principles, and quality rules into a reference file for Google AI Studio.

---

## 1. Core Technology & Styling Rules
- **Core Logic & Structure**: Clean, semantic HTML5 structure.
- **Styling**: Vanilla CSS custom properties with HSL/HSLA color spaces for dynamic palette recalculation (`--brand-hue`, `--brand-sat`, `--brand-light`).
- **Function-Driven Utility**: Design for direct utility. Eliminate decorative fluff, fake loading states, and non-functional controls.
- **Token Efficiency**: Use unified design tokens (`--bg-app`, `--primary`, `--bg-surface`, `--border-subtle`, `--radius-md`).

---

## 2. Visual & Typographic Excellence
- **Dynamic HSL Theme Engine**:
  ```css
  :root {
    --brand-hue: 220;
    --brand-sat: 85%;
    --brand-light: 58%;
    --primary: hsl(var(--brand-hue), var(--brand-sat), var(--brand-light));
    --primary-alpha: hsla(var(--brand-hue), var(--brand-sat), var(--brand-light), 0.12);
    --bg-app: hsl(222, 24%, 8%);
    --bg-surface: hsl(222, 18%, 12%);
    --text-main: hsl(210, 20%, 98%);
    --text-muted: hsl(215, 12%, 65%);
  }
  ```
- **Fluid Typography**: Clear heading hierarchy (`h1`, `h2`, `h3`), precise kerning (`letter-spacing: -0.015em`), and responsive font scaling.
- **Micro-Interactions**: Hover states, focus rings, scale transforms (`transform: translateY(-2px)`), and active tap feedback.

---

## 3. Forbidden Cliché Tropes (Strict Quality Enforcement)
- ❌ **No Dashboard Overuse**: Do not wrap simple showcase, e-commerce, or booking sites inside a heavy admin dashboard wrapper.
- ❌ **No Purple on Dark**: Avoid generic violet/purple text or glowing accents on dark backgrounds.
- ❌ **No Colored Border Accents**: Avoid brightly colored outlines or harsh border accents.
- ❌ **No Huge Untracked Typefaces**: Avoid massive display text without letter-spacing adjustment (`letter-spacing: -0.02em`).
- ❌ **No Textureless Flat Surfaces**: Use subtle background depth, glassmorphism (`backdrop-filter: blur(16px)`), or layered surface elevation.
- ❌ **No Icon-Stuffed Bento Boxes**: Avoid grid containers filled with decorative, context-less icons.
- ❌ **No Headline Biscuit Pills**: Do not put pill badges with pulsing dots right above main page titles.
- ❌ **No Gradient Keyword Text**: Avoid rainbow CSS text gradient fills on random words.
- ❌ **No Over-Nested Cards**: Never put rounded cards inside rounded cards inside rounded cards (max 1 nesting layer).

---

## 4. Mobile PWA Navigation Standards
- **Top Nav Bar**: Sticky glassmorphic header with logo, dynamic search bar, contextual actions, and user trigger.
- **Bottom Tab Navigation Bar**: Fixed mobile navigation bar with touch targets (min 44x44px), safe-area padding (`env(safe-area-inset-bottom)`), and visual active indicators.
- **Modal Drawers & Sheets**: Dynamic slide-over drawers for detail views, filters, options, and actions.
- **PWA Integration**: Non-intrusive offline banners, PWA install prompts, and push notification prompt hooks.
