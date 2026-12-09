interface ImageBucket {
  supportsSignedDownloads?: boolean
  getDownloadUrl(key: string, expires: number, options?: { process?: string }): Promise<string>
}

const webpThumbnail = 'image/resize,w_640,limit_1/format,webp/quality,q_80'

function thumbnailProcess(key: string, format: string) {
  if (/^(?:0|false|off|no)$/i.test(process.env.OSS_IMAGE_PROCESS_ENABLED?.trim() || '')) return
  const extension = key.split('/').at(-1)?.split('.').at(-1)?.toLowerCase()
  const type = typeof format === 'string' ? format.toLowerCase().split(';')[0]?.trim().replace(/^image\//, '') : ''
  if (extension === 'svg' || extension === 'svgz') return
  if (['png', 'jpeg', 'jpg', 'webp'].includes(type || extension || '')) return webpThumbnail
}

export async function signedImageUrls(bucket: ImageBucket, key: string, expires: number, format = '') {
  const thumbnail = bucket.supportsSignedDownloads && thumbnailProcess(key, format)
  const [url, thumbUrl] = await Promise.all([
    bucket.getDownloadUrl(key, expires),
    thumbnail ? bucket.getDownloadUrl(key, expires, { process: thumbnail }).catch(() => undefined) : undefined,
  ])
  return { url, ...(thumbUrl ? { thumbUrl } : {}) }
}
