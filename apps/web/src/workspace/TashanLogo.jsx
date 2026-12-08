const mark = new URL('../assets/tashan-mark.webp', import.meta.url).href;

// The graphic mark cut from the official horizontal logo (x 0–300 of the
// original viewBox) by scripts/optimize-logos.mjs; the adjacent navigation
// label supplies the name.
export default function TashanLogo({ size = 20 }) {
  return <svg className="tw-tashan-logo" width={size} height={size} viewBox="0 0 300 127.57" aria-hidden="true" focusable="false">
    <image href={mark} width="300" height="127.57" />
  </svg>;
}
