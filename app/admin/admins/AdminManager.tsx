'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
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
type Change = { userId:string; expectedVersion:string; expectedEnabled:boolean; enabled:boolean }
type BulkDrafts = Partial<Record<AdminPermissionKey, Record<string,Change>>>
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
  const [permissionKey,setPermissionKey]=useState<AdminPermissionKey>('post_manage')
  const [review,setReview]=useState(false)
  const [busy,setBusy]=useState(false)
  const actorAllowed=new Set(actorPermissions)
  const sorted=[...rows].sort(compareAdministratorUid)
  const visible=sorted.filter(user=>matchesAdmin(user,listQuery))
  const byId=new Map(rows.map(row=>[row.id,row]))
  const currentBulk=bulkDrafts[permissionKey] || {}
  const bulkChanges=Object.values(currentBulk)
  const added=bulkChanges.filter(change=>change.enabled).length
  const removed=bulkChanges.length-added

  const canChangeModule=(key:string)=>canManageUserRewardPermission || (key!=='user_reward_manage' && actorAllowed.has(key))
  const canChangeTarget=(user:AdminUser)=>user.id!==actorId && user.role!=='SUPER_ADMIN' &&
    (canManageUserRewardPermission || user.permissions.every(key=>actorAllowed.has(key)))
  const canRemoveTarget=(user:AdminUser)=>user.role==='ADMIN' && canChangeTarget(user) &&
    (canManageUserRewardPermission || !user.permissions.includes('user_reward_manage'))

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

  function toggleBulk(user:AdminUser, enabled:boolean) {
    if(!canChangeTarget(user)||!canChangeModule(permissionKey)||busy)return
    const prior=currentBulk[user.id]
    const baseline=prior?.expectedEnabled ?? user.permissions.includes(permissionKey)
    if(!prior && enabled!==baseline && bulkChanges.length>=MAX_CHANGES){setError('每次最多修改50名管理员，请先保存当前变更。');return}
    setReview(false)
    setBulkDrafts(current=>{
      const next={...(current[permissionKey]||{})}
      if(enabled===baseline)delete next[user.id]
      else next[user.id]={userId:user.id,expectedVersion:prior?.expectedVersion||user.version,expectedEnabled:baseline,enabled}
      return {...current,[permissionKey]:next}
    })
  }

  async function saveBulk(){
    if(busy||!review||!bulkChanges.length||!canChangeModule(permissionKey))return
    const key=permissionKey
    setBusy(true);setMessage('');setError('')
    try{
      const response=await fetch('/api/admin/admins/permissions/bulk',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({permissionKey:key,changes:bulkChanges})})
      const data=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(data.message||'批量保存失败')
      const updated=new Map<string,{userId:string;version:string;enabled:boolean}>((data.updated||[]).map((row:{userId:string;version:string;enabled:boolean})=>[row.userId,row]))
      setRows(current=>current.map(user=>{
        const row=updated.get(user.id)
        return row?{...user,version:row.version,permissions:row.enabled?[...new Set([...user.permissions,key])]:user.permissions.filter(value=>value!==key)}:user
      }))
      setBulkDrafts(current=>({...current,[key]:{}}));setReview(false);setMessage('功能权限已保存');router.refresh()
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
      <p className={styles.muted}>按管理员查看或按功能批量配置权限；现有管理员搜索与添加用户搜索相互独立。</p>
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
          <label className={styles.field}>选择功能<select value={permissionKey} onChange={event=>{setPermissionKey(event.target.value as AdminPermissionKey);setReview(false)}} disabled={busy}>
            {adminPermissionCategories.map(category=><optgroup key={category.title} label={category.title}>
              {category.items.map(item=><option key={item.key} value={item.key}>{item.label}{canChangeModule(item.key)?'':'（只读）'}</option>)}
            </optgroup>)}
          </select></label>
          <p className={styles.muted}>{adminPermissionGroups.find(item=>item.key===permissionKey)?.description}</p>
          <div className={styles.counts} role="status">当前已授权 {sorted.filter(user=>user.role==='SUPER_ADMIN'||user.permissions.includes(permissionKey)).length} 人 · 待新增 {added} · 待撤销 {removed}</div>
          {visible.map(user=>{
            const current=user.role==='SUPER_ADMIN'||user.permissions.includes(permissionKey)
            const change=currentBulk[user.id]
            const disabled=busy||!canChangeTarget(user)||!canChangeModule(permissionKey)
            return <label key={user.id} className={styles.bulkRow}>
              <input type="checkbox" checked={change?.enabled??current} disabled={disabled} onChange={event=>toggleBulk(user,event.target.checked)} aria-label={`${user.nickname} 的功能权限`} />
              <AdminIdentity user={user} compact/>
              <span className={styles.permissionState}>{change?(change.enabled?'待新增':'待撤销'):current?'已授权':'未授权'}{disabled&&!busy?' · 只读':''}</span>
            </label>
          })}
          {!visible.length?<p className={styles.muted}>没有符合条件的管理员；隐藏成员的待保存修改仍保留。</p>:null}
          <div className={styles.actions}>
            <button type="button" disabled={busy||!bulkChanges.length} onClick={()=>{setBulkDrafts(current=>({...current,[permissionKey]:{}}));setReview(false)}}>取消本功能修改</button>
            <button type="button" className={styles.primary} disabled={busy||!bulkChanges.length||!canChangeModule(permissionKey)} onClick={()=>setReview(true)}>统一保存（{bulkChanges.length}）</button>
          </div>
          {review?<div className={styles.confirmation} role="group" aria-label="确认批量权限修改">
            <h3>确认修改「{adminPermissionGroups.find(item=>item.key===permissionKey)?.label}」</h3>
            <p>仅变更下列 {bulkChanges.length} 名管理员（新增 {added}，撤销 {removed}），其他功能权限及隐藏未修改成员不变。</p>
            <ul>{bulkChanges.map(change=><li key={change.userId}>{byId.get(change.userId)?.nickname||'已不在名单的管理员'} · {change.enabled?'授予':'撤销'}</li>)}</ul>
            <div className={styles.actions}><button type="button" disabled={busy} onClick={()=>setReview(false)}>返回修改</button><button type="button" className={styles.primary} disabled={busy} onClick={()=>void saveBulk()}>{busy?'保存中…':'确认保存'}</button></div>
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
      <label className={styles.permission}><input type="checkbox" checked={superAdmin||draft.canPlayFullMusic} disabled={!canChange||!canManageMusic||busy} onChange={event=>onDraft({...draft,canPlayFullMusic:event.target.checked})}/><span><strong>允许完整播放音乐</strong><small>开启后，该管理员可播放 EasMusic 完整音频。</small></span></label>
      <div className={styles.permissionCategories}>
        {adminPermissionCategories.map(category=><details key={category.title} className={styles.permissionCategory} open={category.title==='审核管理'}>
          <summary>{category.title}<span>{superAdmin?category.items.length:category.items.filter(item=>draft.permissions.includes(item.key)).length} / {category.items.length}</span></summary>
          <div className={styles.permissionGrid}>{category.items.map(permission=><label key={permission.key} className={styles.permission}><input type="checkbox" checked={superAdmin||draft.permissions.includes(permission.key)} disabled={!canChange||!canChangeModule(permission.key)||busy}
            onChange={event=>onDraft({...draft,permissions:event.target.checked?[...new Set([...draft.permissions,permission.key])]:draft.permissions.filter(key=>key!==permission.key)})}/>
            <span><strong>{permission.label}</strong><small>{permission.description}</small></span></label>)}</div>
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
