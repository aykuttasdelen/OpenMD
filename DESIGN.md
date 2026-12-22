---
version: "alpha"
name: "OpenMD Design System"
description: "macOS-native Markdown & MDX desktop editor design system grounded in OpenMD Dark and Light theme tokens."
colors:
  background: "#0e1117"
  on-background: "#f0f3f6"
  surface: "#181c26"
  on-surface: "#f0f3f6"
  on-surface-variant: "#9da7b3"
  surface-container-lowest: "#12151e"
  surface-container-low: "#131720"
  surface-container: "#181c26"
  surface-container-high: "#202636"
  surface-container-highest: "#1c2230"
  primary: "#2563eb"
  on-primary: "#ffffff"
  primary-container: "#1e3a5f"
  on-primary-container: "#dbeafe"
  primary-accent: "#3b82f6"
  primary-hover: "#1d4ed8"
  secondary: "#1c2230"
  on-secondary: "#f0f3f6"
  tertiary: "#38bdf8"
  on-tertiary: "#0e1117"
  outline: "#343b4a"
  outline-variant: "#252b38"
  error: "#f87171"
  on-error: "#0e1117"
  error-container: "#7f1d1d"
  on-error-container: "#fecaca"
  success: "#34d399"
  on-success: "#0e1117"
  warning: "#fbbf24"
  on-warning: "#0e1117"
  light-background: "#f8fafc"
  light-sidebar: "#f1f5f9"
  light-sidebar-hover: "#e2e8f0"
  light-surface: "#ffffff"
  light-on-surface: "#0f172a"
  light-on-surface-variant: "#475569"
  light-primary: "#2563eb"
  light-on-primary: "#ffffff"
  light-primary-hover: "#1d4ed8"
typography:
  headline-lg:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: -0.01em
  body-md:
    fontFamily: "Inter"
    fontSize: 13.5px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0em
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0em
  label-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0em
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0.04em
  code-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12.5px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0em
rounded:
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  xxl: 24px
components:
  app-canvas:
    backgroundColor: "{colors.background}"
    textColor: "{colors.on-background}"
    typography: "{typography.body-md}"
    padding: "{spacing.xl}"
  settings-window:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-md}"
    rounded: "{rounded.lg}"
    padding: 0px
  settings-sidebar:
    backgroundColor: "{colors.surface-container-low}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "{spacing.md}"
    width: 210px
  settings-nav-item-hover:
    backgroundColor: "{colors.surface-container-highest}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  settings-nav-item-active:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.on-primary-container}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  settings-card:
    backgroundColor: "{colors.surface-container-lowest}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-sm}"
    rounded: "{rounded.lg}"
    padding: "{spacing.lg}"
  settings-card-desc:
    backgroundColor: "{colors.surface-container}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-sm}"
    padding: "{spacing.xs}"
  settings-about-hero:
    backgroundColor: "{colors.background}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-lg}"
    padding: "{spacing.xxl}"
  app-icon-squircle:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary-accent}"
    rounded: "{rounded.xl}"
    padding: "{spacing.lg}"
  toggle-track-active:
    backgroundColor: "{colors.primary-accent}"
    rounded: "{rounded.full}"
    width: 40px
    height: 22px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "{spacing.md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.surface-container-high}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "{spacing.md}"
  button-danger:
    backgroundColor: "{colors.error-container}"
    textColor: "{colors.on-error-container}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "{spacing.md}"
  badge-success:
    backgroundColor: "{colors.success}"
    textColor: "{colors.on-success}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    padding: "{spacing.xs}"
  badge-warning:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.on-warning}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    padding: "{spacing.xs}"
  input-field:
    backgroundColor: "{colors.surface-container}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-sm}"
    rounded: "{rounded.sm}"
    padding: "{spacing.sm}"
  settings-window-light:
    backgroundColor: "{colors.light-background}"
    textColor: "{colors.light-on-surface}"
    rounded: "{rounded.lg}"
    padding: 0px
  settings-sidebar-light:
    backgroundColor: "{colors.light-sidebar}"
    textColor: "{colors.light-on-surface-variant}"
    rounded: "{rounded.md}"
    padding: "{spacing.md}"
  settings-sidebar-light-hover:
    backgroundColor: "{colors.light-sidebar-hover}"
    textColor: "{colors.light-on-surface}"
    rounded: "{rounded.md}"
    padding: "{spacing.sm}"
  settings-card-light:
    backgroundColor: "{colors.light-surface}"
    textColor: "{colors.light-on-surface}"
    rounded: "{rounded.lg}"
    padding: "{spacing.lg}"
  button-primary-light:
    backgroundColor: "{colors.light-primary}"
    textColor: "{colors.light-on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "{spacing.md}"
  button-primary-light-hover:
    backgroundColor: "{colors.light-primary-hover}"
    textColor: "{colors.light-on-primary}"
---

# OpenMD Design System

## Overview

OpenMD is a native macOS Markdown & MDX desktop editor built with Tauri v2, React 19, and CodeMirror 6. Its visual identity pairs **macOS Sonoma/Sequoia native precision** with **calm, distraction-free editorial clarity**. Rather than loud chrome or decorative gradients, OpenMD relies on crisp tonal separation, quiet 1px hairline borders, refined SF Pro / Inter typography, and restrained cobalt-blue (`#2563eb` / `#3b82f6`) interactive accents so writing and reading always stay front and center.

## Colors

OpenMD supports a **Dark Theme** (default) and a **Light Theme** (`[data-theme='light']`), keeping semantic hierarchy identical across both modes while maintaining WCAG AA contrast (>= 4.5:1 for normal text).

- **Dark Surfaces (`#0e1117`, `#131720`, `#181c26`, `#202636`, `#12151e`):** Deep slate-navy surfaces separate the app canvas (`background`), navigation sidebar (`surface-container-low`), modal surface (`surface`), elevated headers (`surface-container-high`), and recessed grouped cards (`surface-container-lowest`).
- **Dark Text (`#f0f3f6`, `#9da7b3`):** Crisp cool white (`on-surface`) drives primary labels and headings, while muted slate (`on-surface-variant`, 5.8:1–7.5:1 contrast across dark surfaces) handles descriptions, metadata, and inactive navigation items.
- **Primary Cobalt Accent (`#2563eb`, `#3b82f6`, `#38bdf8`):** `#2563eb` with `#ffffff` text provides 5.17:1 AA contrast for solid primary buttons; `#3b82f6` (`primary-accent`) drives focus rings, active toggles, and slider tracks; `#1e3a5f` / `#dbeafe` (`primary-container` / `on-primary-container`) highlights active sidebar items and selected segmented buttons.
- **Light Theme Tokens (`#f8fafc`, `#f1f5f9`, `#ffffff`, `#0f172a`, `#475569`, `#2563eb`):** Clean alabaster app canvas, cool slate sidebar, pure white grouped cards, deep ink text (`#0f172a`), slate descriptions (`#475569`), and `#2563eb` primary actions.
- **Semantic Status (`#f87171` / `#7f1d1d`, `#34d399`, `#fbbf24`):** High-contrast error, success, and warning tokens for destructive history clearing, status feedback banners, and active indicators.

## Typography

OpenMD balances **system-native UI legibility** with **monospaced technical precision**:

- **UI & Settings (`Inter` / `-apple-system`, `SF Pro Text`):** Used for all modal titles (`headline-md`, `16px` semibold), section headers (`headline-sm`, `14px` semibold), setting labels (`label-md`, `13px` medium), and explanatory descriptions (`body-sm`, `12px` regular).
- **Technical Values & Shortcuts (`JetBrains Mono` / `SF Mono`):** Used exclusively for numeric slider readouts (`14px`, `1.65`), version numbers, file path previews, and keyboard shortcut badges (`code-sm`, `12.5px` medium).

## Layout & Spacing

OpenMD uses a **two-pane macOS System Settings architecture** governed by a strict 4px/8px spacing rhythm (`xs: 4px`, `sm: 8px`, `md: 12px`, `lg: 16px`, `xl: 20px`, `xxl: 24px`):

- **Left Navigation Sidebar (`210px` fixed width):** Anchors section navigation (`General`, `Files & Storage`, `Editor`, `About`) with `12px` padding, `8px` item spacing, and a subtle `1px` right hairline divider (`outline-variant`).
- **Right Scrollable Content Pane (`flex: 1`):** Houses grouped settings cards (`16px` internal padding, `16px` vertical gap between cards) where related rows are stacked inside a single bordered card separated by `1px` internal hairlines rather than floating as disconnected boxes.
- **Row Alignment:** Each setting row pairs a left-aligned label/description stack (`flex: 1`, `4px` gap) with a right-aligned control (`toggle-switch`, segmented control, range slider + mono readout, or compact select).

## Elevation & Depth

Depth is communicated through **subtle tonal stepping and translucent backdrop blur** rather than heavy drop shadows:

- **Overlay Backdrop:** `rgba(0, 0, 0, 0.65)` with `8px` backdrop blur isolates modal dialogs cleanly over the editor workspace.
- **Window Shell:** Uses `surface` (`#181c26` dark / `#ffffff` light) framed by a `1px` `outline` border and soft ambient window shadow (`0 12px 32px rgba(0, 0, 0, 0.5)` dark, `0 12px 32px rgba(0, 0, 0, 0.12)` light).
- **Grouped Cards:** Recessed inside `surface-container-lowest` (`#12151e`) on dark mode or crisp `#ffffff` cards over `#f8fafc` on light mode, separated by `1px` `outline-variant` hairlines.

## Shapes

The shape hierarchy follows **macOS Sequoia rounded geometry**:

- **Modal Window (`lg: 12px`) & App Icon Squircle (`xl: 16px`):** Soft, approachable outer container corners.
- **Grouped Cards (`lg: 12px`) & Sidebar Items (`md: 8px`):** Distinct nested radii (`outer radius >= inner radius + padding` rhythm) prevent visual crowding.
- **Buttons, Inputs & Badges (`sm: 6px`):** Crisp tactile controls with `full: 9999px` reserved strictly for pill toggles and count chips.

## Components

- **Sidebar Navigation Items:** Full-width horizontal rows with `16px` Lucide icons, `10px` icon-to-label gap, `8px 12px` padding, `8px` radius, and `primary-container` tint when active.
- **Grouped Settings Cards:** Rounded `12px` containers with an optional icon-prefixed card header (`headline-sm`) and `1px` horizontal dividers between rows.
- **Segmented Controls:** Compact `surface-container` pill trays housing `6px` rounded segments for Language (`TR`/`EN`), Theme (`Dark`/`Light`/`System`), Reading Width, and Preview Font Family.
- **macOS Toggle Switches:** `40px x 22px` pill tracks (`9999px` radius) with smooth `16px` white thumb translation and `primary-accent` active fill.
- **Sliders & Numeric Readouts:** Native range tracks tinted with `primary-accent` paired with fixed-width `JetBrains Mono` readouts (`42px` min-width, right-aligned).
- **Buttons:** Solid `primary` (`#2563eb` / `#ffffff`) for primary actions like Browse, tonal `secondary` for utility actions, and `error-container` / `on-error-container` for destructive actions like Clear All History.

## Do's and Don'ts

- **Do** preserve strict WCAG AA contrast (>= 4.5:1) for all setting descriptions, labels, and button states across both Dark and Light themes.
- **Do** group related settings into cohesive macOS cards with internal hairline dividers instead of giving every toggle its own heavy outer border.
- **Do** use semantic CSS classes and CSS custom properties (`var(--bg-*)`, `var(--text-*)`, `var(--accent-*)`) with zero inline React `style={{...}}` attributes.
- **Don't** mix sharp `0px` corners with `12px` macOS cards or introduce off-palette decorative colors outside OpenMD's cobalt-blue and slate system.
- **Don't** truncate or hide essential settings controls (Language, Theme Auto/Dark/Light, Save Path, Version History limits/intervals, Editor typography/sync/typewriter, About metadata & Welcome Guide trigger).
