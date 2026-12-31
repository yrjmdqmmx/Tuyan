/** Constraints that apply to the final request, after product tier selection.
 * Keep channel-specific aliases separate even when they share a manufacturer.
 */
function invalid(): never {
  throw Object.assign(new Error('所选型号不支持此尺寸或参数组合，未发送。'), {localInputFailure:true, requestState:'not_sent'})
}

function dimensions(value: unknown): [number,number] {
  if (typeof value !== 'string' || !/^[1-9]\d*x[1-9]\d*$/.test(value)) invalid()
  const [w,h] = value.split('x').map(Number)
  return [w,h]
}

function checkRatio(value: unknown, max: number) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(value)) invalid()
  const [w,h] = value.split(':').map(Number)
  if (!Number.isFinite(w+h) || Math.min(w,h) <= 0 || Math.max(w,h) > max*Math.min(w,h)) invalid()
}

// fal accepts positive integer components only. Preserve the exact ratio
// for every decimal entry in CANONICAL_ASPECT_RATIOS.
export function museWireRatio(ratio: string): string {
  switch (ratio) {
    case '19.5:9': return '13:6'
    case '9:19.5': return '6:13'
    case '2.35:1': return '47:20'
    default: return ratio
  }
}

export const musePresets = ['square_hd','square','portrait_4_3','portrait_16_9','landscape_4_3','landscape_16_9'] as const

export function assertImageWireSize(provider: string, model: string, body: Record<string,any>) {
  const ratio = body.aspect_ratio
  if (provider === 'ideogram' && model === 'seedream-5-5') {
    if (body.resolution !== undefined) {
      if (ratio !== undefined || body.resolution_tier !== undefined) invalid()
      const [w,h] = dimensions(body.resolution)
      if (Math.min(w,h)<256 || Math.max(w,h)>16383 || w*h<920000 || w*h>4620000 || Math.max(w,h)>16*Math.min(w,h)) invalid()
    } else {
      if (ratio !== undefined && ratio !== 'auto') checkRatio(ratio,16)
      if (body.resolution_tier !== undefined && !['1K','1.5K','2K'].includes(body.resolution_tier)) invalid()
    }
  }
  if (provider === 'ideogram' && model === 'nano-banana-3') {
    if (body.resolution !== undefined || !['1K','2K','4K','8K'].includes(body.resolution_tier)) invalid()
    if (!['auto','1:1','3:2','2:3','4:3','3:4','5:4','4:5','16:9','9:16','21:9','4:1','1:4','8:1','1:8'].includes(ratio)) invalid()
  }
  if (provider === 'fal' && model === 'bytedance/seedream/v5.5/text-to-image') {
    if (ratio !== undefined || body.resolution !== undefined) invalid()
    if ([...musePresets,'auto_1K','auto_1.5K','auto_2K'].includes(body.image_size)) return
    const {width:w,height:h} = body.image_size || {}
    if (![w,h].every(v=>Number.isInteger(v) && v>0 && v<=14142)) invalid()
    if (w*h<921600 || w*h>8294400 || Math.max(w,h)>16*Math.min(w,h)) invalid()
  }
  if (provider === 'fal' && ['alibaba/qwen-image-3.5/text-to-image', 'alibaba/qwen-image-3.5/edit'].includes(model)) {
    const {width, height} = body.image_size || {}
    if (ratio !== undefined || body.resolution !== undefined || ![width, height].every(v => Number.isSafeInteger(v) && v > 0)) invalid()
    if (width * height < 262144 || width * height > 4194304 || Math.max(width, height) > 8 * Math.min(width, height)) invalid()
  }
  if (provider === 'fal' && model === 'meta/muse-image-2') {
    if (body.image_size === undefined) {
      if (ratio !== undefined) {
        if (typeof ratio !== 'string' || !/^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$/.test(ratio)) invalid()
        checkRatio(ratio,4)
      }
      return
    }
    if (ratio !== undefined) invalid()
    if (musePresets.includes(body.image_size)) return
    const {width,height} = body.image_size || {}
    if (![width,height].every(v=>Number.isSafeInteger(v) && v>0)) invalid()
    const w = Math.ceil(width/16)*16, h = Math.ceil(height/16)*16
    if (w*h < 262144 || w*h > 4608000 || Math.max(w,h)>4*Math.min(w,h)) invalid()
  }
  if (provider === 'replicate' && model === 'prunaai/p-image-2') {
    if (ratio === 'custom') {
      const {width,height} = body
      if (body.megapixels !== undefined || ![width,height].every(v=>Number.isInteger(v) && v>=256 && v<=3584 && v%32===0) || width*height>4403200) invalid()
    } else {
      if (body.width !== undefined || body.height !== undefined) invalid()
      if (ratio !== undefined && !['match_input_image','1:1','16:9','9:16','4:3','3:4','3:2','2:3'].includes(ratio)) invalid()
      if (body.megapixels !== undefined && ![0.25,0.5,1,2,4,8].includes(body.megapixels)) invalid()
    }
  }
  if (provider === 'ideogram' && ['gpt-image-2-6-flare','gpt-image-2-6-sunburst'].includes(model)) {
    if (body.resolution !== undefined) {
      if (ratio !== undefined) invalid()
      const [w,h] = dimensions(body.resolution)
      if (w%16 || h%16 || Math.max(w,h)>3840 || w*h<655360 || w*h>8294400 || Math.max(w,h)>3*Math.min(w,h)) invalid()
    } else if (ratio !== undefined && ratio !== 'auto') checkRatio(ratio,3)
  }
  if (provider === 'minimax' && ['MiniMax-H3-Image','MiniMax-H3-Image-Highspeed'].includes(model)) {
    if (body.size !== undefined) {
      if (ratio !== undefined || body.area !== undefined) invalid()
      const [w,h] = dimensions(body.size)
      if (w*h<655360 || w*h>20000000 || Math.max(w,h)>3*Math.min(w,h)) invalid()
    } else {
      if (ratio !== undefined && ratio !== 'auto') checkRatio(ratio,3)
      if (body.area !== undefined && !['1K','2K','4K'].includes(body.area)) invalid()
    }
  }
  if (provider === 'tokenhub' && model === 'hy-image-v3.5' && (body.size !== undefined || ratio !== undefined || body.resolution !== undefined)) invalid()
}
