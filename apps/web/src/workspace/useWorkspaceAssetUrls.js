import { useEffect, useMemo, useRef, useState } from 'react';
import { assetRefsOf, isAssetRef, mapVersionUrls, workspaceAssets } from './workspaceAssets.js';

const MISSING = '此结果的本机副本不可用，可重新同步或下载已保存版本。';

// Display projection only: stored references become object URLs for <img>.
// `assetRef` keeps the original reference for reads that need the bytes.
// URLs are revoked once no rendered version uses them, and on unmount.
export default function useWorkspaceAssetUrls(state, assets = workspaceAssets()) {
  const urls = useRef(new Map()), missing = useRef(new Set()), loading = useRef(new Set()), mounted = useRef(true);
  const [revision, setRevision] = useState(0);
  const refs = useMemo(() => assetRefsOf(state), [state]);
  const projected = useMemo(() => {
    if (!refs.size) return state;
    return mapVersionUrls(state, version => {
      if (!isAssetRef(version.url)) return null;
      const ref = version.url;
      let url = urls.current.get(ref);
      // Blobs already in memory (just written or read) render without a frame of delay.
      if (!url && !missing.current.has(ref)) {
        const blob = assets.cached?.(ref);
        if (blob) { url = URL.createObjectURL(blob); urls.current.set(ref, url); }
      }
      if (url) return { ...version, url, assetRef: ref };
      if (missing.current.has(ref)) return { ...version, url: '', assetRef: ref, loadError: version.loadError || MISSING };
      return { ...version, url: '', assetRef: ref };
    });
  }, [state, refs, assets, revision]);
  useEffect(() => {
    for (const [ref, url] of urls.current) if (!refs.has(ref)) { URL.revokeObjectURL(url); urls.current.delete(ref); }
    for (const ref of missing.current) if (!refs.has(ref)) missing.current.delete(ref);
    const pending = [...refs].filter(ref => !urls.current.has(ref) && !missing.current.has(ref) && !loading.current.has(ref));
    for (const ref of pending) {
      loading.current.add(ref);
      assets.blob(ref).then(blob => {
        if (mounted.current && !urls.current.has(ref)) urls.current.set(ref, URL.createObjectURL(blob));
      }, () => { missing.current.add(ref); }).finally(() => {
        loading.current.delete(ref);
        if (mounted.current) setRevision(n => n + 1);
      });
    }
  }, [refs, assets]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; for (const url of urls.current.values()) URL.revokeObjectURL(url); urls.current.clear(); };
  }, []);
  return projected;
}
