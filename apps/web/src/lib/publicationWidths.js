export const GENERIC_WIDTHS = Object.freeze([{ label: '单栏', widthMm: 85 }, { label: '双栏', widthMm: 175 }]);
export const validWidth = mm => Number.isFinite(Number(mm)) && Number(mm) >= 10 && Number(mm) <= 1000;
export const widthOptions = specs => specs?.widthPresets?.length ? specs.widthPresets : GENERIC_WIDTHS;
export const widthLabel = preset => preset.label.includes(' mm') ? preset.label : `${preset.label} ${preset.widthMm} mm`;
export const WIDTH_ERROR = '版面宽度需在 10–1000 mm 之间。';
