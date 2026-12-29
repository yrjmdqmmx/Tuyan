import type { Sharp } from 'sharp'
export function markSvg(svg:string,id:string,explicit?:boolean):string
export function markRaster(bytes:Buffer,id:string):Buffer
export function marks(bytes:Buffer):Buffer[]
export function withAigcXmp(pipeline:Sharp,bytes:Buffer):Sharp
