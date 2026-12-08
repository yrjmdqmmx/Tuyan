import {IMAGE_LIBRARY_MAX_BYTES} from '../../../../packages/api/src/image-library.mjs';
import {isAssetRef,readWorkspaceAsset,workspaceAssets} from './workspaceAssets.js';

// Local results are stored by reference; display copies carry it as `assetRef`.
export const localAssetRef=version=>version?.assetRef||(isAssetRef(version?.url)?version.url:'');

// Persist actual bytes before a remote/signed result URL expires. No redirects
// with credentials, and no generated result can become an original attachment.
export async function workspaceVersionDataUrl(version,base,userId){
 if(version.resultId)return workspaceAccountResultDataUrl(version.resultId,version.format,base,userId);
 if(version.history?.source!=='production'){const ref=localAssetRef(version);return ref?workspaceAssets().dataUrl(ref):workspaceResultDataUrl(version.url,version.format,base);}
 const {jobId,index}=version.history;
 const res=await fetch(base.replace(/\/$/,'')+'/api/workspace/history/'+encodeURIComponent(jobId)+'/results/'+index,{credentials:'include',cache:'no-store',headers:{'X-Workspace-Account':userId},signal:AbortSignal.timeout(45000)});
 const data=await res.json();if(!res.ok)throw Error(data.error||'历史结果读取失败');
 if(data.format!==version.format || typeof data.base64!=='string')throw Error('历史结果格式与版本不一致');
 return `data:image/${data.format==='svg'?'svg+xml':'png'};base64,${data.base64}`;
}
// Bytes of a selected version for editing or refinement. Stored results never
// touch the network; account results fall back to the server copy.
export async function workspaceVersionBlob(version,base,userId){
 const ref=localAssetRef(version);
 if(ref){try{return await readWorkspaceAsset(ref);}catch(error){if(!version.resultId)throw error;return readWorkspaceAsset(await workspaceAccountResultDataUrl(version.resultId,version.format,base,userId));}}
 const url=version.history?.source==='production'?await workspaceVersionDataUrl(version,base,userId):version.url;
 const res=await fetch(url,{credentials:url.startsWith(base)?'include':'omit'});
 if(!res.ok)throw Error('所选版本无法读取，未开始修改。');
 return res.blob();
}
export async function workspaceResultDataUrl(url,format,base){
 if(url.startsWith('data:'))return url;
 const target=new URL(url,base);if(!['http:','https:'].includes(target.protocol))throw Error('返回的结果地址格式无效');
 const res=await fetch(target.href,{credentials:target.origin===new URL(base).origin?'include':'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error('结果读取失败，执行记录已保留，可重新读取。');
 if(Number(res.headers.get('content-length'))>10_000_000)throw Error('结果超过当前 10 MB 保存上限');
 const reader=res.body.getReader(),chunks=[];let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>10_000_000){await reader.cancel();throw Error('结果超过当前 10 MB 保存上限');}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 if(format==='png'&&!([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)))throw Error('返回的图片不是 PNG，未错误标记格式或覆盖已有版本。');
 if(format==='svg'&&!/<svg[\s/>]/i.test(new TextDecoder().decode(bytes)))throw Error('返回的文件不是 SVG');
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return `data:image/${format==='svg'?'svg+xml':'png'};base64,${btoa(binary)}`;
}

// Saved account results are read through the server on every download. A local
// data URL is not evidence that an expired or recycled object is still saved.
export async function workspaceAccountResultDataUrl(resultId,format,base,userId){
 const res=await fetch(base.replace(/\/$/,'')+'/api/workspace/results/'+encodeURIComponent(resultId),{credentials:'include',cache:'no-store',headers:{'X-Workspace-Account':userId},signal:AbortSignal.timeout(45000)});
 const data=await res.json();if(!res.ok)throw Error(data.error||'已保存图片读取失败');
 if(data.format!==format||typeof data.base64!=='string'||data.base64.length>Math.ceil(IMAGE_LIBRARY_MAX_BYTES/3)*4)throw Error('已保存图片格式或大小无效');
 return `data:image/${format==='svg'?'svg+xml':'png'};base64,${data.base64}`;
}
