import {parseSvg} from '../lib/svgDocument.js';

export async function exportPng(source) {
  const {root,box} = parseSvg(source,{assignIds:false});
  const scale = 4096/Math.max(box[2],box[3]);
  const canvas = document.createElement('canvas');
  canvas.width=Math.round(box[2]*scale);
  canvas.height=Math.round(box[3]*scale);
  // Give the decoder the target pixel dimensions before rasterization.
  root.setAttribute('width',canvas.width);
  root.setAttribute('height',canvas.height);
  const url = URL.createObjectURL(new Blob([new window.XMLSerializer().serializeToString(root)],{type:'image/svg+xml;charset=utf-8'}));
  try {
    const image = new Image();
    image.src=url;
    await image.decode();
    canvas.getContext('2d').drawImage(image,0,0);
    const png = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!png) throw Error('PNG 导出失败');
    const link=document.createElement('a');
    link.href=URL.createObjectURL(png);
    link.download='Tuyan-infographic.png';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  } finally { URL.revokeObjectURL(url); }
}
