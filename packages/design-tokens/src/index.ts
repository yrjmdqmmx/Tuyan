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
  muted: "#68706d",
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
  muted: "#696f6b",
  border: "#e4e7e4",
  accent: "#315f51",
});

export const radii = Object.freeze({ panel: "14px", control: "9px" });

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
