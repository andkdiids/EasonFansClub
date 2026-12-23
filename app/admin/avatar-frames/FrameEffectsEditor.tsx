'use client'

import { FrameEffectPngEditor } from './FrameEffectPngEditor'
import { useState } from 'react'
import { AvatarFramePreview } from '@/components/avatar/AvatarFramePreview'
import type { AvatarFramePlacement } from '@/lib/avatar-frame'
import { AVATAR_FRAME_EFFECT_LABELS as labels, AVATAR_FRAME_EFFECT_TYPES as types, normalizeAvatarFrameEffects as normalize, type AvatarFrameEffectType as Kind, type AvatarFrameEffectsConfig as Config, type AvatarFrameEffectConfig as Layer } from '@/lib/avatar-frame-effects'

const presets:  Record<string,Kind[]> = {
  财富:['COIN_RISE','METAL_SWEEP'], 星光:['STAR_TWINKLE','DIAMOND_SHINE'], 演唱会:['FLOATING_NOTES','LIGHT_ORBIT'],
  冬日:['SNOWFALL','BREATHING_GLOW'], 浪漫:['PETAL_FALL','RISING_HEARTS'], 梦幻:['FIREFLY_GLOW','AURORA_FLOW']
}
const scenes = [['个人主页',160,'profile'],['顶部导航',40,'header'],['帖子作者',34,'feed'],['评论区',32,'comments'],['好友列表',44,'list'],['私信列表',48,'list']] as const
const controls = [
 ['speed','速度',.2,4,.1],['duration','时长 (秒)',.4,20,.1],['interval','循环间隔',.1,10,.1],
 ['opacity','透明度',.05,1,.05],['glow','光强',0,2,.1],['glowRadius','光晕范围',0,24,1],
 ['count','数量',1,24,1],['spawnRate','生成频率',.1,8,.1],['size','尺寸',.2,2,.1],
 ['sizeMin','最小尺寸',.2,2,.1],['sizeMax','最大尺寸',.2,2.5,.1],
 ['distance','移动距离',.1,2,.1],['rotation','旋转速度',-720,720,5],
 ['length','光线长度',.1,2,.1],['width','光线宽度',.1,2,.1]
] as const
export function defaults(type:Kind): Layer {
 const color = ({SNOWFALL:'#d0f5ff',PETAL_FALL:'#ff9fc7',RISING_HEARTS:'#ff5074',FLAME_ORBIT:'#ff6828',AURORA_FLOW:'#30edba',FLOATING_NOTES:'#bd95ff',WATER_RIPPLE:'#47beff',LIGHT_ORBIT:'#8bdcff'} as Partial<Record<Kind,string>>)[type]
 return normalize({enabled:true,effects:[{type,color,layer:['BREATHING_GLOW','AURORA_FLOW'].includes(type)?'BACK':'FRONT'}]}).effects[0]
}
export function FrameEffectsEditor({frames,form,avatarUrl,onChange,onUpload,pngOverlayUploads}:{
 pngOverlayUploads?:boolean
 frames: {id:string;name:string;effects?:Config}[]
 form: AvatarFramePlacement & {imageUrl:string;name:string;effects:Config}
 avatarUrl?:string|null
 onChange:(config:Config)=>void
 onUpload?:(busy:boolean)=>void
}) {
 const [dark,setDark]=useState(true)
 const [paused,setPaused]=useState(false)
 const [sceneIndex,setSceneIndex]=useState(0)
 const [mobileSceneName,mobileSceneSize,mobileScene]=scenes[sceneIndex]
 const [selected,setSelected]=useState(0)
 const [error,setError]=useState('')
 const [uploading,setUploading]=useState(false)
 const {effects:config}=form
 const items=[...config.effects]
 const index=Math.min(selected,items.length-1)
 const layer=items[index]
 const particles=layer&&!['LIGHT_ORBIT','METAL_SWEEP','BREATHING_GLOW','ENERGY_PULSE','WATER_RIPPLE','AURORA_FLOW'].includes(layer.type)
 function change(effects:Layer[],i=index){
   setSelected(Math.max(i,0))
   onChange({...config,effects})
 }
 function update(patch:Partial<Layer>){items[index]={...layer,...patch};change(items)}
 async function upload(file:File){
  onUpload?.(true);setUploading(true); setError('')
  try {
   const data=new FormData()
   data.set('file',file);data.set('purpose','particle')
   const response=await fetch('/api/admin/avatar-frames/upload',{method:'POST',body:data})
   const json=await response.json()
   if(!response.ok||!json.imageUrl) throw Error(json.message||'上传失败')
   update({assetUrl:json.imageUrl})
  } catch(e){setError(e instanceof Error?e.message:'上传失败')} finally{setUploading(false);onUpload?.(false)}
 }
 return <fieldset disabled={uploading} className="min-w-0 space-y-3 rounded-2xl border border-slate-200 p-3 text-xs dark:border-slate-700 lg:col-span-2 [&_button]:min-h-9 [&_button]:rounded-lg [&_button]:border [&_button]:px-2 [&_button:disabled]:opacity-40 [&_select]:max-w-full [&_select]:rounded-lg [&_select]:bg-transparent [&_select]:p-2">
  <legend className="px-2 text-sm font-bold"><label><input type="checkbox" checked={config.enabled} onChange={e=>onChange({...config,enabled:e.target.checked})}/> 动态特效</label></legend>
  {config.enabled&&<>
   <div className="flex flex-wrap items-center gap-2">
    {Object.entries(presets).map(([name,kinds])=><button type="button" key={name} onClick={()=>change(kinds.map(defaults),0)}>{name}</button>)}
    <select aria-label="复制其他头像框特效" value="" onChange={e=>{const source=frames.find(f=>f.id===e.target.value)?.effects;if(source) change([...source.effects],0)}}>
     <option value="">复制其他头像框特效…</option>{frames.filter(f=>f.effects?.effects.length).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
    </select>
   </div>
   <div className="grid min-w-0 gap-3 md:grid-cols-2">
    <div data-testid="avatar-fx-preview" className="sticky top-0 z-10 space-y-1.5 self-start bg-white pb-1.5 dark:bg-slate-900 md:top-2">
     <div className="flex flex-wrap items-center gap-1.5">
      <select className="min-w-0 md:hidden" aria-label="预览场景" value={sceneIndex} onChange={e=>setSceneIndex(Number(e.target.value))}>
       {scenes.map(([name],i)=><option key={name} value={i}>{name}</option>)}
      </select>
      <button type="button" onClick={()=>setPaused(!paused)}>{paused?'继续播放':'暂停预览'}</button>
      <button type="button" onClick={()=>setDark(!dark)}>{dark?'浅色背景':'深色背景'}</button>
     </div>
     <div className={'grid min-h-16 place-items-center rounded-xl p-1.5 md:hidden '+(dark?'bg-slate-950 text-white':'bg-slate-50 text-slate-800')}>
      {form.imageUrl?<AvatarFramePreview frameImageUrl={form.imageUrl} frameName={form.name||mobileSceneName} placement={form} avatarUrl={avatarUrl} size={Math.min(mobileSceneSize,68)/.625} paused={paused} scene={mobileScene} effectsMode="full"/>:'请先上传头像框'}
     </div>
     <div className={'hidden flex-wrap items-center justify-center gap-5 rounded-xl p-4 md:flex '+(dark?'bg-slate-950 text-white':'bg-slate-50 text-slate-800')}>
      {form.imageUrl?scenes.map(([name,size,scene])=><div key={name} className={'grid min-w-0 justify-items-center gap-3 '+(size===160?'w-full':'')}>
       <AvatarFramePreview frameImageUrl={form.imageUrl} frameName={form.name||name} placement={form} avatarUrl={avatarUrl} size={size/.625} paused={paused} scene={scene} effectsMode="full"/>
       {name} · {size}px</div>):'请先上传头像框'}
     </div>
    </div>
    <div className="min-w-0 space-y-3">
     <select aria-label="添加特效" value="" onChange={e=>change([...items,defaults(e.target.value as Kind)],items.length)}>
      <option value="">＋ 添加特效</option>{types.map(t=><option key={t} value={t} disabled={items.some(i=>i.type===t)}>{labels[t]}</option>)}
     </select>
     {items.map((item,i)=><div key={item.type} className="flex flex-wrap items-center gap-1">
      <input type="checkbox" aria-label={'启用'+labels[item.type]} checked={item.enabled} onChange={e=>{items[i]={...item,enabled:e.target.checked};change(items,i)}}/>
      <button type="button" className={i===index?'bg-sky-600 text-white':''} onClick={()=>setSelected(i)}>{labels[item.type]}</button>
      <select aria-label="图层" value={item.layer} onChange={e=>{items[i]={...item,layer:e.target.value as Layer['layer']};change(items,i)}}><option value="FRONT">前置</option><option value="BACK">后置</option></select>
      {[-1,1].map(d=><button key={d} type="button" disabled={!items[i+d]} onClick={()=>{items.splice(i,1);items.splice(i+d,0,item);change(items,i+d)}}>{d<0?'↑':'↓'}</button>)}
      <button type="button" onClick={()=>change(items.filter((_,j)=>i!==j),0)}>移除</button>
     </div>)}
     {layer&&<>
      <div className="space-y-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700">
       <div className="flex flex-wrap items-center justify-between gap-1">
        <p className="font-bold">{labels[layer.type]}位置</p>
        <button type="button" onClick={()=>update({offsetX:0,offsetY:0})}>位置归中</button>
       </div>
       <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0">水平偏移 · {layer.offsetX}%
         <input className="block w-full scroll-mt-48" aria-label="水平偏移" type="range" min={-50} max={50} step={1} value={layer.offsetX} onChange={e=>update({offsetX:Number(e.target.value)})}/>
        </label>
        <label className="min-w-0">垂直偏移 · {layer.offsetY}%
         <input className="block w-full scroll-mt-48" aria-label="垂直偏移" type="range" min={-50} max={50} step={1} value={layer.offsetY} onChange={e=>update({offsetY:Number(e.target.value)})}/>
        </label>
        {layer.type==='BREATHING_GLOW'&&<label className="col-span-2 min-w-0">光圈直径 · {Math.round((layer.size??1)*100)}%
         <input className="block w-full scroll-mt-48" aria-label="光圈直径" type="range" min={20} max={200} step={1} value={Math.round((layer.size??1)*100)} onChange={e=>update({size:Number(e.target.value)/100})}/>
        </label>}
       </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
       <label>主色 <input type="color" value={layer.color} onChange={e=>update({color:e.target.value})}/></label>
       <label>辅色 <input type="color" value={layer.secondaryColor} onChange={e=>update({secondaryColor:e.target.value})}/></label>
       {layer.type==='COIN_RISE'&&<select aria-label="生成位置" value={layer.spawn} onChange={e=>update({spawn:e.target.value as Layer['spawn']})}><option value="both">随机两侧</option><option value="left">左下</option><option value="right">右下</option><option value="bottom">底部</option></select>}
       {layer.type==='STAR_TWINKLE'&&<select aria-label="星芒形状" value={layer.starShape} onChange={e=>update({starShape:e.target.value as Layer['starShape']})}><option value="mixed">混合</option><option value="star">四角星</option><option value="cross">十字星</option><option value="dot">光点</option></select>}
       {['LIGHT_ORBIT','FLAME_ORBIT','AURORA_FLOW'].includes(layer.type)&&<button type="button" onClick={()=>update({direction:layer.direction===1?-1:1})}>{layer.direction===1?'顺时针':'逆时针'}</button>}
      </div>
      <div className="grid grid-cols-2 gap-3">
       {controls.filter(([key])=>['length','width'].includes(key)?layer.type==='LIGHT_ORBIT':['count','spawnRate','size','sizeMin','sizeMax','distance','rotation'].includes(key)?particles:true).map(([key,name,min,max,step])=><label key={key} className="min-w-0">{name} · {layer[key]}
        <input className="block w-full" type="range" min={min} max={max} step={step} value={Number(layer[key])} onChange={e=>update({[key]:Number(e.target.value)})}/>
       </label>)}
      </div>
      {particles&&<label className="block">自定义透明 PNG · 正方形 128–512px，≤512KB<input className="block w-full" type="file" accept="image/png" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f);e.target.value=''}}/></label>}
      {layer.assetUrl&&<button type="button" onClick={()=>update({assetUrl:null})}>恢复内置素材</button>}
      {error&&<p role="alert">{error}</p>}
      <button type="button" onClick={()=>{items[index]=defaults(layer.type);change(items)}}>恢复默认参数</button>
     </>}
    </div>
   </div>
  </>}
  {(pngOverlayUploads || Boolean(config.pngOverlays?.length)) && <FrameEffectPngEditor
    layers={config.pngOverlays ?? []}
    uploadEnabled={Boolean(pngOverlayUploads)}
    onChange={pngOverlays=>onChange({...config,enabled:pngOverlays.length ? true : config.enabled,pngOverlays})}
    onUpload={onUpload}
  />}
 </fieldset>
}
