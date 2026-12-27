import { randomUUID } from 'node:crypto';
import { requireScreen } from '../../../packages/api/src/plus-creem.mjs';

export { createCreemModerator } from '../../../packages/api/src/plus-creem.mjs';

const fallback = {
  createJob: 'Generate a scientific figure from the selected template or uploaded materials.',
  refineImage: 'Edit or upscale the uploaded scientific image while preserving its content.',
  patchSvgElements: 'Edit the selected elements of an uploaded vector diagram.',
  decomposeImageLayers: 'Separate the uploaded scientific image into editable layers.',
  optimizeInputs: 'Optimize the drawing instructions from the supplied materials.',
  providerResume: 'Resume the original scientific figure generation from its saved checkpoint.',
  tokenDanceResume: 'Resume the original scientific figure generation from its saved checkpoint.',
  evaluateJob: 'Evaluate the generated scientific figure.',
  providerAccountCatalog: 'A single black dot on a white background.',
};

// Explicit text fields only. Never serialize keys, routing, image bytes or the entire workspace.
export function generationPrompt(body) {
  const {action, inputs, refineInputs} = body;
  const fields = [body.requirements, body.methodContent, body.editInstruction, body.instruction, body.prompt,
    body.caption, body.negativePrompt, body.negative_prompt, inputs?.methodContent, inputs?.editInstruction,
    inputs?.caption, inputs?.negativePrompt, refineInputs?.structured?.object, refineInputs?.structured?.attributes,
    refineInputs?.structured?.relationship, refineInputs?.structured?.preserve];
  if (Array.isArray(refineInputs?.references)) fields.push(...refineInputs.references.map(ref => ref?.note));
  if (Array.isArray(body.sourceMaterials)) fields.push(...body.sourceMaterials.map(source => source?.text));
  if (Array.isArray(body.neighborSummaries)) fields.push(...body.neighborSummaries.map(item => item?.text));
  const text = [...new Set(fields.filter(value => typeof value === 'string' && value.trim()))].join('\n');
  return text || fallback[action];
}

// Normalize before both quote signing and verification so the actual managed
// request cannot diverge from the fallback instruction that was screened.
export function withTemplatePrompt(workspace) {
  const body = workspace?.request;
  if (!body) return workspace;
  const edit = body.action === 'refineImage';
  if (edit ? !body.sourceImageUpload && !body.materialFiles?.length :
      body.action !== 'createJob' || !body.figureTypeId && !body.materialFiles?.length) return workspace;
  const key = edit ? 'editInstruction' : 'requirements';
  if (body[key] !== undefined && (typeof body[key] !== 'string' || body[key].trim())) return workspace;
  return {...workspace, request:{...body,[key]:fallback[body.action]}};
}

export function needsScreen(body) {
  if (!Object.hasOwn(fallback, body?.action)) return false;
  if (body.action === 'providerAccountCatalog') return body.mode !== 'catalog' && Boolean(body.probes?.length);
  return true;
}

export async function screenRequest(config, userId, body, key = randomUUID()) {
  if (config.siteEdition !== 'global' && !config.moderatePrompt) return;
  return requireScreen(config.moderatePrompt, String(userId), key, generationPrompt(body));
}
