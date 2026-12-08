"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.precheckImage = precheckImage;
exports.acceptImage = acceptImage;
exports.acceptSvg = acceptSvg;
// Local validation for reference files picked on the workbench (no wx, no I/O).
const constants_1 = require("../../utils/constants");
const reference_files_1 = require("../../utils/reference-files");
const pickId = (tag) => `${Date.now()}-${tag}-${Math.random().toString(36).slice(2, 8)}`;
const mib = (bytes) => `单张参考图不能超过 ${bytes / 1024 / 1024}MiB。`;
// Cheap checks before reading image dimensions.
function precheckImage(path, size, maxBytes) {
    const mimeType = (0, reference_files_1.mimeTypeFromPath)(path);
    if (constants_1.REFERENCE_IMAGE_LIMITS.mimeTypes.indexOf(mimeType) < 0)
        return { error: '参考图仅支持 PNG、JPG、WebP 或 SVG。' };
    if (!size || size > maxBytes)
        return { error: mib(maxBytes) };
    return { mimeType };
}
// `ordinal` numbers fallback filenames after the images already selected.
function acceptImage(path, size, pathMimeType, info, index, ordinal) {
    const type = String(info.type || '').toLowerCase();
    const mimeType = !type ? pathMimeType : type === 'jpg' || type === 'jpeg' ? 'image/jpeg' : `image/${type}`;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType))
        return { error: '请使用 PNG、JPG 或 WebP 静态图片。' };
    return { image: (0, reference_files_1.buildReferenceImage)({ width: info.width, height: info.height, id: pickId(String(index)), path, filename: (0, reference_files_1.filenameFromPath)(path, ordinal, mimeType), mimeType, size }) };
}
function acceptSvg(file, index, ordinal, maxSvgBytes) {
    const path = String(file.path || '');
    const size = Number(file.size || 0);
    const filename = (0, reference_files_1.sanitizeLocalFilename)(String(file.name || ''), path, ordinal, 'image/svg+xml');
    const mimeType = (0, reference_files_1.normalizeReferenceFileMimeType)('image/svg+xml', filename);
    if (!path || mimeType !== 'image/svg+xml')
        return { error: '请选择 .svg 文件。' };
    if (!size || size > maxSvgBytes)
        return { error: mib(maxSvgBytes) };
    return { image: (0, reference_files_1.buildReferenceImage)({ id: pickId(`svg-${index}`), path, filename, mimeType, size }) };
}
