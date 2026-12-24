'use client'
import { useState } from 'react'
import { DYNAMIC_IMAGE_MODULES, type DynamicImageModule, type DynamicImageGrant } from '@/lib/dynamic-image-upload-policy'
import { LIMIT_FIELDS, ORDINARY_DYNAMIC_MODULES, type DynamicImageConfig, type DynamicImageGroup, type DynamicImageLimits } from '@/lib/dynamic-image-config'
const labels:Record<DynamicImageModule,string>={
  avatar:'动态头像','profile-background':'个人主页背景',post:'帖子',comment:'评论','avatar-frame':'头像框',badge:'勋章',
  'virtual-item':'道具','virtual-gift':'礼物','activity-cover':'活动封面','packet-cover':'口令红包封面',announcement:'公告',
  'site-image':'站点图片',feedback:'反馈图片','today-image':'今天图片','hero-media':'首页媒体','content-image':'共享内容上传',
}
const split=(value:string)=>Array.from(new Set(value.split(/[\s,，]+/).filter(Boolean)))
const ordinary=(ORDINARY_DYNAMIC_MODULES as readonly string[])
export function DynamicImageSettingsPanel({initial,revision:initialRevision}:{initial:DynamicImageConfig;revision:string|null}){
  const [config,setConfig]=useState(initial)
  const [revision,setRevision]=useState(initialRevision)
  const [target,setTarget]=useState<DynamicImageModule>('avatar')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState(false)
  const limits=config.limits[target]
  const grant:DynamicImageGrant=config.policy.grants.find(g=>g.module===target)||{module:target}
  function updateGrant(patch:Partial<DynamicImageGrant>){setConfig(c=>({...c,policy:{...c.policy,grants:[...c.policy.grants.filter(g=>g.module!==target),{...grant,...patch}]}}))}
  function updateLimit(key:keyof DynamicImageLimits,value:number){setConfig(c=>({...c,limits:{...c.limits,[target]:{...c.limits[target],[key]:value}}}))}
  function updateGroup(index:number,patch:Partial<DynamicImageGroup>){setConfig(c=>({...c,groups:c.groups.map((g,i)=>i===index?{...g,...patch}:g)}))}
  function removeGroup(index:number){const id=config.groups[index]?.id;if(!id)return;setConfig(c=>({...c,groups:c.groups.filter((_,i)=>i!==index),policy:{...c.policy,grants:c.policy.grants.map(g=>({...g,groupIds:g.groupIds?.filter(x=>x!==id)}))}}))}
  async function save(){
    if(busy)return
    setBusy(true);setMessage('');setError(false)
    try{
      const response=await fetch('/api/admin/dynamic-image-settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({config,revision})})
      const json=await response.json()
      if(!response.ok)throw Error(json?.message||'保存失败')
      setConfig(json.config);setRevision(json.revision);setMessage(json.message||'已保存')
    }catch(e){setMessage(e instanceof Error?e.message:'保存失败');setError(true)}
    finally{setBusy(false)}
  }
  const enabled=ordinary.includes(target)||target==='comment'||target==='post'
  const fieldClass='w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] p-2 text-sm'
  return <section id="dynamic-image-settings" className="space-y-4 border border-[var(--border)] bg-[var(--surface)] p-4 md:p-6">
    <header><h2 className="text-xl font-black">动态图片管理</h2><p className="mt-1 text-sm text-[var(--muted)]">动态资源的上传权限与展示权益独立。普通用户默认关闭；管理员不受普通额度限制。大文件独立队列尚未启用。</p></header>
    <fieldset disabled={busy} className="space-y-4">
      <label className="flex gap-2 text-sm font-bold"><input type="checkbox" checked={config.policy.enabled} onChange={e=>setConfig(c=>({...c,policy:{...c.policy,enabled:e.target.checked}}))}/>动态图片总开关</label>
      <label className="flex gap-2 text-sm font-bold"><input type="checkbox" checked={config.policy.ordinaryUploadsEnabled} onChange={e=>setConfig(c=>({...c,policy:{...c.policy,ordinaryUploadsEnabled:e.target.checked}}))}/>普通用户动态图片上传总开关</label>
      <label className="block text-sm font-bold">业务模块<select value={target} onChange={e=>setTarget(e.target.value as DynamicImageModule)} className={fieldClass}>{DYNAMIC_IMAGE_MODULES.map(moduleScope=><option key={moduleScope} value={moduleScope}>{labels[moduleScope]}{moduleScope==='comment'?'（论坛及演出讨论）':moduleScope==='post'?'':ordinary.includes(moduleScope)?'':'（普通授权待接入）'}</option>)}</select></label>
      <p className="text-xs text-[var(--muted)]">{target==='comment'?'普通评论授权适用于论坛及演出讨论；活动私有投稿等入口另行授权。':enabled?'普通用户须总开关开启，并匹配下方授权。':'该模块普通上传尚未完成服务端授权绑定；配置保留但不会提前放行。'}</p>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={grant.allUsers===true} onChange={e=>updateGrant({allUsers:e.target.checked})}/>允许此模块所有普通用户</label>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-xs font-bold">指定用户 ID<input className={fieldClass} key={target+':userIds:'+revision} defaultValue={(grant.userIds||[]).join(',')} onBlur={e=>updateGrant({userIds:split(e.target.value)})} placeholder="逗号分隔"/></label>
        <label className="text-xs font-bold">指定角色<input className={fieldClass} key={target+':roles:'+revision} defaultValue={(grant.roles||[]).join(',')} onBlur={e=>updateGrant({roles:split(e.target.value)})} placeholder="例如 USER"/></label>
        <label className="text-xs font-bold">指定用户组 ID<input className={fieldClass} key={target+':groupIds:'+revision} defaultValue={(grant.groupIds||[]).join(',')} onBlur={e=>updateGrant({groupIds:split(e.target.value)})} placeholder="逗号分隔"/></label>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{LIMIT_FIELDS.map(f=><label key={f.key} className="text-xs font-bold">{f.label}<input className={fieldClass} type="number" min={f.min} max={f.max} value={limits[f.key]} onChange={e=>updateLimit(f.key,Number(e.target.value))}/></label>)}</div>
      <div className="border-t border-[var(--border)] pt-4">
        <h3 className="text-sm font-black">动态上传用户组</h3>
        {config.groups.map((g,index)=><div key={index} className="my-2 grid gap-2 md:grid-cols-[1fr_1fr_2fr_auto]"><input aria-label="组 ID" className={fieldClass} value={g.id} onChange={e=>updateGroup(index,{id:e.target.value})}/><input aria-label="组名称" className={fieldClass} value={g.name} onChange={e=>updateGroup(index,{name:e.target.value})}/><input aria-label="组成员用户 ID" className={fieldClass} key={index+':members:'+revision} defaultValue={g.userIds.join(',')} onBlur={e=>updateGroup(index,{userIds:split(e.target.value)})}/><button type="button" onClick={()=>removeGroup(index)} className="text-xs text-red-600">移除</button></div>)}
        <button type="button" onClick={()=>setConfig(c=>({...c,groups:[...c.groups,{id:'group-'+Date.now(),name:'新用户组',userIds:[]}]}))} className="mt-2 border border-[var(--border)] px-3 py-2 text-xs">新增用户组</button>
      </div>
      <button type="button" onClick={()=>void save()} className="border border-[var(--primary)] bg-[var(--primary)] px-4 py-2 text-sm font-bold text-[var(--primary-foreground)]">{busy?'保存中':'保存动态图片设置'}</button>
    </fieldset>
    {message?<p role={error?'alert':'status'} className={error?'text-sm text-red-600':'text-sm text-[var(--muted)]'}>{message}</p>:null}
  </section>
}
