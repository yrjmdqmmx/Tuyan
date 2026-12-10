// Lists, candidate strips and timelines show an image's optional `thumbUrl`;
// full previews, downloads, the SVG editor and refinement sources always use
// the original `url`. A thumbnail that fails (e.g. an expired signature) falls
// back to the original once.
/** @typedef {{ url?: string, thumbUrl?: string } | null | undefined} PreviewImage */

/** @param {PreviewImage} image @param {(url: string) => string} [resolve] */
export const thumbnailSrc = (image, resolve = url => url) => {
  const src = image?.thumbUrl || image?.url;
  return src ? resolve(src) : '';
};

/** @param {PreviewImage} image @param {(url: string) => string} [resolve] */
export function thumbnailFallback(image, resolve = url => url) {
  /** @param {{ currentTarget: HTMLImageElement }} event */
  return event => {
    if (!image?.thumbUrl || !image.url) return;
    const original = resolve(image.url), img = event.currentTarget;
    if (img.getAttribute('src') !== original) img.src = original;
  };
}
