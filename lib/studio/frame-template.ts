import { editorAvatarGeometry, FRAME_CANVAS_SIZE } from '@/lib/studio/frame-document'
/** Reference guides are a separate downloadable artifact, never part of an artwork export. */
export async function downloadFrameTemplate(reference: boolean) {
  const c=document.createElement('canvas');c.width=c.height=FRAME_CANVAS_SIZE
  const ctx=c.getContext('2d');if(!ctx)throw new Error('CANVAS_UNAVAILABLE')
  if(reference){
    const avatar=editorAvatarGeometry(),centerX=avatar.avatarLeft+avatar.avatarSize/2,centerY=avatar.avatarTop+avatar.avatarSize/2
    ctx.strokeStyle='#3872a8';ctx.lineWidth=2;ctx.setLineDash([10,8]);ctx.beginPath();ctx.arc(centerX,centerY,avatar.avatarSize/2,0,Math.PI*2);ctx.stroke()
    ctx.setLineDash([]);ctx.strokeStyle='#b19155';ctx.strokeRect(1,1,1022,1022);ctx.beginPath();ctx.moveTo(centerX,0);ctx.lineTo(centerX,1024);ctx.moveTo(0,centerY);ctx.lineTo(1024,centerY);ctx.stroke()
    ctx.fillStyle='#20496f';ctx.font='24px sans-serif';ctx.fillText('1024 × 1024 · center (512,512)',28,42);ctx.fillText('Avatar diameter: 819.2 · frameScale: 1',28,78);ctx.fillText('Decorations: anywhere within the gold canvas boundary',28,986)
  }
  const blob=await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('TEMPLATE_EXPORT_FAILED')),'image/png'))
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=reference?'avatar-frame-reference-1024.png':'avatar-frame-transparent-1024.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
