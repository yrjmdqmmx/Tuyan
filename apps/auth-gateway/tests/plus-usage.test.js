import test from 'node:test';
import assert from 'node:assert/strict';
import {plusBailianUsage,plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs';
const row={provider:'bailian',model:'qwen3.8-flash',requestId:'fixture-request',workflowStepId:'fixture-step'};
test('text usage subtracts cached input and includes reasoning exactly once',()=>{
 const parsed=plusBailianUsage({...row,usage:{prompt_tokens:1000,prompt_tokens_details:{cached_tokens:200},completion_tokens:400,completion_tokens_details:{reasoning_tokens:300}}});
 assert.deepEqual(parsed.items,[{unit:'input_non_cached',quantity:800},{unit:'input_cached',quantity:200},{unit:'output_total',quantity:400}]);
 assert.deepEqual(plusBailianUsage({...row,usage:{prompt_tokens:1000,completion_tokens:400}}).items.map(i=>i.quantity),[1000,0,400]);
 for(const cached_tokens of [-1,1001,1.2,null])assert.equal(plusBailianUsage({...row,usage:{prompt_tokens:1000,completion_tokens:400,prompt_tokens_details:{cached_tokens}}}).state,'unknown');
});
test('image input and output use the returned billing tier, not a UI resolution guess',()=>{
 const parsed=plusBailianUsage({...row,model:'qwen-image-3.0-pro',usage:{input_image_count:1,input_image_type:'qima_input_2k',output_image_count:1,output_image_type:'qima_output_2k'}});
 assert.deepEqual(parsed.items,[{unit:'qima_input_2k',quantity:1},{unit:'qima_output_2k',quantity:1}]);
 assert.equal(plusBailianUsage({...row,model:'qwen-image-3.0-pro',usage:{}}).state,'unknown');
});

test('Ark chat counts omitted cache as zero and never counts reasoning twice',()=>{
 for(const model of ['kimi-k3-2-flash-261221','doubao-seed-2-2-turbo-261215']){
  const read=prompt_tokens_details=>plusProviderUsage({...row,provider:'ark',model,usage:{
    prompt_tokens:100,prompt_tokens_details,completion_tokens:30,completion_tokens_details:{reasoning_tokens:12}}});
  assert.deepEqual(read().items.map(i=>i.quantity),[100,0,30]);
  assert.deepEqual(read({cached_tokens:5}).items.map(i=>i.quantity),[95,5,30]);
  for(const cached_tokens of [-1,101,1.2,null])assert.equal(read({cached_tokens}).state,'unknown');
 }
});
