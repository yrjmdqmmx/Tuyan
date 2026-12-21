import {channelImageDefault} from '../lib/aspectRatios.js';

// Match the server's omitted-resolution default without sending an explicit
// "auto" (which is a distinct, model-specific native size).
export function workspaceImageResolution(capabilities, requested, editing = false, route) {
  if (requested) return requested;
  const sizes = (editing ? capabilities?.refineResolutions : capabilities?.resolutions) || [];
  const preferred = channelImageDefault(route?.accessProvider, route?.modelId) ?? (editing ? '2K' : '1K');
  return sizes.includes(preferred) ? preferred : sizes[0] || preferred;
}
