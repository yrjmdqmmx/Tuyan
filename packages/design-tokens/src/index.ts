// 图研 Tuyan shared design tokens. `tokens.css` mirrors these values as CSS
// custom properties for the Web client; the mini program can generate WXSS
// from this module. Keep both files in step (apps/web/tests checks them).
export const designTokensPackageName = "@paperbanana/design-tokens";

/** Brand palette (warm paper + sage) used by public pages and the workspace. */
export const colors = Object.freeze({
  paper: "#f3f2ee",
  paperSoft: "#fbfaf6",
  surface: "#fffffb",
  surfaceMuted: "#f3f2ec",
  ink: "#171513",
  inkSoft: "#343230",
  muted: "#58635e",
  muted2: "#8a9089",
  hairline: "#d9d6cc",
  hairlineStrong: "#c8c2b6",
  accent: "#b98518",
  accentSoft: "#f3dfad",
  accentWash: "#fff3d2",
  sage: "#315f51",
  blueSlate: "#335c67",
  danger: "#9f3a2d",
});

/** Task workspace surfaces (neutral greys around the sage accent). */
export const workspaceColors = Object.freeze({
  bg: "#fff",
  side: "#f5f5f4",
  ink: "#202322",
  muted: "#58635e",
  border: "#e4e7e4",
  accent: "#315f51",
  hover: "#eceeeb",
  selected: "#e7ebe5",
});

/**
 * Accessible text and interaction shades. `colors` above is a frozen
 * contract with the mini program's app.wxss, so these extend it instead.
 * Every `*Ink`, `inkMuted` and `placeholder` keeps >= 4.5:1 (WCAG AA) on
 * paper, paperSoft, surface, surfaceMuted and white; `muted2` and `accent`
 * stay for icons, borders and decoration only (about 3:1 as text).
 */
export const semanticColors = Object.freeze({
  inkMuted: "#58635e",
  placeholder: "#58635e",
  accentInk: "#825c0e",
  sageHover: "#284f43",
  sageActive: "#203f36",
  sageSoft: "#e3ede7",
  sageWash: "#f1f6f2",
  dangerHover: "#85301f",
  dangerSoft: "#fbeeea",
  dangerBorder: "#e8c4bb",
  infoInk: "#2f5866",
  infoSoft: "#e9f1f3",
  successInk: "#2c5e45",
  successSoft: "#e7f2eb",
  warningInk: "#7a5310",
  warningSoft: "#fff4dc",
});

/** Type scale (CSS `--tuyan-text-*`). */
export const fontSizes = Object.freeze({
  xs: "12px",
  sm: "13px",
  base: "14px",
  md: "15px",
  lg: "18px",
  xl: "22px",
  "2xl": "28px",
  "3xl": "36px",
});

export const radii = Object.freeze({
  sm: "6px",
  control: "9px",
  md: "12px",
  panel: "14px",
  card: "16px",
  xl: "20px",
  pill: "999px",
});

/** Elevation scale (CSS `--tuyan-shadow-*`), warm-ink tinted. */
export const shadows = Object.freeze({
  xs: "0 1px 2px rgba(23, 21, 19, 0.06)",
  sm: "0 2px 8px rgba(23, 21, 19, 0.07)",
  md: "0 8px 24px rgba(23, 21, 19, 0.09)",
  lg: "0 18px 48px rgba(23, 21, 19, 0.12)",
  dialog: "0 24px 64px rgba(23, 21, 19, 0.18), 0 2px 8px rgba(23, 21, 19, 0.06)",
});

/**
 * Semantic stacking layers (CSS `--tuyan-z-*`), matching the workspace's
 * existing order: menus and tooltips render above dialogs they open from.
 */
export const zIndex = Object.freeze({
  sticky: 10,
  drawer: 3500,
  dialog: 4000,
  popover: 4500,
  toast: 3600,
  nested: 4100,
  preview: 4200,
  auth: 6000,
  dropdown: 10000,
  tooltip: 10100,
});

/** Motion (CSS `--tuyan-ease`, `--tuyan-duration-*`); reduced motion disables it. */
export const motion = Object.freeze({
  ease: "cubic-bezier(0.2, 0, 0, 1)",
  durationFast: "140ms",
  durationBase: "200ms",
});

/**
 * One layout breakpoint: compact (phone) layouts at <= 767px, wide layouts at
 * >= 768px. CSS media queries cannot read custom properties, so stylesheets
 * use these literal values and scripts use `media`.
 */
export const breakpoints = Object.freeze({ compactMax: 767, wideMin: 768 });

export const media = Object.freeze({
  compact: `(max-width: ${breakpoints.compactMax}px)`,
  wide: `(min-width: ${breakpoints.wideMin}px)`,
});
