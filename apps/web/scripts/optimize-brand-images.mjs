// Retina display copies of the large brand rasters. The originals in
// public/brand stay unmodified as the documented sources; the UI loads these
// WebP derivatives at twice their largest CSS size. Idempotent:
//   node scripts/optimize-brand-images.mjs
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const brand = new URL('../public/brand/', import.meta.url);
export const BRAND_DERIVATIVES = Object.freeze([
  // Sidebar and rail logo (44px), header brand logo (up to 96px).
  { source: 'tuyan-logo-transparent.png', output: 'tuyan-logo-192.webp', width: 192, height: 192 },
  // Default avatar: account trigger (34px) up to the profile editor (104px).
  { source: 'tuyan-avatar-round-v1.png', output: 'tuyan-avatar-round-v1-208.webp', width: 208, height: 208 },
  // Resource link badge, max 210px wide; 500 × 108 keeps the 4500 × 972 ratio.
  { source: 'watcha-invite-light.png', output: 'watcha-invite-light-500.webp', width: 500, height: 108 },
]);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const { source, output, width, height } of BRAND_DERIVATIVES) {
    const info = await sharp(fileURLToPath(new URL(source, brand)))
      .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
      .webp({ quality: 90, alphaQuality: 100, effort: 6 })
      .toFile(fileURLToPath(new URL(output, brand)));
    console.log(output, `${width}×${height}`, info.size);
  }
}
