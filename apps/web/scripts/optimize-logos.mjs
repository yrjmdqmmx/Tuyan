// Re-encodes the raster inside the brand logos with sharp. Idempotent:
//   node scripts/optimize-logos.mjs
// - public/logo.svg keeps its SVG frame; an embedded PNG becomes WebP.
// - src/assets/tashan-mark.webp is cut from the unmodified official
//   src/assets/tashan-logo.svg (left graphic mark, x 0–300 of 569.23).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const logoUrl = new URL('public/logo.svg', root);
const logo = fs.readFileSync(logoUrl, 'utf8');
const embedded = logo.match(/data:image\/png;base64,([^"]+)/);
if (embedded) {
  const webp = await sharp(Buffer.from(embedded[1], 'base64')).webp({ quality: 88, effort: 6 }).toBuffer();
  fs.writeFileSync(logoUrl, logo.replace(embedded[0], `data:image/webp;base64,${webp.toString('base64')}`)
    .replace('aria-label="PaperBanana logo"', 'aria-label="图研 Tuyan"'));
}

const MARK_WIDTH = 300, LOGO_WIDTH = 569.23, LOGO_HEIGHT = 127.57, OUTPUT_WIDTH = 240;
const scale = OUTPUT_WIDTH / MARK_WIDTH, height = Math.round(LOGO_HEIGHT * scale);
await sharp(fs.readFileSync(new URL('src/assets/tashan-logo.svg', root)), { density: 72 * scale })
  .resize(Math.round(LOGO_WIDTH * scale), height)
  .extract({ left: 0, top: 0, width: OUTPUT_WIDTH, height })
  .webp({ quality: 90, alphaQuality: 100, effort: 6 })
  .toFile(fileURLToPath(new URL('src/assets/tashan-mark.webp', root)));

for (const path of ['public/logo.svg', 'src/assets/tashan-mark.webp']) console.log(path, fs.statSync(new URL(path, root)).size);
