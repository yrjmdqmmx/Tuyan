// A missing receipt keeps the reservation open for reconciliation.
import {PLUS_MODEL_POOL} from './plus.mjs';
const count=n=>Number.isSafeInteger(n)&&n>=0;
export function plusImagePixels(size) {
  const match=typeof size==='string' && /^([1-9]\d*)[x*]([1-9]\d*)$/.exec(size);
  const pixels=match && Number(match[1])*Number(match[2]);
  return Number.isSafeInteger(pixels)&&pixels>0 ? pixels : null;
}
export function seedreamOutputUnit(pixels) {
  if(pixels<=2601123)return 'seedream_output_std';
  if(pixels<=4624220)return 'seedream_output_hd';
  return 'seedream_output_uhd';
}
export function plusProviderUsage(row){
  const unknown={state:'unknown',modelId:row?.model};
  if(typeof row?.provider!=='string'||typeof row.model!=='string'||typeof row.requestId!=='string'||!row.requestId.trim()||
      typeof row.workflowStepId!=='string'||!row.workflowStepId.trim()||!row.usage)return unknown;
  const modelKey=row.provider+':'+row.model, u=row.usage, items=[];
  if(Object.hasOwn(PLUS_MODEL_POOL.text,modelKey)||modelKey==='bailian:qwen3.8-max-0902'){
    // The retired v1 default remains readable for outstanding operations.
    const cached=u.prompt_tokens_details?.cached_tokens;
    if(!count(u.prompt_tokens)||!count(u.completion_tokens)||!count(cached)||cached>u.prompt_tokens)return unknown;
    items.push({unit:'input_non_cached',quantity:u.prompt_tokens-cached},{unit:'input_cached',quantity:cached},{unit:'output_total',quantity:u.completion_tokens});
  }else switch(PLUS_MODEL_POOL.image[modelKey]?.billingKind){
    case 'bailian_qima':
      if(!count(u.input_image_count)||!count(u.output_image_count)||!['qima_input_1k','qima_input_2k'].includes(u.input_image_type)||!['qima_output_1k','qima_output_2k'].includes(u.output_image_type))return unknown;
      items.push({unit:u.input_image_type,quantity:u.input_image_count},{unit:u.output_image_type,quantity:u.output_image_count});
      break;
    case 'bailian_charged_images': {
      const quantity=u.output_image_count ?? u.image_count;
      if(!count(quantity)||quantity<1)return unknown;
      items.push({unit:'charged_images',quantity});
      break;
    }
    case 'ark_seedream_55': {
      const pixels=plusImagePixels(row.size);
      if(!pixels||!count(u.generated_images)||u.generated_images<1||!count(row.inputImageCount))return unknown;
      items.push({unit:'seedream_input_image',quantity:row.inputImageCount},{unit:seedreamOutputUnit(pixels),quantity:u.generated_images});
      break;
    }
    default: return unknown;
  }
  return {state:'confirmed',evidence:'provider_usage',receiptId:row.provider+':'+row.requestId,workflowStepId:row.workflowStepId,modelKey,modelId:row.model,items};
}
export const plusBailianUsage=plusProviderUsage;
