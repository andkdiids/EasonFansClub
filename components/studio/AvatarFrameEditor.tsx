'use client'
import { useEffect, useRef, useState } from 'react'
import { emptyFrameDocument, parseFrameDocument, renderFrameDocument, type FrameDocument, type FrameAsset, type FrameLayer } from '@/lib/studio/frame-document'
import { useFrameCloudDraft } from '@/lib/studio/use-frame-cloud-draft'
import { downloadFrameTemplate } from '@/lib/studio/frame-template'
import { SafeAvatar } from '@/components/SafeAvatar'
import { EDITOR_FRAME_PLACEMENT } from '@/lib/studio/frame-document'


export function AvatarFrameEditor({ avatarUrl,viewerUid,projectId }: { avatarUrl?: string | null;viewerUid?:number;projectId?:string }) {
  const [doc,setDoc]=useState(emptyFrameDocument),[sources,setSources]=useState<Record<string,string>>({}),[selected,setSelected]=useState(''),[message,setMessage]=useState('')
  const [exportSize,setExportSize]=useState(1024)
  const [avatar,setAvatar]=useState<string|null|undefined>(avatarUrl),[assetRevision,setAssetRevision]=useState(0),[preview,setPreview]=useState('')
  const [history,setHistory]=useState<FrameDocument[]>([]),[future,setFuture]=useState<FrameDocument[]>([])
  const canvas=useRef<HTMLCanvasElement>(null),assets=useRef(new Map<string,FrameAsset>()),pointers=useRef(new Map<number,{x:number;y:number}>()),gesture=useRef<{doc:FrameDocument;distance:number;x:number;y:number}|null>(null)
  const cloudDraft=useFrameCloudDraft({viewerUid,projectId,doc,sources,setDoc,setSources,setMessage})
  const active=doc.layers.find(l=>l.id===selected)
  useEffect(()=>{const keydown=(event:KeyboardEvent)=>{const target=event.target as HTMLElement|null;if(target?.matches('input,textarea,select,[contenteditable="true"]'))return;if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();if(event.shiftKey&&future.length){setHistory(h=>[...h,doc]);setDoc(future[0]);setFuture(f=>f.slice(1))}else if(!event.shiftKey&&history.length){setFuture(f=>[doc,...f]);setDoc(history[history.length-1]);setHistory(h=>h.slice(0,-1))}}};window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown)},[doc,history,future])
  function change(next:FrameDocument) { setHistory(h=>[...h.slice(-49),doc]);setFuture([]);setDoc(next) }
  function patch(values:Partial<FrameLayer>) { if(!active||active.locked)return;change({...doc,layers:doc.layers.map(l=>l.id===selected?{...l,...values}:l)}) }
  useEffect(()=>{const used=new Set([doc,...history,...future].flatMap(document=>document.layers.map(layer=>layer.assetId)));const entries=Object.entries(sources).filter(([id])=>used.has(id));if(entries.length!==Object.keys(sources).length)setSources(Object.fromEntries(entries))},[doc,history,future,sources])
  useEffect(()=>{let live=true;void Promise.all(Object.entries(sources).map(async([id,src])=>{const image=new Image();image.src=src;await image.decode();return [id,{image,width:image.naturalWidth,height:image.naturalHeight}] as const})).then(rows=>{if(!live)return;assets.current=new Map(rows);setAssetRevision(r=>r+1)}).catch(()=>setMessage('素材无法读取，请重新上传。'));return()=>{live=false}},[sources])
  useEffect(()=>{if(!canvas.current)return;try{renderFrameDocument(canvas.current,doc,assets.current);setPreview(canvas.current.toDataURL('image/png'))}catch{/* A newly selected image is still decoding; the source effect will redraw. */}},[doc,assetRevision])
  async function upload(file:File|undefined,kind:FrameLayer['kind']) {
    if(!file)return
    try {
      if(kind==='DECORATION'&&doc.layers.length>=256)throw Error('当前画布达到256层设备保护上限，请合并素材后继续；投稿和草稿数量不限。')
      if(file.size>2*1024*1024)throw Error('单个编辑素材不能超过2MB。')
      const bytes=new Uint8Array(await file.arrayBuffer());const png=[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)
      if(kind==='DECORATION'||doc.mode==='FREE_PNG'){
        if(!png)throw Error('自由PNG及挂件请选择真实透明PNG。')
        let alpha=bytes[25]===4||bytes[25]===6
        for(let offset=8;offset+12<=bytes.length;){const view=new DataView(bytes.buffer,bytes.byteOffset+offset,4),length=view.getUint32(0);if(offset+12+length>bytes.length)break;if(String.fromCharCode(...bytes.slice(offset+4,offset+8))==='tRNS')alpha=true;offset+=12+length}
        if(!alpha)throw Error('自由PNG及挂件需要真实Alpha透明通道。')
      }
      const src=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=reject;r.readAsDataURL(file)})
      if(Object.values(sources).reduce((n,s)=>n+s.length,0)+src.length>16000000)throw Error('当前设备草稿素材已超过16MB技术保护范围，请优化素材体积。')
      const image=new Image();image.src=src;await image.decode();if(image.naturalWidth*image.naturalHeight>40000000)throw Error('图片像素过大。')
      const id=crypto.randomUUID(),layer:FrameLayer={id,assetId:id,kind,name:file.name.slice(0,120),x:512,y:512,scale:kind==='DECORATION'?0.25:1,rotation:0,opacity:1,visible:true,locked:false}
      setSources(s=>({...s,[id]:src}));change({...doc,layers:[...doc.layers.filter(l=>kind!=='BODY'||l.kind!=='BODY'),layer]});setSelected(id);setMessage('素材已居中；最终导出边界为正方形画布。')
    }catch(e){setMessage(e instanceof Error?e.message:'上传失败')}
  }
  async function makePng(){
    const out=document.createElement('canvas');if(doc.mode==='AUTO_CROP'&&!doc.cropEnabled)throw Error('请先执行圆环裁剪再导出，或切换自由PNG。');renderFrameDocument(out,doc,assets.current,exportSize)
    let blob=await new Promise<Blob>((resolve,reject)=>out.toBlob(b=>b?resolve(b):reject(Error('PNG导出失败')),'image/png'))
    if(blob.size>2*1024*1024){const optimized=await fetch('/api/studio/avatar-frame/optimize',{method:'POST',headers:{'Content-Type':'image/png'},body:blob});if(!optimized.ok){const result=await optimized.json().catch(()=>({}));throw Error(result.message||'无损优化后仍超过2MB，请选择较低分辨率。')}blob=await optimized.blob()}return blob
  }
  async function download(){try{const blob=await makePng(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`avatar-frame-${exportSize}.png`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setMessage('已下载透明PNG，头像及辅助线不会被导出。')}catch(e){setMessage(e instanceof Error?e.message:'导出失败')}}
  const point=(e:React.PointerEvent<HTMLCanvasElement>)=>{const r=e.currentTarget.getBoundingClientRect();return {x:(e.clientX-r.left)*1024/r.width,y:(e.clientY-r.top)*1024/r.height}}
  return <main className="site-page-main flat-page mx-auto max-w-6xl space-y-4 p-4 pt-20 md:pt-4 [&_button]:min-h-11 [&_button]:rounded-lg [&_button]:border [&_button]:border-current/20 [&_button]:bg-white [&_button]:px-3 [&_button]:py-2 [&_button]:text-sm dark:[&_button]:bg-slate-900 [&_input]:max-w-full [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11 [&_select]:max-w-full [&_textarea]:max-w-full [&_textarea]:rounded-lg">
    <h1 className="text-2xl font-bold">头像框制作</h1><p>1024×1024透明画布 · 拖动选中图层，双指缩放。辅助头像区域与V1统一定位。</p>
    <fieldset disabled={cloudDraft.busy||!cloudDraft.ready} className="contents"><div className="flex flex-wrap gap-3">
      <label>制作模式 <select value={doc.mode} onChange={e=>{change({...doc,mode:e.target.value as FrameDocument['mode']});setMessage('模式切换会改变适配与裁剪效果；原素材、位置、挂件均保留，可撤销。')}}><option value="FREE_PNG">自由PNG</option><option value="AUTO_CROP">自动裁剪</option></select></label>
      <label>主体素材<input aria-label="上传主体" type="file" accept={doc.mode==='FREE_PNG'?'image/png':'image/png,image/jpeg,image/webp'} onChange={e=>void upload(e.target.files?.[0],'BODY')}/></label>
      <label>PNG挂件<input aria-label="上传PNG挂件" type="file" accept="image/png" onChange={e=>void upload(e.target.files?.[0],'DECORATION')}/></label>
      <button onClick={()=>void downloadFrameTemplate(true)}>下载参考模板</button><button onClick={()=>void downloadFrameTemplate(false)}>下载透明模板</button>
      <button disabled={!history.length} onClick={()=>{setFuture(f=>[doc,...f]);setDoc(history[history.length-1]);setHistory(h=>h.slice(0,-1))}}>撤销</button>
      <button disabled={!future.length} onClick={()=>{setHistory(h=>[...h,doc]);setDoc(future[0]);setFuture(f=>f.slice(1))}}>重做</button>
      <button onClick={()=>void cloudDraft.saveLocal()}>保存本机草稿</button>
<label>导出尺寸<select value={exportSize} onChange={e=>setExportSize(Number(e.target.value))}>{[1024,512,256,128].map(size=><option key={size} value={size}>{size}px</option>)}</select></label>
      <button onClick={()=>void download()} disabled={!doc.layers.length}>下载透明PNG</button>
    </div>
    <div className="flex flex-wrap gap-3"><button onClick={()=>setAvatar(null)}>示例头像</button><button onClick={()=>setAvatar(avatarUrl)}>当前头像</button><label>临时预览头像<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>2*1024*1024){setMessage('预览头像不能超过2MB');return}const reader=new FileReader();reader.onload=()=>setAvatar(String(reader.result));reader.readAsDataURL(f)}}/></label></div>
    <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
      <div className="relative mx-auto aspect-square w-full max-w-[640px] border border-current" style={{background:'repeating-conic-gradient(#ddd 0% 25%,#fff 0% 50%) 50% / 20px 20px'}}>
        <div className="pointer-events-none absolute inset-[10%] overflow-hidden rounded-full"><SafeAvatar src={avatar} name="预览头像" frame={null} /></div>
        <div className="pointer-events-none absolute inset-[10%] rounded-full border border-dashed border-blue-600" aria-hidden="true"/>
        <div className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-blue-600/50" aria-hidden="true"/><div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-blue-600/50" aria-hidden="true"/>
        <canvas aria-label="头像框编辑画布" ref={canvas} width={1024} height={1024} className="relative h-full w-full touch-none" onPointerDown={e=>{if(cloudDraft.busy||!cloudDraft.ready||!active||active.locked)return;e.currentTarget.setPointerCapture(e.pointerId);const p=point(e);pointers.current.set(e.pointerId,p);const pts=[...pointers.current.values()];gesture.current={doc,distance:pts.length===2?Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y):0,x:p.x,y:p.y};if(pts.length===1){setHistory(h=>[...h.slice(-49),doc]);setFuture([])}}}
          onPointerMove={e=>{if(cloudDraft.busy||!gesture.current||!pointers.current.has(e.pointerId)||!active||active.locked)return;const p=point(e);pointers.current.set(e.pointerId,p);const start=gesture.current,original=start.doc.layers.find(l=>l.id===selected);if(!original)return;const pts=[...pointers.current.values()];let values:Partial<FrameLayer>;if(pts.length===2&&start.distance>0)values={scale:Math.min(16,Math.max(0.01,original.scale*Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)/start.distance))};else values={x:Math.max(-4096,Math.min(5120,original.x+p.x-start.x)),y:Math.max(-4096,Math.min(5120,original.y+p.y-start.y))};setDoc(d=>({...d,layers:d.layers.map(l=>l.id===selected?{...l,...values}:l)}))}}
          onPointerUp={e=>{pointers.current.delete(e.pointerId);const remaining=[...pointers.current.values()];gesture.current=remaining.length===1?{doc,distance:0,x:remaining[0].x,y:remaining[0].y}:null}} onPointerCancel={()=>{pointers.current.clear();gesture.current=null}}/>
      </div>
      <aside className="space-y-3"><h2>图层</h2><p>头像预览 / 安全区（锁定，不导出）</p>
        {doc.layers.map((l,i)=><div key={l.id} className="flex flex-wrap gap-2 border p-2"><button aria-pressed={selected===l.id} onClick={()=>setSelected(l.id)}>{l.name}</button><button onClick={()=>change({...doc,layers:doc.layers.map(x=>x.id===l.id?{...x,visible:!x.visible}:x)})}>{l.visible?'隐藏':'显示'}</button><button onClick={()=>change({...doc,layers:doc.layers.map(x=>x.id===l.id?{...x,locked:!x.locked}:x)})}>{l.locked?'解锁':'锁定'}</button><button disabled={i===0||l.locked} onClick={()=>{const a=[...doc.layers];[a[i-1],a[i]]=[a[i],a[i-1]];change({...doc,layers:a})}}>下移</button><button disabled={i===doc.layers.length-1||l.locked} onClick={()=>{const a=[...doc.layers];[a[i+1],a[i]]=[a[i],a[i+1]];change({...doc,layers:a})}}>上移</button></div>)}
        {active&&<fieldset disabled={active.locked} className="space-y-2"><legend>选中图层</legend><label>名称<input value={active.name} maxLength={120} onChange={e=>patch({name:e.target.value})}/></label>{(['x','y','scale','rotation','opacity'] as const).map(key=><label key={key} className="block">{{x:'水平位置',y:'垂直位置',scale:'等比例缩放',rotation:'旋转角度',opacity:'透明度'}[key]}<input type="number" value={active[key]} step={key==='scale'||key==='opacity'?0.01:1} onChange={e=>{const v=Number(e.target.value),next={...doc,layers:doc.layers.map(l=>l.id===selected?{...l,[key]:v}:l)};if(parseFrameDocument(next))change(next)}}/></label>)}<button onClick={()=>patch({x:512,y:512})}>自动居中</button><button onClick={()=>patch({x:512,y:512,scale:1,rotation:0})}>自动适配</button><button onClick={()=>patch({x:512,y:512,scale:active.kind==='DECORATION'?0.25:1,rotation:0,opacity:1})}>恢复默认位置</button><button onClick={()=>change({...doc,layers:doc.layers.filter(l=>l.id!==selected)})}>删除</button>{active.kind==='DECORATION'&&<button disabled={doc.layers.length>=256} onClick={()=>{const l={...active,id:crypto.randomUUID()};change({...doc,layers:[...doc.layers,l]});setSelected(l.id)}}>复制挂件</button>}</fieldset>}
        {doc.mode==='AUTO_CROP'&&<><button onClick={()=>change({...doc,cropEnabled:!doc.cropEnabled})}>{doc.cropEnabled?'撤销圆环裁剪':'执行圆环裁剪'}</button><label>外框厚度<input type="range" min={1} max={102} value={doc.ringThickness} onChange={e=>change({...doc,ringThickness:Number(e.target.value)})}/></label></>}
      </aside>
    </div><section className="flex flex-wrap items-end gap-8 p-8" aria-label="正式尺寸试戴">{preview&&[36,48,64,96,160].map(size=><div key={size}><div style={{width:size,height:size}}><SafeAvatar src={avatar} name="试戴" frame={{frameId:'editor-preview',name:'编辑预览',imageUrl:preview,...EDITOR_FRAME_PLACEMENT}} /></div><span>{size}px</span></div>)}</section><section className="space-y-3"><h2>保存与投稿</h2><label className="block">作品名称<input value={cloudDraft.title} maxLength={80} onChange={e=>cloudDraft.setTitle(e.target.value)}/></label><label className="block">作品介绍<textarea value={cloudDraft.description} maxLength={500} onChange={e=>cloudDraft.setDescription(e.target.value)}/></label><p>{cloudDraft.cloud?'云草稿版本 '+cloudDraft.cloud.version:'尚未保存到云端'}</p><div className="flex flex-wrap gap-3"><button onClick={()=>void cloudDraft.saveCloud()}>保存云草稿</button><button onClick={cloudDraft.newCopy}>另存为新草稿</button><a href="/studio/my">我的创作与审核进度</a></div><label className="flex gap-2"><input type="checkbox" checked={cloudDraft.accepted} onChange={e=>cloudDraft.setAccepted(e.target.checked)}/>{cloudDraft.declaration}</label><button disabled={!doc.layers.length} onClick={()=>void cloudDraft.submit(makePng)}>{cloudDraft.submitted?'已提交审核':'提交审核 / 重试提交'}</button></section></fieldset><p role="status">{cloudDraft.busy?'正在保存作品，请稍候…':message}</p><p>{viewerUid?'本机草稿自动保存。云草稿与待审核素材仅本人和有权限的审核员可查看。':'登录后可保存草稿及投稿。未登录创作仅保留在当前页面，请下载PNG保留作品。'}</p>
  </main>
}
