'use strict'
const {svgViewport, length} = require('./viewport.cjs')

// Ink outlines of AI生成 from the bundled Noto Sans Bold / Noto Sans CJK SC
// Bold (OFL). Normalize each glyph's actual ink height to 1000 units so the
// badge needs neither installed fonts nor an SVG text loader on the server.
const ink = [
  'M1172 1360L1110 1123L798 1123L736 1360L540 1360L842 360L1064 360L1368 1360ZM1004 714Q998 691 989 654Q979 618 969 580Q960 543 954 515Q948 543 938 584Q927 625 918 662Q909 699 905 714L843 946L1067 946Z',
  'M1851 1360L1460 1360L1460 1240L1565 1184L1565 536L1460 480L1460 360L1851 360L1851 480L1747 536L1747 1184L1851 1240Z',
  'M2245 374C2207 526 2136 676 2050 769C2083 787 2142 827 2169 848C2205 805 2239 750 2271 688L2499 688L2499 883L2199 883L2199 1010L2499 1010L2499 1232L2073 1232L2073 1360L3065 1360L3065 1232L2637 1232L2637 1010L2967 1010L2967 883L2637 883L2637 688L3009 688L3009 560L2637 560L2637 360L2499 360L2499 560L2329 560C2350 509 2367 458 2382 405Z',
  'M3699 371C3699 422 3701 474 3703 525L3276 525L3276 831C3276 967 3270 1150 3190 1275C3218 1289 3274 1335 3296 1360C3383 1232 3404 1028 3407 875L3544 875C3542 1006 3538 1057 3526 1072C3519 1081 3508 1084 3495 1084C3477 1084 3443 1083 3405 1080C3423 1111 3437 1160 3439 1197C3488 1198 3532 1197 3560 1192C3591 1187 3612 1178 3633 1152C3657 1121 3662 1027 3667 807C3667 793 3667 762 3667 762L3407 762L3407 648L3710 648C3724 805 3747 952 3783 1071C3723 1139 3651 1197 3570 1240C3597 1264 3643 1316 3660 1343C3725 1304 3783 1257 3836 1202C3882 1287 3941 1339 4014 1339C4111 1339 4153 1293 4172 1099C4139 1086 4094 1057 4066 1029C4061 1160 4048 1212 4025 1212C3990 1212 3957 1169 3928 1094C4004 991 4064 870 4108 734L3982 703C3957 788 3924 866 3882 935C3863 851 3849 753 3839 648L4163 648L4163 525L4055 525L4106 472C4067 437 3991 390 3934 360L3858 435C3901 460 3954 495 3991 525L3832 525C3830 474 3829 423 3830 371Z',
].join('')
// Keep figure-wide rect/path CSS from recolouring the label.
const pill = '<rect width="4720" height="1720" rx="860" style="fill:#14202b;fill-opacity:.82;stroke:none"/>' +
  '<path style="fill:white;fill-opacity:1;stroke:none" d="'+ink+'"/>'

function placement(width, height) {
  if (![width,height].every(n => Number.isFinite(n) && n>0)) throw Error('Invalid badge dimensions')
  // GB 45438 §5.2 measures the visible lettering, not the font em or pill.
  const size = Math.min(Math.max(16, Math.ceil(Math.min(width,height) * .05) + 1), width/5.5, height/2.5)
  const w = Math.ceil(size*4.72), h = Math.ceil(size*1.72)
  const inset = Math.floor(size*.20)
  return {w,h,scale:size/1000,x:width-w-inset,y:height-h-inset}
}

function rasterBadge(Resvg, width, height) {
  const {w,h,scale,x,y} = placement(width,height)
  if (x<0 || y<0 || w*h>4_000_000) throw Error('Unsupported badge dimensions')
  // Only this fixed vector, never user SVG, goes through this renderer.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><g transform="scale('+scale+')">'+pill+'</g></svg>'
  const instance = new Resvg(svg)
  try {
    const rendered = instance.render()
    try { return {input:Buffer.from(rendered.asPng()), left:x, top:y} }
    finally { rendered.free() }
  } finally { instance.free() }
}

function svgBadge(attrs) {
  const box = attrs.viewBox?.trim().split(/[\s,]+/).map(Number)
  if (box && (box.length!==4 || !box.every(Number.isFinite) || box[2]<=0 || box[3]<=0)) throw Error('Invalid viewBox')
  const w = length(attrs.width), h = length(attrs.height)
  const width = w ?? (h && box ? h*box[2]/box[3] : box?.[2])
  const height = h ?? (w && box ? w*box[3]/box[2] : box?.[3])
  const {scale,x,y} = placement(width,height)
  const {frame,sx,sy} = svgViewport(box || [0,0,width,height],width,height,attrs.preserveAspectRatio)
  return '<g data-tuyan-ai-explicit="1" aria-label="AI生成" transform="translate('+
    (frame.x+x/sx)+' '+(frame.y+y/sy)+') scale('+scale/sx+' '+scale/sy+')">'+pill+'</g>'
}

module.exports = {rasterBadge,svgBadge}
