'use client'

import { AccountMediaAudio } from '@/components/WebAccountMedia'
import { useEffect,useState } from 'react'
type Song={id:string;title:string;artist:string;trackType:string|null;concertVersion:string|null;availableMs:number;MusicAlbum:{name:string}}
type Binding={song:Song;startMs:number;durationMs:number;enabled:boolean}
type Clip={revision:string;durationMs:number}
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
  const [clip,setClip]=useState<Clip|null>(null)
  const [message,setMessage]=useState('')
  const [searchBusy,setSearchBusy]=useState(false)
  const api='/api/admin/badges/'+encodeURIComponent(badgeId||'')+'/cd-music'
  function apply(b:Binding|null){
    setSong(b?.song||null);setStart(String((b?.startMs??0)/1000));setDuration(String((b?.durationMs??60000)/1000));setEnabled(b?.enabled??false)
    setSaved(Boolean(b));setSavedKey(b?JSON.stringify([b.song.id,b.startMs,b.durationMs,b.enabled]):'')
  }
  useEffect(()=>{
    if(!badgeId)return
    const controller=new AbortController()
    fetch(api,{cache:'no-store',signal:controller.signal}).then(async r=>{
      if(!r.ok)throw Error('读取失败')
      const v=await r.json();if(!controller.signal.aborted){apply(v.binding);setClip(v.clip||null)}
    }).catch(()=>{if(!controller.signal.aborted)setMessage('暂时无法读取配置')}).finally(()=>{if(!controller.signal.aborted)setBusy(false)})
    return()=>controller.abort()
  },[api,badgeId])
  useEffect(()=>{
    if(!badgeId||!q.trim())return
    const controller=new AbortController()
    const timer=setTimeout(()=>{
      setSearchBusy(true)
      fetch(api+'?q='+encodeURIComponent(q.trim()),{cache:'no-store',signal:controller.signal}).then(async r=>{
        if(!r.ok)throw Error('搜索失败')
        const v=await r.json();if(!controller.signal.aborted)setSongs(v.songs||[])
      }).catch(()=>{if(!controller.signal.aborted){setSongs([]);setMessage('歌曲搜索失败')}}).finally(()=>{if(!controller.signal.aborted)setSearchBusy(false)})
    },200)
    return()=>{clearTimeout(timer);controller.abort()}
  },[api,badgeId,q])
  const key=JSON.stringify([song?.id,Math.round(Number(start)*1000),Math.round(Number(duration)*1000),enabled])
  const clean=saved&&key===savedKey
  const valid=!!song&&song.availableMs>0&&start.trim()!==''&&duration.trim()!==''&&Number(start)>=0&&Number(duration)>0&&Number(duration)<=60&&
    Math.round((Number(start)+Number(duration))*1000)<=song.availableMs
  async function generate(){
    const r=await fetch(api+'/clip',{method:'POST'})
    const data=await r.json()
    if(!r.ok)throw Error(data.message||'试听片段生成失败')
    setClip({revision:data.revision,durationMs:data.durationMs})
    setMessage('已保存，可以试听')
  }
  async function persist(remove=false) {
    if(busy||!badgeId||(!remove&&!valid))return
    setBusy(true);setMessage('')
    try{
      if(!remove&&clean&&clip){setMessage('已保存，可以试听');return}
      const response=await fetch(api,{method:remove?'DELETE':'PUT',headers:{'Content-Type':'application/json'},body:remove?undefined:JSON.stringify({songId:song?.id,startMs:Math.round(Number(start)*1000),durationMs:Math.round(Number(duration)*1000),enabled})})
      const data=await response.json()
      if(!response.ok)throw Error(data.message||'保存失败')
      apply(data.binding);setClip(null)
      if(remove){setMessage('已解除绑定');return}
      if(!enabled){setMessage('已保存，试听已停用');return}
      setMessage('正在准备试听片段…')
      try{await generate()}catch(error){setMessage('已保存绑定，'+(error instanceof Error?error.message:'试听片段生成失败')+'，可重试')}
    }catch(error){setMessage(error instanceof Error?error.message:'保存失败')}
    finally{setBusy(false)}
  }
  async function retry(){
    if(busy||!clean||!enabled)return
    setBusy(true)
    try{await generate()}catch(error){setMessage(error instanceof Error?error.message:'试听片段生成失败')}
    finally{setBusy(false)}
  }
  if(!badgeId)return <p className="text-xs text-slate-500">保存勋章后即可绑定单曲。</p>
  return <section className="rounded-xl border border-slate-300 p-3 space-y-3">
    <h3 className="font-semibold">CD唱片音乐</h3>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/>启用试听</label>
    <label className="block text-xs">搜索歌曲、歌手或专辑<input value={q} disabled={busy} onChange={e=>{setQ(e.target.value);setSongs([]);setSearchBusy(false)}} className="block w-full rounded border p-2 mt-1" placeholder="输入关键词"/></label>
    {q.trim()&&<div className="max-h-44 overflow-auto divide-y rounded border">{searchBusy?<p className="p-2 text-xs">搜索中…</p>:songs.length?songs.map(s=>
      <button type="button" key={s.id} disabled={!s.availableMs} onClick={()=>{setSong(s);setQ('');setStart('0');setDuration(String(s.availableMs/1000));setEnabled(true)}} className="block w-full p-2 text-left text-sm disabled:opacity-50">{label(s)} · {s.availableMs?s.availableMs/1000+'秒试听':'暂无试听'}</button>):<p className="p-2 text-xs">未找到歌曲</p>}</div>}
    <p className="text-sm font-medium">{song?label(song):'未绑定单曲'}</p>
    <div className="grid grid-cols-2 gap-2"><label className="text-xs">起始（秒）<input type="number" min="0" step=".001" value={start} disabled={busy} onChange={e=>setStart(e.target.value)} className="block w-full rounded border p-2"/></label><label className="text-xs">时长（秒）<input type="number" min=".001" max="60" step=".001" value={duration} disabled={busy} onChange={e=>setDuration(e.target.value)} className="block w-full rounded border p-2"/></label></div>
    <p className="text-xs text-slate-500">现有试听范围：0–{(song?.availableMs??0)/1000} 秒 · 结束：{Number(start)+Number(duration)} 秒</p>
    <div className="flex gap-2"><button type="button" disabled={busy||!valid} onClick={()=>void persist()} className="admin-badge-list-button disabled:opacity-50">保存音乐配置</button>{saved&&<button type="button" disabled={busy} onClick={()=>void persist(true)} className="admin-badge-list-button">解除绑定</button>}</div>
    {clean&&enabled&&(clip?<AccountMediaAudio controls preload="none" className="w-full" src={api+'/clip/audio?revision='+encodeURIComponent(clip.revision)}/>:<button type="button" disabled={busy} className="admin-badge-list-button" onClick={()=>void retry()}>重试生成试听</button>)}
    {message&&<p role="status" className="text-xs">{message}</p>}
  </section>
}
