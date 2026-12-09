'use client'

import { useState, type ChangeEvent } from 'react'
import { beijingDecorationTime, decorationAvailability, siteDecorationSyncKey, decorationAnimations, decorationCategories, decorationDevices, decorationLayers,
  decorationSchemes, decorationSlots, defaultDecorationPreference, parseDecorationPack, toPublicDecorationPack,
  type DecorationAdminSnapshot,type DecorationAssetPlacement,type DecorationEligibility,type DecorationPack,type DecorationSlot as Slot,
} from '@/lib/site-decoration'
import { christmasAssetNames,christmasDecorationDraft,resolveOfficialChristmasRailArtwork } from '@/lib/site-decoration-christmas'
import { DecorationProvider } from './DecorationProvider'
import { DecorationSlot } from './DecorationSlot'
import { DecorationSnow } from './DecorationSnow'

const names:Record<Slot,string>={
  'desktop-topbar':'PC 顶部导航','desktop-logo':'LOGO','desktop-sidebar':'PC 左侧导航','desktop-quick-links':'快捷入口',
  'mobile-topbar':'手机顶部导航','mobile-logo':'手机 LOGO','mobile-bottom-nav':'手机底部导航',ecenter:'E院中心','friend-dock':'活跃症','back-to-top':'返回顶部',
  home:'首页','background':'页面背景','card-corner':'卡片边角','dialog-corner':'弹窗边角',loading:'加载动画',effect:'全站雪花',
}
const statuses={DRAFT:'草稿',PUBLISHED:'已上架',UNLISTED:'已下架',DELETED:'已删除'}
const bounds=[['width','宽度',8,768,1],['height','高度',8,384,1],['scale','缩放',.25,2,'any'],['x','水平偏移',-96,96,1],['y','垂直偏移',-96,96,1],['opacity','透明度',0,1,'any']] as const
const beijingInput=(value:string)=>new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16)
const api='/api/admin/decoration'

function blank():DecorationPack {
  const now=new Date(),end=new Date(now.getTime()+30*24*3600000)
  return {id:'',revision:0,name:'',description:'',coverAssetId:'christmas-cover',status:'DRAFT',startsAt:now.toISOString(),endsAt:end.toISOString(),eligibility:{type:'PUBLIC'},endBehavior:'CLASSIC',slots:{}}
}
function defaultPlacement(slot:Slot):DecorationAssetPlacement {
  return {assetId:slot==='effect'?'christmas-flake':'christmas-pine',width:96,height:38,scale:1,x:0,y:0,opacity:.8,layer:'EDGE',
    animation:slot==='effect'?'SNOW':'NONE',devices:['DESKTOP','MOBILE'],schemes:['DAY','MIDNIGHT'],category:slot==='effect'?'SNOW':'OTHER'}
}

function Preview({ pack, assets, device, scheme }: Readonly<{pack:DecorationPack;assets:DecorationAdminSnapshot['assets'];device:'DESKTOP'|'MOBILE';scheme:'DAY'|'MIDNIGHT'}>) {
  const slot=(name:Slot)=><DecorationSlot name={name} previewDevice={device} previewScheme={scheme} />
  return <DecorationProvider initial={{activePack:toPublicDecorationPack(pack),assets,availablePacks:[],preference:defaultDecorationPreference,nextBoundaryAt:null}} viewerId={null} preview>
    <div className="sd-preview" data-preview-device={device} data-preview-scheme={scheme} aria-label={device==='DESKTOP'?'PC 页面预览':'移动页面预览'}>
      <DecorationSnow preview previewDevice={device} previewScheme={scheme} /><div className="sd-preview-top sd-anchor">{slot(device==='DESKTOP'?'desktop-topbar':'mobile-topbar')}<b className="sd-anchor">{device==='MOBILE'&&slot('mobile-logo')}私家E院</b><span>搜索 · 个人病历</span></div>
      <div className="sd-preview-body">
        {device==='DESKTOP'&&<aside className="sd-preview-side sd-anchor">
          {slot('desktop-sidebar')}<div className="sd-anchor sd-preview-logo">{slot('desktop-logo')}<strong>私家E院</strong></div>
          <span>主要导航</span><span>首页</span><span>E院广场</span>
          <div className="sd-anchor">{slot('desktop-quick-links')}快捷入口</div>
        </aside>}
        <div className="sd-preview-main sd-anchor">
          {slot('background')}
          <section className="sd-preview-hero sd-anchor">{slot('home')}<strong>社区首页</strong><span>每天，来私家E院看看。</span></section>
          <section className="sd-preview-card sd-anchor">{slot('card-corner')}今日推荐</section>
          <section className="sd-preview-dialog sd-anchor">{slot('dialog-corner')}{slot('ecenter')}E院中心</section>
          <i className="sd-preview-dock sd-anchor">{slot('friend-dock')}活跃症</i>
          <i className="sd-preview-up sd-anchor">{slot('back-to-top')}↑</i>
        </div>
      </div>
      {device==='MOBILE'&&<div className="sd-preview-bottom sd-anchor">{slot('mobile-bottom-nav')}首页　广场　E院中心　个人</div>}
    </div>
  </DecorationProvider>
}

export function DecorationAdmin({initial}:Readonly<{initial:DecorationAdminSnapshot}>) {
  const [data,setData]=useState(initial)
  const [advanced,setAdvanced]=useState(false)
  const [showOfficialPreview,setShowOfficialPreview]=useState(false)
  const [selection,setSelection]=useState(initial.runtime.defaultPackId ?? '')
  const [draft,setDraft]=useState<DecorationPack|null>(null)
  const [slot,setSlot]=useState<Slot>('desktop-topbar')
  const [device,setDevice]=useState<'DESKTOP'|'MOBILE'>('DESKTOP')
  const [scheme,setScheme]=useState<'DAY'|'MIDNIGHT'>('DAY')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [uploading,setUploading]=useState(false)
  const livePacks=data.packs.filter((pack)=>pack.status!=='DELETED')
  const existing=livePacks.find((pack)=>pack.id===draft?.id && draft.revision>0)
  const getData=async()=>{
    const response=await fetch(api,{cache:'no-store'})
    if(!response.ok) throw new Error('暂时无法读取装扮配置')
    const actual:DecorationAdminSnapshot=await response.json()
    setData(actual)
    return actual
  }
  const patch=async (operation:Record<string,unknown>)=>{
    if(busy)return
    setBusy(true);setMessage('')
    try{
      const response=await fetch(api,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(operation)})
      const result=await response.json().catch(()=>null)
      if(!response.ok) throw new Error(result?.message || '装扮操作失败')
      const signal = Date.now()+':'+Math.random()
      try { localStorage.setItem(siteDecorationSyncKey, signal) } catch {}
      try {
        const channel = new BroadcastChannel(siteDecorationSyncKey)
        channel.postMessage(signal)
        channel.close()
      } catch { /* storage and foreground refresh remain available */ }
      window.dispatchEvent(new CustomEvent(siteDecorationSyncKey, { detail: signal }))
      const actual=await getData()
      if(operation.action==='SET_DEFAULT'||operation.action==='ENABLE_OFFICIAL_CHRISTMAS'){
        setSelection(actual.runtime.defaultPackId ?? '')
      } else {
        setDraft(actual.packs.find((pack)=>pack.id===result?.id&&pack.status!=='DELETED') ?? null)
      }
      setMessage(operation.action==='SAVE'?'已保存配置':operation.action==='APPLY_CHRISTMAS_ART'?'新版圣诞素材已应用':(operation.action==='SET_DEFAULT'||operation.action==='ENABLE_OFFICIAL_CHRISTMAS')?'全站装扮已更新':'设置已更新')
    }catch(error){setMessage(error instanceof Error?error.message:'操作失败')}
    finally{setBusy(false)}
  }
  const field=<K extends keyof DecorationPack>(key:K,value:DecorationPack[K])=>setDraft((pack)=>pack?{...pack,[key]:value}:null)
  const changePlacement=(index:number,next:Partial<DecorationAssetPlacement>)=>{
    if(!draft)return
    const rows=draft.slots[slot]??[]
    field('slots',{...draft.slots,[slot]:rows.map((entry,i)=>i===index?{...entry,...next}:entry)})
  }
  async function upload(event:ChangeEvent<HTMLInputElement>) {
    const file=event.currentTarget.files?.[0];event.currentTarget.value=''
    if(!file||uploading)return
    setUploading(true);setMessage('')
    try {
      const body=new FormData();body.set('file',file)
      const response=await fetch(api+'/assets',{method:'POST',body})
      const result=await response.json().catch(()=>null)
      if(!response.ok||!result?.asset)throw new Error(result?.message||'上传失败')
      await getData()
      setMessage('素材已上传，可在装扮位置选择')
    }catch(error){setMessage(error instanceof Error?error.message:'上传失败')}
    finally{setUploading(false)}
  }
  const deployed=livePacks.find(pack=>pack.id===data.runtime.defaultPackId&&pack.eligibility.type==='PUBLIC')
  const rolloutState=deployed ? decorationAvailability(deployed,new Date().toISOString()) : 'HIDDEN'
  const official=livePacks.find(pack=>pack.id==='merry-christmas')
  const officialSelected=data.runtime.defaultPackId==='merry-christmas'
  const officialPreview=resolveOfficialChristmasRailArtwork(official??christmasDecorationDraft())
  const eligibility=draft?.eligibility
  function setEligibility(type:DecorationEligibility['type']){
    field('eligibility',type==='PUBLIC'?{type}:type==='ALLOWLIST'?{type,userIds:[]}:type==='ACTIVITY'?{type,activityId:''}:{type,mode:'ALL',conditions:[{type:'BADGE',id:''}]})
  }
  function save(form:HTMLFormElement) {
    if(!draft)return
    const values=new FormData(form)
    const startsAt=beijingDecorationTime(String(values.get('startsAt'))),endsAt=beijingDecorationTime(String(values.get('endsAt')))
    const safe=parseDecorationPack({...draft,status:'DRAFT',startsAt,endsAt})
    if(!safe){setMessage('请检查主题编号、时间顺序、资格和装饰尺寸。局部装饰宽不超过 220px、高不超过 128px（含缩放）。');return}
    void patch({action:'SAVE',pack:safe,revision:draft.revision})
  }
  const assets=(selection:string,onChange:(id:string)=>void)=><select aria-label="装饰素材" value={selection} onChange={(event)=>onChange(event.target.value)}>{data.assets.map((asset)=><option value={asset.id} key={asset.id}>{christmasAssetNames[asset.id]||asset.id}</option>)}</select>
  return <main className="sd-tool sd-admin">
    <header className="sd-tool-heading"><h1>主题装扮管理</h1><p>限定装扮只作用于装饰层，不更改全站深浅模式或业务组件。</p></header>
    <section className="sd-global-control sd-official-card" aria-label="官方圣诞装扮">
      <h2>官方圣诞装扮</h2>
      <p>{deployed && rolloutState!=='HIDDEN' ? (rolloutState==='ACTIVE'?'当前生效：':rolloutState==='SCHEDULED'?'等待开始：':'已到期：')+deployed.name : '当前：经典外观'}</p>
      <p>松枝暖灯、铃铛、Logo 圣诞帽和飘雪已经配好。无需上传素材或填写数值。保留现有排期，并在结束后自动关闭。</p>
      <div className="sd-official-controls">
        <button type="button" aria-expanded={showOfficialPreview} onClick={()=>setShowOfficialPreview(open=>!open)}>{showOfficialPreview?'收起圣诞预览':'预览圣诞装扮'}</button>
        {officialSelected ? <button type="button" disabled={busy} onClick={()=>void patch({action:'SET_DEFAULT',id:null,revision:data.runtime.revision})}>关闭全站装扮</button> :
          <button type="button" data-decor-primary disabled={busy} onClick={()=>void patch({action:'ENABLE_OFFICIAL_CHRISTMAS',revision:data.runtime.revision})}>发布并开启全站圣诞装扮</button>}
        <button type="button" aria-expanded={advanced} onClick={()=>setAdvanced(open=>!open)}>{advanced?'收起高级设置':'高级设置'}</button>
      </div>
      {showOfficialPreview&&<div className="sd-preview-pane">
        <div className="sd-admin-toolbar" aria-label="官方模板预览选项">
          <button type="button" aria-pressed={device==='DESKTOP'} onClick={()=>setDevice('DESKTOP')}>PC 预览</button>
          <button type="button" aria-pressed={device==='MOBILE'} onClick={()=>setDevice('MOBILE')}>手机预览</button>
          <button type="button" aria-pressed={scheme==='DAY'} onClick={()=>setScheme('DAY')}>浅色预览</button>
          <button type="button" aria-pressed={scheme==='MIDNIGHT'} onClick={()=>setScheme('MIDNIGHT')}>深色预览</button>
        </div>
        <Preview pack={officialPreview} assets={data.assets} device={device} scheme={scheme} />
      </div>}
    </section>
    {advanced&&<>
    <section className="sd-global-control" aria-label="自定义全站装扮">
      <h2>自定义全站装扮</h2>
      <div className="sd-admin-toolbar">
        <label>全站主题<select value={selection} disabled={busy} onChange={(event)=>setSelection(event.target.value)}>
          <option value="">请选择已上架的公开主题</option>{livePacks.filter(pack=>pack.status==='PUBLISHED'&&pack.eligibility.type==='PUBLIC').map(pack=><option key={pack.id} value={pack.id}>{pack.name}</option>)}</select></label>
        <button type="button" data-decor-primary disabled={busy||!selection||selection===data.runtime.defaultPackId} onClick={()=>void patch({action:'SET_DEFAULT',id:selection,revision:data.runtime.revision})}>应用到全站</button>
        <button type="button" disabled={busy||!data.runtime.defaultPackId} onClick={()=>void patch({action:'SET_DEFAULT',id:null,revision:data.runtime.revision})}>关闭全站装扮</button>
      </div>
    </section>
    <div className="sd-admin-toolbar">
      <button type="button" onClick={()=>{setDraft(blank());setMessage('')}}>新建主题</button>
      <button type="button" onClick={()=>{setDraft(livePacks.find(pack=>pack.id==='merry-christmas')??christmasDecorationDraft());setMessage('')}}>圣诞主题模板</button>
    </div>
    <div className="sd-admin-list" aria-label="主题列表">{livePacks.map((pack)=><button key={pack.id} type="button" aria-pressed={draft?.id===pack.id} onClick={()=>{setDraft(pack);setMessage('')}}>{pack.name} · {statuses[pack.status]}</button>)}</div>
    {draft&&<div className="sd-editor-grid">
      <section className="sd-preview-pane">
        <div className="sd-admin-toolbar" aria-label="页面预览选项">
          <button type="button" aria-pressed={device==='DESKTOP'} onClick={()=>setDevice('DESKTOP')}>PC</button>
          <button type="button" aria-pressed={device==='MOBILE'} onClick={()=>setDevice('MOBILE')}>移动端</button>
          <button type="button" aria-pressed={scheme==='DAY'} onClick={()=>setScheme('DAY')}>浅色</button>
          <button type="button" aria-pressed={scheme==='MIDNIGHT'} onClick={()=>setScheme('MIDNIGHT')}>深色</button>
        </div>
        <Preview pack={draft} assets={data.assets} device={device} scheme={scheme} />
      </section>
      <form className="sd-editor" key={draft.revision ? draft.id+':'+draft.revision : 'new'} onSubmit={(event)=>{event.preventDefault();save(event.currentTarget)}}>
        <fieldset><legend>基本配置</legend>
          <label>主题编号<input aria-label="主题编号" required maxLength={48} pattern="[a-z0-9-]+" disabled={draft.revision>0} value={draft.id} onChange={(event)=>field('id',event.target.value)} /></label>
          <label>主题名称<input required maxLength={64} value={draft.name} onChange={(event)=>field('name',event.target.value)} /></label>
          <label>简介<textarea maxLength={300} value={draft.description} onChange={(event)=>field('description',event.target.value)} /></label>
          <label>封面{assets(draft.coverAssetId,(id)=>field('coverAssetId',id))}</label>
          <label>开始时间（北京时间）<input type="datetime-local" name="startsAt" required defaultValue={beijingInput(draft.startsAt)} /></label>
          <label>结束时间（北京时间）<input type="datetime-local" name="endsAt" required defaultValue={beijingInput(draft.endsAt)} /></label>
          <label>结束后<select value={draft.endBehavior} onChange={(event)=>field('endBehavior',event.target.value as DecorationPack['endBehavior'])}>
            <option value="CLASSIC">恢复经典</option><option value="PREVIOUS">恢复上一款主题</option><option value="CONTINUE">已获得用户可继续使用</option></select></label>
          <label>使用范围<select value={eligibility?.type} onChange={(event)=>setEligibility(event.target.value as DecorationEligibility['type'])}>
            <option value="PUBLIC">免费公开</option><option value="ALLOWLIST">指定账号</option><option value="ACTIVITY">指定活动</option><option value="CONDITIONS">条件解锁</option></select></label>
          {eligibility?.type==='ACTIVITY'&&<label>活动 ID<input value={eligibility.activityId} onChange={(event)=>field('eligibility',{type:'ACTIVITY',activityId:event.target.value})} /></label>}
          {eligibility?.type==='ALLOWLIST'&&<label>账号 ID（每行一个）<textarea defaultValue={eligibility.userIds.join('\n')} onChange={(event)=>field('eligibility',{type:'ALLOWLIST',userIds:event.target.value.split(/[\s,，]+/).filter(Boolean)})} /></label>}
          {eligibility?.type==='CONDITIONS'&&<div className="sd-condition-list">
            <label>组合方式<select value={eligibility.mode} onChange={(event)=>field('eligibility',{...eligibility,mode:event.target.value as 'ALL'|'ANY'})}><option value="ALL">全部满足</option><option value="ANY">任一满足</option></select></label>
            {eligibility.conditions.map((condition,index)=>{
              const update=(entry:typeof condition)=>field('eligibility',{...eligibility,conditions:eligibility.conditions.map((item,i)=>i===index?entry:item)})
              return <div key={index}><select aria-label="条件来源" value={condition.type} onChange={(event)=>update({...condition,type:event.target.value as 'BADGE'|'ACTIVITY'})}><option value="BADGE">勋章</option><option value="ACTIVITY">活动</option></select><input aria-label="条件 ID" value={condition.id} onChange={(event)=>update({...condition,id:event.target.value})} /><button type="button" onClick={()=>field('eligibility',{...eligibility,conditions:eligibility.conditions.filter((_item,i)=>i!==index)})}>移除</button></div>
            })}
            <button type="button" disabled={eligibility.conditions.length>=8} onClick={()=>field('eligibility',{...eligibility,conditions:[...eligibility.conditions,{type:'BADGE',id:''}]})}>添加条件</button>
          </div>}
        </fieldset>
        <fieldset><legend>装饰位置与素材</legend>
          <label>装扮位置<select value={slot} onChange={(event)=>setSlot(event.target.value as Slot)}>{decorationSlots.map((name)=><option key={name} value={name}>{names[name]}</option>)}</select></label>
          <label>上传透明素材<input type="file" accept="image/png,image/webp" disabled={uploading} onChange={(event)=>void upload(event)} /></label>
          {(draft.slots[slot]||[]).map((entry,index)=><section className="sd-placement-editor" key={slot+':'+index} aria-label={names[slot]+'素材 '+(index+1)}>
            <div className="sd-admin-toolbar">{assets(entry.assetId,(assetId)=>changePlacement(index,{assetId}))}<button type="button" onClick={()=>field('slots',{...draft.slots,[slot]:(draft.slots[slot]??[]).filter((_entry,i)=>i!==index)})}>移除</button></div>
            <div className="sd-number-fields">{bounds.map(([key,label,min,max,step])=><label key={key}>{label}<input type="number" min={min} max={max} step={step} value={entry[key]} onChange={(event)=>changePlacement(index,{[key]:Number(event.target.value)})} /></label>)}</div>
            <label>层级<select value={entry.layer} onChange={(event)=>changePlacement(index,{layer:event.target.value as DecorationAssetPlacement['layer']})}>{decorationLayers.map((v)=><option value={v} key={v}>{({BACK:'背面',EDGE:'边缘',FRONT:'前面'})[v]}</option>)}</select></label>
            <label>动画<select value={entry.animation} onChange={(event)=>changePlacement(index,{animation:event.target.value as DecorationAssetPlacement['animation']})}>{decorationAnimations.filter((v)=>slot==='effect'?v==='SNOW':v!=='SNOW').map((v)=><option value={v} key={v}>{({NONE:'静态',TWINKLE:'灯光渐变',SWAY:'缓慢摆动',SNOW:'飘雪'})[v]}</option>)}</select></label>
            <label>分类<select disabled={slot==='effect'} value={entry.category} onChange={(event)=>changePlacement(index,{category:event.target.value as DecorationAssetPlacement['category']})}>{decorationCategories.map((v)=><option value={v} key={v}>{({SNOW:'雪',LIGHTS:'灯串',NAV:'导航',OTHER:'其他'})[v]}</option>)}</select></label>
            <div className="sd-placement-options">
              {decorationDevices.map((v)=><label key={v}><input type="checkbox" checked={entry.devices.includes(v)} onChange={(event)=>changePlacement(index,{devices:event.target.checked?[...entry.devices,v]:entry.devices.filter((d)=>d!==v)})} />{v==='DESKTOP'?'PC':'手机'}</label>)}
              {decorationSchemes.map((v)=><label key={v}><input type="checkbox" checked={entry.schemes.includes(v)} onChange={(event)=>changePlacement(index,{schemes:event.target.checked?[...entry.schemes,v]:entry.schemes.filter((d)=>d!==v)})} />{v==='DAY'?'浅色':'深色'}</label>)}
            </div>
          </section>)}
          <button type="button" disabled={(draft.slots[slot]?.length??0)>=(slot==='effect'?1:4)} onClick={()=>field('slots',{...draft.slots,[slot]:[...(draft.slots[slot]||[]),defaultPlacement(slot)]})}>添加装饰</button>
        </fieldset>
        <footer className="sd-admin-toolbar">
          <button type="submit" disabled={busy}>保存配置</button>
          {existing?.id==='merry-christmas'&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm('应用新版官方圣诞装饰？保留已设置的时间、上架状态、全站状态和自定义上传素材。'))void patch({action:'APPLY_CHRISTMAS_ART',id:existing.id,revision:existing.revision})}}>应用新版圣诞素材</button>}
          {existing&&<><button type="button" disabled={busy} onClick={()=>void patch({action:'COPY',id:existing.id,revision:existing.revision})}>复制</button>
            <button type="button" disabled={busy} onClick={()=>{const action=existing.status==='PUBLISHED'?'UNLIST':'PUBLISH';if(window.confirm(action==='PUBLISH'?'上架已保存配置？实际展示遵守开始及结束时间。':'下架后用户将不能继续使用该装扮，确定？'))void patch({action,id:existing.id,revision:existing.revision})}}>{existing.status==='PUBLISHED'?'下架':'上架'}</button>
            <button type="button" className="sd-danger" disabled={busy} onClick={()=>{if(window.confirm('删除「'+existing.name+'」？此操作会停止该主题的展示。'))void patch({action:'DELETE',id:existing.id,revision:existing.revision})}}>删除</button></>}
        </footer>
      </form>
    </div>}
    </>}
    <p role="status" className="sd-admin-message">{message}</p>
  </main>
}
