'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useRef } from 'react'
import { adminPermissionCategories, adminPermissionGroups } from '@/lib/admin-permission-config'
import type { AdminPermissionKey } from '@/lib/admin-permission-config'
import styles from './AdminManager.module.css'

type AdminUser = {
  id: string
  uid: number
  nickname: string
  displayName: string | null
  avatarUrl: string | null
  email: string | null
  phone: string | null
  role: string
  createdAt: string | Date
  version: string
  permissions: string[]
  canPlayFullMusic: boolean
}
type SearchUser = AdminUser & { status: string }
type AdminLog = { id:string; action:string; reason:string|null; createdAt:string|Date; adminName:string; targetName:string|null }
type PersonDraft = { expectedVersion:string; permissions:string[]; canPlayFullMusic:boolean }
type Delta = { permissionKey:AdminPermissionKey; expectedEnabled:boolean; enabled:boolean }
type TargetDraft = { userId:string; expectedVersion:string; baseline:string[]; changes:Partial<Record<AdminPermissionKey,Delta>> }
type BulkDrafts = Record<string,TargetDraft>
const MAX_CHANGES = 50

export function compareAdministratorUid(left: AdminUser, right: AdminUser) { return left.uid - right.uid || left.id.localeCompare(right.id) }

function currentDraft(user:AdminUser):PersonDraft {
  return { expectedVersion:user.version, permissions:[...user.permissions],canPlayFullMusic:user.canPlayFullMusic }
}

function matchesAdmin(user:AdminUser, query:string) {
  const q=query.trim().toLocaleLowerCase()
  if(!q)return true
  if(/^\d+$/.test(q) && Number(q)===user.uid)return true
  return [user.nickname,user.displayName,user.email,user.phone,String(user.uid).padStart(5,'0')].some(value=>value?.toLocaleLowerCase().includes(q))
}

export function AdminManager({
  admins, searchUsers, query, logs, canManageUserRewardPermission, actorId, actorPermissions,
}: Readonly<{ admins:AdminUser[]; searchUsers:SearchUser[]; query:string; logs:AdminLog[]; canManageUserRewardPermission:boolean; actorId:string; actorPermissions:string[] }>) {
  const router=useRouter()
  const [rows,setRows]=useState(admins)
  useEffect(()=>setRows(admins),[admins])
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [submittingId,setSubmittingId]=useState('')
  const [mode,setMode]=useState<'person'|'module'>('person')
  const [listQuery,setListQuery]=useState('')
  const [addQuery,setAddQuery]=useState(query)
  const [expanded,setExpanded]=useState<Set<string>>(()=>new Set())
  const [drafts,setDrafts]=useState<Record<string,PersonDraft>>({})
  const [bulkDrafts,setBulkDrafts]=useState<BulkDrafts>({})
  const [selectedKeys,setSelectedKeys]=useState<AdminPermissionKey[]>([])
  const [review,setReview]=useState(false)
  const [busy,setBusy]=useState(false)
  const actorAllowed=new Set(actorPermissions)
  const sorted=[...rows].sort(compareAdministratorUid)
  const visible=sorted.filter(user=>matchesAdmin(user,listQuery))
  const byId=new Map(rows.map(row=>[row.id,row]))
  const bulkChanges=Object.values(bulkDrafts).map(({userId,expectedVersion,changes})=>({userId,expectedVersion,permissions:Object.values(changes).filter((delta):delta is Delta=>!!delta)}))
  const deltas=bulkChanges.flatMap(change=>change.permissions)
  const added=deltas.filter(change=>change.enabled).length
  const removed=deltas.length-added
  const labels=new Map(adminPermissionGroups.map(item=>[item.key,item.label]))

  const canChangeModule=(key:string)=>canManageUserRewardPermission || (key!=='user_reward_manage' && actorAllowed.has(key))
  const canChangeTarget=(user:AdminUser)=>user.id!==actorId && user.role!=='SUPER_ADMIN' &&
    (canManageUserRewardPermission || user.permissions.every(key=>actorAllowed.has(key)))
  const canRemoveTarget=(user:AdminUser)=>user.role==='ADMIN' && canChangeTarget(user) &&
    (canManageUserRewardPermission || !user.permissions.includes('user_reward_manage'))
  const activeKeys=selectedKeys.filter(canChangeModule)
  const eligible=sorted.filter(user=>user.role==='ADMIN'&&canChangeTarget(user))
  const eligibleVisible=eligible.filter(user=>matchesAdmin(user,listQuery))
  const canSaveBulk=bulkChanges.every(change=>{const user=byId.get(change.userId);return !!user&&user.role==='ADMIN'&&canChangeTarget(user)&&change.permissions.every(permission=>canChangeModule(permission.permissionKey))})
  const effective=(user:AdminUser,key:AdminPermissionKey)=>user.role==='SUPER_ADMIN'||(bulkDrafts[user.id]?.changes[key]?.enabled??(bulkDrafts[user.id]?.baseline??user.permissions).includes(key))

  function setDraft(user:AdminUser, next:PersonDraft) {
    setDrafts(current=>({...current,[user.id]:next}))
  }
  function cancelDraft(userId:string) {
    setDrafts(current=>{const next={...current};delete next[userId];return next})
  }
  function toggleExpanded(userId:string) {
    setExpanded(current=>{const next=new Set(current);if(next.has(userId))next.delete(userId);else next.add(userId);return next})
  }
  function showAdmin(user:AdminUser){
    setMode('person');setListQuery(String(user.uid));setExpanded(current=>new Set(current).add(user.id));setReview(false)
  }

  async function saveAdmin(user:AdminUser, draft:PersonDraft) {
    if (busy || !canChangeTarget(user))return
    if (!window.confirm('确认保存该管理员的权限修改？'))return
    setBusy(true);setSubmittingId(user.id);setMessage('');setError('')
    try {
      const response=await fetch('/api/admin/admins',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({userId:user.id,permissions:draft.permissions,canPlayFullMusic:draft.canPlayFullMusic,expectedVersion:draft.expectedVersion})})
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.message||'操作失败')
      const updated:AdminUser={...user,role:'ADMIN',permissions:data.permissions,canPlayFullMusic:data.canPlayFullMusic,version:data.version}
      setRows(current=>[...current.filter(item=>item.id!==user.id),updated])
      cancelDraft(user.id)
      setMessage('管理员权限已保存');router.refresh()
    }catch(reason){setError(reason instanceof Error?reason.message:'网络异常，未确认保存；草稿仍保留')}
    finally{setSubmittingId('');setBusy(false)}
  }

  async function removeAdmin(user:AdminUser) {
    if (busy || !canRemoveTarget(user) || !window.confirm('确认取消该用户的管理员身份吗？'))return
    setBusy(true);setSubmittingId(user.id);setMessage('');setError('')
    try {
      const response=await fetch(`/api/admin/admins/${encodeURIComponent(user.id)}?expectedVersion=${encodeURIComponent(user.version)}`,{method:'DELETE'})
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.message||'操作失败')
      setRows(current=>current.filter(item=>item.id!==user.id))
      cancelDraft(user.id);setMessage('管理员身份已取消');router.refresh()
    }catch(reason){setError(reason instanceof Error?reason.message:'网络异常，请刷新核对')}
    finally{setSubmittingId('');setBusy(false)}
  }

  function toggleFeatures(key:AdminPermissionKey, selected:boolean) {
    if(busy||!canChangeModule(key))return
    setReview(false)
    setSelectedKeys(current=>selected?[...new Set([...current,key])]:current.filter(item=>item!==key))
  }

  function applyBulk(users:readonly AdminUser[], enabled:boolean) {
    if(busy||!activeKeys.length||users.some(user=>user.role!=='ADMIN'||!canChangeTarget(user)))return
    const next={...bulkDrafts}
    for(const user of users){
      const saved=next[user.id]
      const draft=saved?{...saved,changes:{...saved.changes}}:{userId:user.id,expectedVersion:user.version,baseline:[...user.permissions],changes:{} as TargetDraft['changes']}
      for(const permissionKey of activeKeys){
        const expectedEnabled=draft.baseline.includes(permissionKey)
        if(enabled===expectedEnabled)delete draft.changes[permissionKey]
        else draft.changes[permissionKey]={permissionKey,expectedEnabled,enabled}
      }
      if(Object.keys(draft.changes).length)next[user.id]=draft
      else delete next[user.id]
    }
    if(Object.keys(next).length>MAX_CHANGES){setError('每次最多修改50名管理员，请先保存当前变更。');return}
    setBulkDrafts(next);setReview(false);setError('')
  }

  async function saveBulk(){
    if(busy||!review||!bulkChanges.length||!canSaveBulk)return
    const keys=[...new Set(deltas.map(delta=>delta.permissionKey))]
    const one=keys.length===1?keys[0]:null
    const payload=one?{permissionKey:one,changes:bulkChanges.map(({userId,expectedVersion,permissions})=>({userId,expectedVersion,expectedEnabled:permissions[0].expectedEnabled,enabled:permissions[0].enabled}))}:{changes:bulkChanges}
    setBusy(true);setMessage('');setError('')
    try{
      const response=await fetch('/api/admin/admins/permissions/bulk',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.message||'批量保存失败')
      const updated=new Map<string,{userId:string;version:string;enabled?:boolean;permissions?:{permissionKey:AdminPermissionKey;enabled:boolean}[]}>((data.updated||[]).map((row:{userId:string;version:string;enabled?:boolean;permissions?:{permissionKey:AdminPermissionKey;enabled:boolean}[]})=>[row.userId,row]))
      setRows(current=>current.map(user=>{
        const row=updated.get(user.id)
        if(!row)return user
        const permissions=new Set(user.permissions)
        const changes=one?[{permissionKey:one,enabled:row.enabled===true}]:(row.permissions??[])
        for(const change of changes){if(change.enabled)permissions.add(change.permissionKey);else permissions.delete(change.permissionKey)}
        return {...user,version:row.version,permissions:[...permissions]}
      }))
      setBulkDrafts({});setReview(false);setMessage('功能权限已保存');router.refresh()
    }catch(reason){setError(reason instanceof Error?reason.message:'网络异常，未确认保存；草稿仍保留')}
    finally{setBusy(false)}
  }

  const personCard=(user:AdminUser,adding=false)=>{
    const draft=drafts[user.id]||currentDraft(user)
    return <PermissionCard key={user.id} user={user} draft={draft} expanded={expanded.has(user.id)} dirty={!!drafts[user.id]}
      canChange={canChangeTarget(user)} canChangeModule={canChangeModule} canManageMusic={canManageUserRewardPermission}
      busy={busy} saving={submittingId===user.id} actionLabel={adding?'设置为管理员':'保存权限'}
      onExpand={()=>toggleExpanded(user.id)} onDraft={next=>setDraft(user,next)} onCancel={()=>cancelDraft(user.id)}
      onSave={()=>void saveAdmin(user,draft)} onRemove={!adding&&canRemoveTarget(user)?()=>void removeAdmin(user):undefined}/>
  }

  return <div className={styles.manager}>
    <section className={styles.panel}>
      <p className={styles.kicker}>Admin Manage</p><h1>管理员管理</h1>

      {message?<p className={styles.success} role="status">{message}</p>:null}
      {error?<div className={styles.error} role="alert"><span>{error}；未确认的修改仍保留。</span><button type="button" onClick={()=>router.refresh()}>刷新名单</button></div>:null}
    </section>
    <section className={styles.panel}>
      <h2>管理员列表 <small>{rows.length} 人</small></h2>
      <div className={styles.tabs} role="group" aria-label="管理员管理方式">
        <button type="button" aria-pressed={mode==='person'} onClick={()=>{setMode('person');setReview(false)}}>按管理员查看</button>
        <button type="button" aria-pressed={mode==='module'} onClick={()=>{setMode('module');setReview(false)}}>按功能管理</button>
      </div>
      <label className={styles.field}>搜索现有管理员<input value={listQuery} onChange={event=>setListQuery(event.target.value)} placeholder="UID / 昵称 / 手机号 / 邮箱" /></label>
      {mode==='person'?<div className={styles.list}>{visible.map(user=>personCard(user))}{!visible.length?<p className={styles.muted}>没有符合条件的管理员。</p>:null}</div>:
        <div className={styles.list}>
          <div className={styles.featurePicker}>
            <h3>选择功能 <small>{activeKeys.length} 项</small></h3>
            <div className={styles.permissionCategories}>
              {adminPermissionCategories.map(category=>({...category,items:category.items.filter(item=>canChangeModule(item.key))})).filter(category=>category.items.length).map(category=><details key={category.title} className={styles.permissionCategory} open={category.title==='审核管理'||category.items.some(item=>activeKeys.includes(item.key))||undefined}>
                <summary>{category.title}<span>{category.items.filter(item=>activeKeys.includes(item.key)).length} / {category.items.length}</span></summary>
                <div className={styles.permissionGrid}>{category.items.map(item=><label key={item.key} className={styles.permission}><input type="checkbox" aria-label={item.label} checked={activeKeys.includes(item.key)} disabled={busy} onChange={event=>toggleFeatures(item.key,event.target.checked)} /><strong>{item.label}</strong></label>)}</div>
              </details>)}
            </div>
          </div>
          <div className={styles.bulkToolbar}>
            <span className={styles.counts} role="status">已授权全部所选功能 {activeKeys.length?sorted.filter(user=>user.role==='SUPER_ADMIN'||activeKeys.every(key=>user.permissions.includes(key))).length:0} 人 · 待新增 {added} · 待撤销 {removed}</span>
            <button type="button" disabled={busy||!activeKeys.length||!eligible.length} onClick={()=>applyBulk(eligible,true)}>全选可修改管理员（{eligible.length}）</button>
            {listQuery.trim()?<button type="button" disabled={busy||!activeKeys.length||!eligibleVisible.length} onClick={()=>applyBulk(eligibleVisible,true)}>全选当前搜索结果（{eligibleVisible.length}）</button>:null}
          </div>
          {visible.map(user=>{
            const enabledCount=activeKeys.filter(key=>effective(user,key)).length
            const current=activeKeys.length>0&&enabledCount===activeKeys.length
            const mixed=enabledCount>0&&!current
            const disabled=busy||!activeKeys.length||user.role!=='ADMIN'||!canChangeTarget(user)
            const changes=Object.values(bulkDrafts[user.id]?.changes||{}).filter((delta):delta is Delta=>!!delta)
            const grants=changes.filter(change=>change.enabled).length,revoke=changes.length-grants
            return <div key={user.id} className={styles.bulkRow}>
              <label className={styles.bulkIdentity}>
                <BulkSelection checked={current} mixed={mixed} disabled={disabled} label={user.nickname+' 的功能权限'} onChange={enabled=>applyBulk([user],enabled)}/>
                <AdminIdentity user={user} compact/>
                <span className={styles.permissionState}>{enabledCount} / {activeKeys.length}{grants?' · 待新增 '+grants:''}{revoke?' · 待撤销 '+revoke:''}{disabled&&!busy?' · 只读':''}</span>
              </label>
              {mixed&&!disabled?<button type="button" onClick={()=>applyBulk([user],false)} aria-label={user.nickname+' 撤销所选功能'}>撤销所选</button>:null}
            </div>
          })}
          {!visible.length?<p className={styles.muted}>没有符合条件的管理员。</p>:null}
          <div className={styles.actions}>
            <button type="button" disabled={busy||!bulkChanges.length} onClick={()=>{setBulkDrafts({});setReview(false)}}>取消批量修改</button>
            <button type="button" className={styles.primary} disabled={busy||!bulkChanges.length||!canSaveBulk} onClick={()=>setReview(true)}>统一保存（{bulkChanges.length}）</button>
          </div>
          {review?<div className={styles.confirmation} role="group" aria-label="确认批量权限修改">
            <h3>确认批量权限修改</h3>
            <p>{bulkChanges.length} 名管理员 · {deltas.length} 项具体变更（新增 {added}，撤销 {removed}）</p>
            <ul>{bulkChanges.map(change=><li key={change.userId}><strong>{byId.get(change.userId)?.nickname||'已不在名单的管理员'}</strong>{change.permissions.map(permission=><span key={permission.permissionKey} className={styles.delta}>{permission.enabled?'授予':'撤销'} · {labels.get(permission.permissionKey)}</span>)}</li>)}</ul>
            <div className={styles.actions}><button type="button" disabled={busy} onClick={()=>setReview(false)}>返回修改</button><button type="button" className={styles.primary} disabled={busy||!canSaveBulk} onClick={()=>void saveBulk()}>{busy?'保存中…':'确认保存'}</button></div>
          </div>:null}
        </div>}
    </section>
    <section className={styles.panel}>
      <h2>添加管理员</h2>
      <form className={styles.searchForm} onSubmit={event=>{event.preventDefault();router.push('/admin/admins?q='+encodeURIComponent(addQuery.trim()))}}>
        <input aria-label="搜索可添加的用户" value={addQuery} onChange={event=>setAddQuery(event.target.value)} placeholder="输入 UID / 昵称 / 手机号 / 邮箱搜索" />
        <button className={styles.primary}>搜索用户</button>
      </form>
      {query?<div className={styles.list}>{searchUsers.length?searchUsers.map(user=>{
        const existing=byId.get(user.id)
        return existing||user.role==='ADMIN'||user.role==='SUPER_ADMIN'?<article key={user.id} className={styles.bulkRow}><AdminIdentity user={existing||user}/><button type="button" disabled={!existing} onClick={()=>existing&&showAdmin(existing)}>已是管理员 · 管理权限</button></article>:personCard(user,true)
      }):<p className={styles.muted}>没有找到可设置的 active 用户。</p>}</div>:null}
    </section>
    <section className={styles.panel}><h2>管理员操作记录</h2>
      <div className={styles.list}>{logs.map(log=><div key={log.id} className={styles.log}><strong>{log.adminName} · {log.action}</strong><p>目标：{log.targetName||'无'} · {new Date(log.createdAt).toLocaleString('zh-CN',{hour12:false})}</p>{log.reason?<p>{log.reason}</p>:null}</div>)}
      {!logs.length?<p className={styles.muted}>暂无操作记录。</p>:null}</div>
    </section>
  </div>
}

function BulkSelection({checked,mixed,disabled,label,onChange}:Readonly<{checked:boolean;mixed:boolean;disabled:boolean;label:string;onChange:(enabled:boolean)=>void}>){
  const input=useRef<HTMLInputElement>(null)
  useEffect(()=>{if(input.current)input.current.indeterminate=mixed},[mixed])
  return <input ref={input} type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={event=>onChange(event.target.checked)}/>
}

function AdminIdentity({user,compact=false}:Readonly<{user:AdminUser;compact?:boolean}>){
  return <span className={styles.identity}>
    <span className={styles.avatar}>{user.avatarUrl?/* eslint-disable-next-line @next/next/no-img-element */ <img src={user.avatarUrl} alt="" loading="lazy"/>:user.nickname.slice(0,1)}</span>
    <span className={styles.identityText}><strong>{user.nickname}</strong><small>UID {String(user.uid).padStart(5,'0')} · {user.role}</small>{!compact?<small>{user.email||'未绑定邮箱'} · {user.phone||'未绑定手机号'}</small>:null}</span>
  </span>
}

function PermissionCard({user,draft,expanded,dirty,canChange,canChangeModule,canManageMusic,busy,saving,actionLabel,onExpand,onDraft,onCancel,onSave,onRemove}:Readonly<{
  user:AdminUser;draft:PersonDraft;expanded:boolean;dirty:boolean;canChange:boolean;canChangeModule:(key:string)=>boolean;canManageMusic:boolean;busy:boolean;saving:boolean;actionLabel:string;
  onExpand:()=>void;onDraft:(draft:PersonDraft)=>void;onCancel:()=>void;onSave:()=>void;onRemove?:()=>void;
}>){
  const superAdmin=user.role==='SUPER_ADMIN'
  return <article className={styles.personCard}>
    <button className={styles.personHeader} type="button" onClick={onExpand} aria-expanded={expanded}>
      <AdminIdentity user={user}/><span className={styles.permissionState}>{dirty?'未保存 · ':''}{superAdmin?'全部功能':user.permissions.length+' 项权限'} {expanded?'收起 ▴':'展开 ▾'}</span>
    </button>
    {expanded?<div className={styles.personBody}>
      <p className={styles.muted}>创建时间：{new Date(user.createdAt).toLocaleString('zh-CN',{hour12:false})}{!canChange?' · 当前账号仅可查看':''}</p>
      <label className={styles.permission}><input type="checkbox" checked={superAdmin||draft.canPlayFullMusic} disabled={!canChange||!canManageMusic||busy} onChange={event=>onDraft({...draft,canPlayFullMusic:event.target.checked})}/><span><strong>允许完整播放音乐</strong></span></label>
      <div className={styles.permissionCategories}>
        {adminPermissionCategories.map(category=><details key={category.title} className={styles.permissionCategory} open={category.title==='审核管理'}>
          <summary>{category.title}<span>{superAdmin?category.items.length:category.items.filter(item=>draft.permissions.includes(item.key)).length} / {category.items.length}</span></summary>
          <div className={styles.permissionGrid}>{category.items.map(permission=><label key={permission.key} className={styles.permission}><input type="checkbox" checked={superAdmin||draft.permissions.includes(permission.key)} disabled={!canChange||!canChangeModule(permission.key)||busy}
            onChange={event=>onDraft({...draft,permissions:event.target.checked?[...new Set([...draft.permissions,permission.key])]:draft.permissions.filter(key=>key!==permission.key)})}/>
            <span><strong>{permission.label}</strong></span></label>)}</div>
        </details>)}
      </div>
      <div className={styles.actions}>
        {dirty?<button type="button" disabled={busy} onClick={onCancel}>撤销本次修改</button>:null}
        {onRemove?<button type="button" className={styles.danger} disabled={busy} onClick={onRemove}>取消管理员</button>:null}
        <button type="button" className={styles.primary} disabled={!canChange||busy||(!dirty&&user.role==='ADMIN')} onClick={onSave}>{superAdmin?'超级管理员':saving?'保存中…':actionLabel}</button>
      </div>
    </div>:null}
  </article>
}
