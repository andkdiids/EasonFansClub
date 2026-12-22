'use client'
import { useEffect,useState } from 'react'
type Song={id:string;title:string;artist:string;trackType:string|null;concertVersion:string|null;duration:number|null;sourceAudioDurationMs:number|null;MusicAlbum:{name:string}}
type Binding={song:Song;startMs:number;durationMs:number;enabled:boolean}
const label=(s:Song)=>[s.title,s.artist,s.MusicAlbum.name,s.concertVersion||s.trackType].filter(Boolean).join(' · ')
export function BadgeCdMusicConfig({badgeId}:{badgeId?:string}) {
  const [song,setSong]=useState<Song|null>(null)
  const [start,setStart]=useState('0')
  const [duration,setDuration]=useState('60')
  const [enabled,setEnabled]=useState(false)
  const [q,setQ]=useState('')
  const [songs,setSongs]=useState<Song[]>([])
  const [busy,setBusy]=useState(true)
  const [saved,setSaved]=useState(false)
  const [savedKey,setSavedKey]=useState('')
  const [clip,setClip]=useState<{revision:string;durationMs:number}|null>(null)
  const [evidence,setEvidence]=useState('')
  const [expiry,setExpiry]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [message,setMessage]=useState('')
  const [searchBusy,setSearchBusy]=useState(false)
  const api='/api/admin/badges/'+encodeURIComponent(badgeId||'')+'/cd-music'
  function apply(b:Binding|null){
    setSong(b?.song||null);setStart(String((b?.startMs??0)/1000));setDuration(String((b?.durationMs??60000)/1000));setEnabled(b?.enabled??false);setSaved(Boolean(b));setSavedKey(b?JSON.stringify([b.song.id,b.startMs,b.durationMs,b.enabled]):'')
  }
  useEffect(()=>{
    if(!badgeId)return
    const controller=new AbortController()
    fetch(api,{cache:'no-store',signal:controller.signal}).then(async r=>{
      if(!r.ok)throw Error('读取失败')
      const v=await r.json();if(!controller.signal.aborted){apply(v.binding);setClip(v.clip||null)}
    }).catch(()=>{if(!controller.signal.aborted)setMessage('暂时无法读取配置')}).finally(()=>{if(!controller.signal.aborted)setBusy(false)})
    return ()=>controller.abort()
  },[api,badgeId])
  useEffect(()=>{
    if(!badgeId||!q.trim())return
    const c=new AbortController()
    const timer=setTimeout(()=>{
      setSearchBusy(true)
      fetch(api+'?q='+encodeURIComponent(q.trim()),{cache:'no-store',signal:c.signal}).then(async r=>{
        if(!r.ok)throw Error('搜索失败')
        const v=await r.json();if(!c.signal.aborted)setSongs(v.songs||[])
      }).catch(()=>{if(!c.signal.aborted){setSongs([]);setMessage('歌曲搜索失败')}}).finally(()=>{if(!c.signal.aborted)setSearchBusy(false)})
    },200)
    return ()=>{clearTimeout(timer);c.abort()}
  },[api,badgeId,q])
  async function persist(remove=false) {
    if(busy||!badgeId||(!remove&&!song))return
    setBusy(true);setMessage('')
    try {
      const response=await fetch(api,{method:remove?'DELETE':'PUT',headers:{'Content-Type':'application/json'},body:remove?undefined:JSON.stringify({songId:song?.id,startMs:Math.round(Number(start)*1000),durationMs:Math.round(Number(duration)*1000),enabled})})
      const data=await response.json()
      if(!response.ok)throw Error(data.message||'保存失败')
      apply(data.binding);setClip(null);setConfirmed(false);setMessage(remove?'已解除歌曲绑定':'已保存配置，播放仍需音源授权验证')
    }catch(error){setMessage(error instanceof Error?error.message:'保存失败')}
    finally{setBusy(false)}
  }
  const key=JSON.stringify([song?.id,Math.round(Number(start)*1000),Math.round(Number(duration)*1000),enabled])
  const clean=saved&&key===savedKey
  async function prepare(revoke=false){
    if(!clean||busy||(!revoke&&(!confirmed||!evidence.trim()||!expiry)))return
    setBusy(true);setMessage('')
    try {
      const startMs=Math.round(Number(start)*1000),endMs=startMs+Math.round(Number(duration)*1000)
      const r=await fetch(api+'/clip',{method:revoke?'DELETE':'POST',headers:{'Content-Type':'application/json'},
        body:revoke?undefined:JSON.stringify({approved:true,evidenceRef:evidence.trim(),startMs,endMs,expiresAtMs:new Date(expiry).getTime()})})
      const data=await r.json()
      if(!r.ok)throw Error(data.message||'试听准备失败')
      setClip(revoke?null:{revision:data.revision,durationMs:data.durationMs})
      setConfirmed(false);setMessage(revoke?'已撤销试听授权':'试听片段已生成，可试听核对')
    }catch(error){setMessage(error instanceof Error?error.message:'操作失败')}
    finally{setBusy(false)}
  }
  if(!badgeId)return <p className="text-xs text-slate-500">保存勋章后即可绑定单曲。</p>
  return <section className="rounded-xl border border-slate-300 p-3 space-y-3">
    <h3 className="font-semibold">CD唱片音乐</h3>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/>启用试听（授权通过后生效）</label>
    <label className="block text-xs">搜索歌曲、歌手或专辑<input value={q} disabled={busy} onChange={e=>{setQ(e.target.value);setSongs([]);setSearchBusy(false)}} className="block w-full rounded border p-2 mt-1" placeholder="输入关键词"/></label>
    {q.trim()&&<div className="max-h-44 overflow-auto divide-y rounded border">{searchBusy?<p className="p-2 text-xs">搜索中…</p>:songs.length?songs.map(s=><button type="button" key={s.id} onClick={()=>{setSong(s);setQ('');setStart('0');const max=s.sourceAudioDurationMs??(s.duration??0)*1000;setDuration(String(Math.min(60,max/1000)||60))}} className="block w-full p-2 text-left text-sm">{label(s)}</button>):<p className="p-2 text-xs">未找到歌曲</p>}</div>}
    <p className="text-sm font-medium">{song?label(song):'未绑定单曲'}</p>
    <div className="grid grid-cols-2 gap-2"><label className="text-xs">起始（秒）<input type="number" min="0" step=".001" value={start} disabled={busy} onChange={e=>setStart(e.target.value)} className="block w-full rounded border p-2"/></label><label className="text-xs">时长（秒）<input type="number" min=".001" max="60" step=".001" value={duration} disabled={busy} onChange={e=>setDuration(e.target.value)} className="block w-full rounded border p-2"/></label></div>
    <p className="text-xs text-slate-500">结束：{Number(start)+Number(duration)} 秒 · {clean&&clip?'已生成授权试听片段':'音源授权待核验'}</p>
    <div className="flex gap-2"><button type="button" disabled={busy||!song||!start.trim()||!duration.trim()||Number(start)<0||Number(duration)<=0||Number(duration)>60} onClick={()=>void persist()} className="admin-badge-list-button disabled:opacity-50">保存音乐配置</button>{saved&&<button type="button" disabled={busy} onClick={()=>void persist(true)} className="admin-badge-list-button">解除绑定</button>}</div>
    {clean&&enabled&&<details className="rounded border p-2 text-xs">
      <summary className="cursor-pointer font-medium">试听授权与片段预览</summary>
      {clip?<div className="space-y-2 mt-2"><audio controls preload="none" className="w-full" src={api+'/clip/audio?revision='+encodeURIComponent(clip.revision)}/>
        <button type="button" disabled={busy} onClick={()=>void prepare(true)} className="admin-badge-list-button">撤销试听授权</button></div>:<div className="space-y-2 mt-2">
        <label className="block">授权凭证或记录编号<input value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={250} className="block w-full rounded border p-2"/></label>
        <label className="block">授权有效期至<input type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)} className="block w-full rounded border p-2"/></label>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>我已核实该音源允许在CD唱片机播放目前配置的片段</label>
        <button type="button" className="admin-badge-list-button disabled:opacity-50" disabled={busy||!confirmed||!evidence.trim()||!expiry} onClick={()=>void prepare()}>生成授权试听片段</button>
      </div>}
    </details>}
    {message&&<p role="status" className="text-xs">{message}</p>}
  </section>
}
