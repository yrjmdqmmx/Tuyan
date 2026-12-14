export const rasterFormat = format => format === 'png' || format === 'tiff';

// A requested density cannot produce more detail. Recommend only a supported
// setting that fits the resolved rule, and leave higher targets visible.
export function recommendedDpi(dpi) {
  return [300, 600].find(value =>
    (dpi?.min == null || (dpi.exclusiveMin ? value > dpi.min : value >= dpi.min)) &&
    (dpi?.max == null || value <= dpi.max));
}

export function recommendedFormat(specs, png) {
  const accepted = specs?.acceptedFormats || [];
  const choices = png ? ['tiff', 'png', 'pdf', 'eps', 'pptx'] : ['pdf', 'svg', 'eps', 'tiff', 'png', 'pptx'];
  return choices.find(format => accepted.includes(format));
}
