import { useEffect, useState } from 'react';
import { media as layout } from '../../../../packages/design-tokens/src/index.ts';

export default function useCompactLayout() {
  const [compact, setCompact] = useState(() => Boolean(window.matchMedia?.(layout.compact).matches));
  useEffect(() => {
    const media = window.matchMedia?.(layout.compact);
    const update = () => setCompact(Boolean(media?.matches));
    update();
    media?.addEventListener('change', update);
    return () => media?.removeEventListener('change', update);
  }, []);
  return compact;
}
