import {journalDraft,listSvgDrafts,readSvgDraft,retireSvgDraft,saveSvgDraft,svgDraftKey} from './svgDrafts.js';

// These are recoverable files, not task autosaves. Multiple paid runs (or tabs)
// against the same PNG must never overwrite one another.
export async function latestCanvasDraft({base,userId,taskId,candidateId}){
  const rows=await listSvgDrafts(base,userId,{taskId});
  const row=rows.find(r=>r.candidateId===candidateId);
  return row&&readSvgDraft(row.key);
}
export function canvasBackup({base,userId,taskId,candidateId},warn,previous){
  const writer=crypto.randomUUID(),key=svgDraftKey(base,userId,taskId,candidateId+':'+writer);
  let latest=null,queue=Promise.resolve();
  function write(value){
    if(value.svg&&value.svg===(latest||previous)?.svg)return;
    const draft={key,writer,taskId,candidateId,revision:(latest?.revision||0)+1,baseRevision:0,updatedAt:Date.now(),...value};
    latest=draft;
    // Journal synchronously, even before the editor chunk and bitmap
    // conversions finish. Quota failures fall back to IndexedDB.
    const journaled=journalDraft(draft);
    queue=queue.then(()=>saveSvgDraft(draft)).catch(()=>{
      if(!journaled&&latest===draft)warn('本机恢复草稿未能写入，请在关闭前保存到工作区或导出当前稿。');
    });
  }
  async function retire(svg){
    await queue;
    if(latest&&latest.svg!==svg)return;
    // Each delete checks the exact writer, revision and bytes; a late save
    // must never clear another tab's edits or another paid result.
    for(const draft of [latest,previous])if(draft)await retireSvgDraft(draft.key,draft).catch(()=>{});
  }
  return {write,retire};
}
