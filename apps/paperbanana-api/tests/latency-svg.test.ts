import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { closeSvgReviewPool, renderSvgForReview } from '../src/svg-review.js'
import { normalizeSvg } from '../src/svg-normalize.js'

const svg = (body:string) => '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">'+body+'</svg>'
const leaf = '<rect width="120" height="80" opacity="1" fill="#104488" stroke="none"/>'

test('lossless normalization requires one explicit solid paint, no CSS, inheritance, or references', async()=>{
  const source=svg('<defs/><clipPath id="gone"/><mask></mask><filter id="unused"/> '+leaf)
  assert.equal(normalizeSvg(source),svg(' '+leaf.replace('opacity','fill-opacity')))
  const stroke='<line x1="5" y1="20" x2="25" y2="20" stroke="#000" fill="none" opacity="0"/>'
  assert.equal(normalizeSvg(svg(stroke)),svg(stroke.replace('opacity','stroke-opacity')))
  for(const item of [
    '<filter id="keep"/><g filter="url(#keep)"/>',
    '<clipPath id="stay"/><path clip-path="url(#stay)"/>',
    '<mask id="m"/><rect mask="url(#m)"/>',
    '<g fill-opacity=".2">'+leaf+'</g>', '<style>rect { fill: red }</style>'+leaf,
    leaf.replace('none','#521'),leaf.replace('opacity','stroke-opacity="1" opacity'),
    leaf.replace('opacity','fill-opacity="1" opacity'),leaf.replace('opacity','marker-end="url(#m)" opacity'),
    leaf.replace('opacity="1"','opacity="0.1"'),
    '<circle cx="30" cy="20" r="15" opacity=".5" fill="#224499" stroke="none"/>',
    '<defs><rect width="30"/></defs>', '<g opacity="0.5">'+leaf.replace('opacity="1"','')+'</g>',
  ]) assert.equal(normalizeSvg(svg(item)),svg(item))
  try {
    for (const item of [leaf,stroke]) {
      const raw=await renderSvgForReview(svg(item))
      assert.equal((await renderSvgForReview(normalizeSvg(svg(item)))).pngHash,raw.pngHash)
    }
  } finally {await closeSvgReviewPool()}
})

test('unsafe attributes and tags survive normalization for mandatory rejection',async()=>{
  try {
    for(const attack of ['<script>alert(1)</script>', '<foreignObject/>','<image href="data:image/png;base64,AA"/>',
      '<defs onclick="alert(1)"/>','<filter onload="x"/>','<path fill="url(https://example.org/a)"/>',
      '<path fill="url(data:text/html,a)"/>','<use href="javascript:abc"/>','<use href="http://example.org/"/>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///invalid">]>']){
      const normalized=normalizeSvg(svg('<defs/>'+attack))
      assert.ok(normalized.includes(attack))
      await assert.rejects(renderSvgForReview(normalized),/SVG_REVIEW_/)
    }
  }finally{await closeSvgReviewPool()}
})

test('cold and warm Resvg jobs preserve exact pixels, fonts and marker evidence, including after close',async()=>{
  const source=svg('<title>Study</title><defs><marker id="tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z"/></marker></defs><path d="M20 30L300 30" stroke="black" stroke-width="4" marker-end="url(#tip)"/><text x="24" y="100" font-size="28">科研 α₂</text>')
  const measure=async()=>{
    const start=performance.now()
    const result=await renderSvgForReview(source,{localQualityChecks:true})
    return {ms:performance.now()-start,result}
  }
  try{
    const cold=await measure()
    assert.equal(cold.result.localQuality?.declared,1)
    const times=[]
    for(let i=0;i<5;i++){
      const warm=await measure()
      times.push(warm.ms)
      assert.deepEqual(warm.result,cold.result)
    }
    console.log('Resvg cold %s ms, warm median of 5 %s ms',cold.ms.toFixed(1),times.sort((a,b)=>a-b)[2].toFixed(1))
    await closeSvgReviewPool()
    assert.deepEqual((await measure()).result,cold.result)
  }finally{await closeSvgReviewPool()}
})

test('a crashing renderer fails only its job and its replacement serves the queue',async()=>{
  const cwd=process.cwd(), root=await mkdtemp(path.join(tmpdir(),'svg-pool-'))
  try{
    await mkdir(path.join(root,'assets/svg-review'),{recursive:true})
    await writeFile(path.join(root,'assets/svg-review/renderer-worker.cjs'),[
      "const {parentPort,threadId}=require('node:worker_threads')",
      "parentPort.on('message',({svg})=>{",
      " if(svg==='crash') process.exit(7)",
      " if(svg==='throw') throw new Error('fixture crash')",
      " setTimeout(()=>parentPort.postMessage({ok:true,width:1,height:1,renderer:String(threadId),png:Buffer.from([137,80,78,71,13,10,26,10])}),svg==='slow'?120:2)",
      "})",
    ].join('\n'))
    process.chdir(root)
    for(const input of ['crash','throw']){
      const [failed,slow,next]=await Promise.allSettled([input,'slow','next'].map(value=>renderSvgForReview(value)))
      assert.equal(failed.status,'rejected')
      assert.equal(slow.status,'fulfilled')
      assert.equal(next.status,'fulfilled')
      assert.notEqual(slow.value.renderer,next.value.renderer)
    }
  }finally{
    await closeSvgReviewPool()
    process.chdir(cwd)
    await rm(root,{recursive:true,force:true})
  }
})
