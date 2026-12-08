const standard = 'kling/kling-v4-image-generation'
const long = 'kling/kling-v4-long-image-generation'

export function bailianKlingV4Request(model: string, prompt: string) {
  if (model !== standard && model !== long) return undefined
  const webpage = model === long
  const ascii = (prompt.match(/[\x00-\x7F]/g) || []).length
  const other = [...prompt].length - ascii
  const [asciiLimit, otherLimit] = webpage ? [166000, 71000] : [50000, 21000]
  if (!prompt.trim() || ascii * otherLimit + other * asciiLimit > asciiLimit * otherLimit) {
    throw new Error('可灵 V4 提示词为空或超过中英文混合长度限制。')
  }
  return { webpage }
}
