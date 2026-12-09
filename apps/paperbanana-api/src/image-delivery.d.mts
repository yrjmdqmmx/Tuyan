export interface ImageBucket {
  supportsSignedDownloads?: boolean
  getDownloadUrl(key: string, expires: number, options?: { process?: string }): Promise<string>
}

export function signedImageUrls(
  bucket: ImageBucket,
  key: string,
  expires: number,
  format?: string,
): Promise<{ url: string; thumbUrl?: string }>
