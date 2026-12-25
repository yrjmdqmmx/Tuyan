import { ui } from '../lib/siteText.js';
import {IMAGE_LIBRARY_MAX_BYTES} from '../../../../packages/api/src/image-library.mjs';
import {bytesToBase64,isAssetRef,readWorkspaceAsset,workspaceAssets} from './workspaceAssets.js';
import {readAccountResult,readResultBody,resultMime} from './resultTransfer.js';

// Local results are stored by reference; display copies carry it as `assetRef`.
export const localAssetRef=version=>version?.assetRef||(isAssetRef(version?.url)?version.url:'');

// Persist actual bytes before a remote/signed result URL expires. No redirects
// with credentials, and no generated result can become an original attachment.
export async function workspaceVersionDataUrl(version,base,userId){
 if(version.resultId)return workspaceAccountResultDataUrl(version.resultId,version.format,base,userId);
 if(version.history?.source!=='production'){const ref=localAssetRef(version);return ref?workspaceAssets().dataUrl(ref):workspaceResultDataUrl(version.url,version.format,base);}
 const {jobId,index}=version.history;
 const res=await fetch(base.replace(/\/$/,'')+'/api/workspace/history/'+encodeURIComponent(jobId)+'/results/'+index,{credentials:'include',cache:'no-store',headers:{'X-Workspace-Account':userId},signal:AbortSignal.timeout(45000)});
 const data=await res.json();if(!res.ok)throw Error(data.error||ui('历史结果读取失败'));
 if(data.format!==version.format || typeof data.base64!=='string')throw Error(ui('历史结果格式与版本不一致'));
 return `data:image/${data.format==='svg'?'svg+xml':'png'};base64,${data.base64}`;
}
// Bytes of a selected version for editing or refinement. Stored results never
// touch the network; account results fall back to the server copy.
export async function workspaceVersionBlob(version,base,userId){
 const ref=localAssetRef(version);
 if(ref){try{return await readWorkspaceAsset(ref);}catch(error){if(!version.resultId)throw error;return workspaceAccountResultBlob(version.resultId,version.format,base,userId);}}
 const url=version.history?.source==='production'?await workspaceVersionDataUrl(version,base,userId):version.url;
 const res=await fetch(url,{credentials:url.startsWith(base)?'include':'omit'});
 if(!res.ok)throw Error(ui('所选版本无法读取，未开始修改。'));
 return res.blob();
}
export async function workspaceResultDataUrl(url,format,base){
 if(url.startsWith('data:'))return url;
 const target=new URL(url,base);if(!['http:','https:'].includes(target.protocol))throw Error(ui('返回的结果地址格式无效'));
 const res=await fetch(target.href,{credentials:target.origin===new URL(base).origin?'include':'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error(ui('结果读取失败，执行记录已保留，可重新读取。'));
 const bytes=await readResultBody(res,format);
 return `data:${resultMime(format)};base64,${bytesToBase64(bytes)}`;
}

// Saved account results are read through the server on every download. A local
// data URL is not evidence that an expired or recycled object is still saved.
// A signed URL answer is read as raw bytes (no base64 JSON); inline and older
// answers keep the original checks. Both accept the image library's size cap.
const INVALID_SAVED=ui('已保存图片格式或大小无效');
async function accountResult(resultId,format,base,userId){
 const endpoint=base.replace(/\/$/,'')+'/api/workspace/results/'+encodeURIComponent(resultId);
 const data=await readAccountResult(async query=>{
  const res=await fetch(endpoint+query,{credentials:'include',cache:'no-store',headers:{'X-Workspace-Account':userId},signal:AbortSignal.timeout(45000)});
  const value=await res.json();if(!res.ok)throw Error(value.error||ui('已保存图片读取失败'));
  if(value.format!==format)throw Error(INVALID_SAVED);
  return value;
 },{maxBytes:IMAGE_LIBRARY_MAX_BYTES,messages:{tooLarge:INVALID_SAVED,notPng:INVALID_SAVED,notSvg:INVALID_SAVED}});
 if(data.bytes)return {bytes:/** @type {Uint8Array<ArrayBuffer>} */ (data.bytes)};
 if(data.format!==format||typeof data.base64!=='string'||data.base64.length>Math.ceil(IMAGE_LIBRARY_MAX_BYTES/3)*4)throw Error(INVALID_SAVED);
 return {base64:/** @type {string} */ (data.base64)};
}
export async function workspaceAccountResultDataUrl(resultId,format,base,userId){
 const result=await accountResult(resultId,format,base,userId);
 return `data:image/${format==='svg'?'svg+xml':'png'};base64,${result.bytes?bytesToBase64(result.bytes):result.base64}`;
}
export async function workspaceAccountResultBlob(resultId,format,base,userId){
 const result=await accountResult(resultId,format,base,userId);
 return result.bytes?new Blob([result.bytes],{type:resultMime(format)}):readWorkspaceAsset(`data:image/${format==='svg'?'svg+xml':'png'};base64,${result.base64}`);
}
