import {journalDraft,readSvgDraft,saveSvgDraft,retireSvgDraft} from '../lib/svgDrafts.js';

// Every change journals immediately and queues a durable recovery draft.
// Publish the first version promptly (including the first blank-canvas save),
// then collect short pauses into a single immutable milestone. Explicit flush,
// task switch and close always bypass these timers.
export const SVG_FIRST_SAVE_MS=900;
export const SVG_MILESTONE_IDLE_MS=15000;
export const SVG_MILESTONE_MAX_MS=60000;
export class SvgTaskAutosave {
  constructor({key,taskId,versionId,svg,saved,onSave,onChange,delay=SVG_FIRST_SAVE_MS,milestoneDelay=SVG_MILESTONE_IDLE_MS,maxDelay=SVG_MILESTONE_MAX_MS}) {
    this.key=key;this.taskId=taskId;this.parentId=versionId||null;
    this.svg=svg;this.committed=svg;this.geometry=false;
    this.onSave=onSave;this.onChange=onChange;
    this.delay=delay;this.milestoneDelay=milestoneDelay;this.maxDelay=maxDelay;
    this.hasMilestone=false;this.dirtySince=null;this.savedRevision=0;
    this.candidateId=saved?.candidateId||versionId||'blank';
    this.meta={writer:crypto.randomUUID(),baseRevision:saved?.revision||0,revision:saved?.revision||0};
    this.queue=Promise.resolve();this.pending=null;this.inFlight=null;this.error='';this.closed=false;this.paused=false;
  }
  get draftSaved(){return this.savedRevision===this.meta.revision&&this.savedRevision>0&&!this.error;}
  get dirty(){return this.svg!==this.committed || !!this.pending;}
  emit(){this.onChange?.();}
  write() {
    const draft={...this.meta,revision:++this.meta.revision,key:this.key,taskId:this.taskId,candidateId:this.candidateId,svg:this.svg,updatedAt:Date.now(),geometryAcknowledged:!!this.geometry,manual:true,autoSave:true,baseVersionId:this.parentId||'blank',resumeVersionId:this.pending?.versionId||this.parentId||'blank'};
    journalDraft(draft);
    this.queue=this.queue.catch(()=>{}).then(()=>saveSvgDraft(draft));
    this.queue.then(()=>{
      if(this.meta.revision===draft.revision&&this.key===draft.key){this.savedRevision=draft.revision;this.emit();}
    },error=>{this.error=error.message;this.emit();});
  }
  preserveBackup() {
    const scope=JSON.parse(this.key);
    this.key=JSON.stringify([...scope.slice(0,3),`${scope[3]}:edit:${this.meta.writer}`]);
    this.meta={writer:this.meta.writer,baseRevision:0,revision:0};
    this.hasUnrestoredBackup=false;
  }
  change(svg) {
    if(svg===this.svg)return;
    this.svg=svg;this.error='';
    this.dirtySince=this.dirty?this.dirtySince??Date.now():null;
    this.write();this.schedule();this.emit();
  }
  schedule(retryDelay) {
    clearTimeout(this.timer);
    if(this.closed||this.paused||!this.dirty||this.inFlight)return;
    const idle=this.hasMilestone?this.milestoneDelay:this.delay;
    const remaining=this.maxDelay-(Date.now()-(this.dirtySince??Date.now()));
    const delay=retryDelay??Math.max(0,Math.min(idle,remaining));
    this.timer=setTimeout(()=>void this.flush(),delay);
  }
  pause(value){this.paused=value;if(value)clearTimeout(this.timer);else this.schedule();}
  flush() {
    clearTimeout(this.timer);
    if(this.inFlight)return this.inFlight;
    if(!this.dirty||this.paused)return Promise.resolve();
    if(!this.pending)this.dirtySince=null;
    this.pending ||= {svg:this.svg,versionId:crypto.randomUUID(),runId:crypto.randomUUID(),parentId:this.parentId};
    // This pointer allows recovery after a task version commits but before the
    // editor can retire its journal (including closing the tab during a save).
    this.followVersionId=this.pending.versionId;this.error='';this.write();
    this.inFlight=this.commit().finally(()=>{
      this.inFlight=null;this.emit();
      if(this.dirty&&!this.error){if(this.closed)void this.flush();else this.schedule();}
      else if(this.error)this.schedule(5000);
    });
    this.emit();return this.inFlight;
  }
  async commit() {
    try {
      const pending=this.pending;
      await this.queue;
      const stored=await readSvgDraft(this.key);
      const committed=stored?.writer===this.meta.writer&&stored.svg===pending.svg?stored:null;
      await this.onSave(pending.svg,{versionId:pending.versionId,runId:pending.runId,parentId:pending.parentId});
      this.parentId=pending.versionId;this.committed=pending.svg;this.pending=null;this.hasMilestone=true;
      // Edits made during the request are kept and saved in the next batch.
      if(this.svg!==this.committed)this.write();
      if(committed)await retireSvgDraft(this.key,committed).catch(()=>{});
      this.error='';
    }catch(error){this.error=error.message;}
  }
  close(){this.closed=true;clearTimeout(this.timer);void this.flush();}
}
