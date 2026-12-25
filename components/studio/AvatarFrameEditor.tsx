'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react'
import { SafeAvatar } from '@/components/SafeAvatar'
import { AvatarFramePreview } from '@/components/avatar/AvatarFramePreview'
import { EDITOR_FRAME_PLACEMENT, emptyFrameDocument } from '@/lib/studio/frame-document'
import { downloadFrameTemplate } from '@/lib/studio/frame-template'
import { within } from '@/lib/studio/frame-workspace-geometry'
import { webAccountDocumentDraftGuard,type AccountDraftStatus } from '@/lib/web-account-draft-guard'
import { useAvatarFrameWorkspace } from './use-avatar-frame-workspace'
import styles from './avatar-frame-workbench.module.css'

type Workspace = ReturnType<typeof useAvatarFrameWorkspace>
type LibraryTab = 'body' | 'decorations' | 'uploads'
type Panel = 'materials' | 'properties' | 'layers'
type AvatarProps = { avatarUrl?: string | null; viewerUid?: number;viewerId?:string; projectId?: string; fresh?: string }

function Dropzone({ kind, accept, title, subtitle, onFiles }: {
  kind: 'body' | 'decorations'; accept: string; title: string; subtitle: string; onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  function drop(event: DragEvent) {
    event.preventDefault(); setOver(false)
    onFiles(Array.from(event.dataTransfer.files))
  }
  return <div className={styles.dropzone} data-over={over}
    onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
    <input ref={input} className={styles.hiddenInput} type="file" tabIndex={-1} aria-label={kind === 'body' ? '上传主体' : '上传PNG挂件'}
      accept={accept} multiple={kind === 'decorations'} onChange={event => { onFiles(Array.from(event.currentTarget.files || [])); event.currentTarget.value = '' }} />
    <button type="button" className={styles.dropButton} onClick={() => input.current?.click()}>
      <span className={styles.uploadMark} aria-hidden="true">↑</span>
      <strong>{title}</strong><span>点击选择，或把图片拖到这里</span><small>{subtitle}</small>
    </button>
  </div>
}

function AssetImage({ url }: { url?: string }) {
  if (!url) return <span className={styles.assetBlank} aria-hidden="true">▧</span>
  // eslint-disable-next-line @next/next/no-img-element -- local, revoked Blob URL; no image proxy.
  return <img className={styles.assetImage} src={url} alt="" draggable={false} />
}

function Materials({ w, tab, setTab }: { w: Workspace; tab: LibraryTab; setTab: (tab: LibraryTab) => void }) {
  const tabs: [LibraryTab,string][] = [['body','主体素材'],['decorations','装饰挂件'],['uploads','我的上传']]
  const body = w.doc.layers.find(row => row.kind === 'BODY')
  const selectedAssets = tab === 'uploads' ? Object.keys(w.sources)
    : w.doc.layers.filter(row => row.kind === (tab === 'body' ? 'BODY' : 'DECORATION')).map(row => row.assetId).filter((id,i,all) => all.indexOf(id) === i)
  return <fieldset disabled={!w.editable} className={styles.cleanFieldset}>
    <header className={styles.panelHeader}><span className={styles.kicker}>01 / MATERIALS</span><h2>素材库</h2><p>添加主体和可独立调整的挂件。</p></header>
    <div role="tablist" aria-label="素材类型" className={styles.tabs}>
      {tabs.map(([id,label],index) => <button type="button" role="tab" key={id} aria-selected={tab === id} aria-controls={'frame-assets-' + id}
        id={'frame-tab-' + id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
          if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
          event.preventDefault(); setTab(tabs[next][0]); document.getElementById('frame-tab-' + tabs[next][0])?.focus()
        }}>{label}</button>)}
    </div>
    <div role="tabpanel" id={'frame-assets-' + tab} aria-labelledby={'frame-tab-' + tab} className={styles.panelBody}>
      {tab === 'body' && <>
        <label className={styles.field}>制作模式<select aria-label="制作模式" value={w.doc.mode} onChange={event => {
          w.change({ ...w.doc, mode: event.target.value as typeof w.doc.mode })
          w.setMessage('已切换制作模式。原始素材、位置和挂件均保留。')
        }}><option value="FREE_PNG">自由 PNG</option><option value="AUTO_CROP">自动裁剪</option></select></label>
        <Dropzone kind="body" accept={w.doc.mode === 'FREE_PNG' ? 'image/png' : 'image/png,image/jpeg,image/webp'}
          title={body ? '替换主体素材' : '上传主体素材'} subtitle={w.doc.mode === 'FREE_PNG' ? '透明 PNG，单张不超过 2 MB' : 'PNG / JPG / WebP，单张不超过 2 MB'}
          onFiles={files => void w.upload(files, 'BODY')} />
        <p className={styles.muted}>{w.doc.mode === 'FREE_PNG' ? '已有透明图？自由模式保留原始透明区域，不做强制裁切。' : '先移动或放大主体，再执行圆环裁剪。挂件不会被裁剪。'}</p>
        {w.doc.mode === 'AUTO_CROP' && <div className={styles.cropBox}>
          <button type="button" data-variant="outline" onClick={() => w.change({ ...w.doc, cropEnabled: !w.doc.cropEnabled })}>{w.doc.cropEnabled ? '撤销圆环裁剪' : '执行圆环裁剪'}</button>
          <label className={styles.field}>外框厚度 · {w.doc.ringThickness}px<input type="range" min={1} max={102} value={w.doc.ringThickness} onChange={event => w.change({ ...w.doc, ringThickness: Number(event.target.value) })} /></label>
        </div>}
      </>}
      {tab === 'decorations' && <Dropzone kind="decorations" accept="image/png" title="上传 PNG 挂件" subtitle="支持多张透明 PNG，单张不超过 2 MB"
        onFiles={files => void w.upload(files, 'DECORATION')} />}
      {w.uploading && <p role="status" className={styles.muted}>正在读取素材…</p>}
      {selectedAssets.length > 0 ? <div className={styles.assetList}>{selectedAssets.map(id => {
        const asset = w.assets.get(id), current = w.doc.layers.find(row => row.assetId === id)
        const name = w.labels[id] || current?.name || '我的素材'
        return <details key={id} className={styles.assetRow}>
          <summary><AssetImage url={asset?.url} /><span><strong>{name}</strong><small>{asset ? '已就绪 · ' + asset.width + ' × ' + asset.height : '正在读取或不可用'}</small></span></summary>
          <div className={styles.assetActions}>
            {current ? <button type="button" onClick={() => w.setSelected(current.id)}>选中图层</button> : <button type="button" onClick={() => w.reuse(id)}>放到画布</button>}
            {current && tab === 'body' ? <button type="button" disabled={current.locked} onClick={() => w.remove(current.id)}>删除主体</button> : null}
            {!current ? <button type="button" onClick={() => w.forgetAsset(id)}>移除素材</button> : null}
          </div>
        </details>
      })}</div> : <p className={styles.muted}>{tab === 'uploads' ? '当前草稿还没有上传素材。' : '添加图片后，可从这里查看素材与尺寸。'}</p>}
      <div className={styles.templateLinks}>
        <button type="button" data-variant="text" onClick={() => void downloadFrameTemplate(true)}>下载参考模板</button>
        <button type="button" data-variant="text" onClick={() => void downloadFrameTemplate(false)}>下载透明模板</button>
      </div>
    </div>
  </fieldset>
}

function NumberField({ label, value, min, max, step, update }: {
  label: string; value: number; min: number; max: number; step?: number; update: (value: number) => void
}) {
  const [entry, setEntry] = useState<string | null>(null)
  const formatted = String(Number(value.toFixed(2)))
  return <label className={styles.field}>{label}<input type="number" min={min} max={max} step={step ?? 1}
    value={entry ?? formatted} onFocus={() => setEntry(formatted)} onBlur={() => setEntry(null)}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
    onChange={event => {
      setEntry(event.currentTarget.value)
      const next = event.currentTarget.valueAsNumber
      if (Number.isFinite(next) && next >= min && next <= max) update(next)
    }} /></label>
}

function Properties({ w }: { w: Workspace }) {
  const layer = w.active, size = w.size
  return <section className={styles.inspectorSection} aria-label="选中图层属性">
    <header className={styles.panelHeader}><span className={styles.kicker}>03 / INSPECTOR</span><h2>图层属性</h2></header>
    {layer ? <fieldset key={layer.id} className={styles.propertyFields} disabled={layer.locked || !w.editable}>
      <legend className={styles.muted}>{layer.kind === 'BODY' ? '头像框主体' : '装饰挂件'}{layer.locked ? ' · 已锁定' : ''}</legend>
      <label className={styles.field}>图层名称<input maxLength={120} value={layer.name} onChange={event => w.patch({ name: event.target.value })} /></label>
      <div className={styles.numericGrid}>
        <NumberField label="X 坐标" value={layer.x} min={-4096} max={5120} update={x => w.patch({ x })} />
        <NumberField label="Y 坐标" value={layer.y} min={-4096} max={5120} update={y => w.patch({ y })} />
        {size && <><NumberField label="宽度 (px)" value={size.width} min={0.01} max={163840} update={width => w.patch({ scale: within(layer.scale * width / size.width, .01, 16) })} />
          <NumberField label="高度 (px)" value={size.height} min={0.01} max={163840} update={height => w.patch({ scale: within(layer.scale * height / size.height, .01, 16) })} /></>}
        <NumberField label="缩放 (%)" value={layer.scale * 100} min={1} max={1600} step={0.1} update={scale => w.patch({ scale: scale / 100 })} />
        <NumberField label="旋转 (°)" value={layer.rotation} min={-36000} max={36000} update={rotation => w.patch({ rotation })} />
        <NumberField label="透明度 (%)" value={layer.opacity * 100} min={0} max={100} update={opacity => w.patch({ opacity: opacity / 100 })} />
        <span className={styles.muted}>层级 {w.doc.layers.findIndex(item => item.id === layer.id) + 1} / {w.doc.layers.length}</span>
      </div>
      <p className={styles.muted}>调节宽度或高度会保留素材原始比例。</p>
      <div className={styles.compactActions}>
        <button type="button" onClick={() => w.patch({ x: 512 })}>水平居中</button>
        <button type="button" onClick={() => w.patch({ y: 512 })}>垂直居中</button>
        <button type="button" onClick={() => w.patch({ x: 512, y: 512, scale: 1, rotation: 0 })}>自动适配</button>
        <button type="button" onClick={w.resetPosition}>自动居中</button>
        <button type="button" onClick={w.resetTransform}>恢复默认</button>
        {layer.kind === 'DECORATION' && <button type="button" disabled={w.doc.layers.length >= 256} onClick={w.duplicate}>复制挂件</button>}
        <button type="button" data-variant="danger" onClick={() => w.remove(layer.id)}>{layer.kind === 'BODY' ? '删除主体' : '删除挂件'}</button>
      </div>
    </fieldset> : <p className={styles.empty}>选择画布里的素材，或从图层列表中选一个，就能精确调整。</p>}
  </section>
}

function LayerManager({ w }: { w: Workspace }) {
  const dragSource = useRef('')
  const [over, setOver] = useState('')
  return <section className={styles.inspectorSection} aria-label="图层管理">
    <header className={styles.panelHeader}><span className={styles.kicker}>04 / LAYERS</span><h2>图层 <small>{w.doc.layers.length + 1}</small></h2><p>上方图层绘制在前面。拖动排序，或使用上下按钮。</p></header>
    <ol className={styles.layers}>
      {[...w.doc.layers].reverse().map((layer,index) => {
        const lower = w.doc.layers.at(-index-2), upper = index > 0 ? w.doc.layers.at(-index) : undefined
        return <li key={layer.id} data-over={over === layer.id && dragSource.current !== over} data-selected={w.selected === layer.id}
          onDragOver={event => { if (dragSource.current && !layer.locked) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(layer.id) } }}
          onDrop={event => {
            event.preventDefault()
            const current = dragSource.current
            if (current && event.dataTransfer.getData('application/x-ecfc-frame-layer') === current) w.arrange(current, layer.id)
            dragSource.current = ''; setOver('')
          }}>
          <button type="button" className={styles.layerPick} draggable={w.editable && !layer.locked} aria-pressed={w.selected === layer.id}
            onClick={() => w.setSelected(layer.id)} onDragStart={event => {
              if (!w.editable || layer.locked) { event.preventDefault(); return }
              dragSource.current = layer.id
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('application/x-ecfc-frame-layer',layer.id)
            }} onDragEnd={() => { dragSource.current = ''; setOver('') }}><span aria-hidden="true" className={styles.grip}>⠿</span><AssetImage url={w.assets.get(layer.assetId)?.url} /><span title={layer.name}>{layer.name || '未命名图层'}</span></button>
          <div className={styles.layerActions}>
            <button type="button" disabled={!w.editable} aria-label={(layer.visible ? '隐藏 ' : '显示 ') + layer.name} title={layer.visible ? '隐藏' : '显示'} onClick={() => w.patch({ visible: !layer.visible }, layer.id, true)}>{layer.visible ? '显示中' : '已隐藏'}</button>
            <button type="button" disabled={!w.editable} aria-label={(layer.locked ? '解锁 ' : '锁定 ') + layer.name} onClick={() => w.patch({ locked: !layer.locked }, layer.id, true)}>{layer.locked ? '已锁定' : '锁定'}</button>
            <button type="button" disabled={!w.editable || layer.locked || !upper || upper.locked} aria-label={'上移 ' + layer.name} onClick={() => upper && w.arrange(layer.id, upper.id)}>↑</button>
            <button type="button" disabled={!w.editable || layer.locked || !lower || lower.locked} aria-label={'下移 ' + layer.name} onClick={() => lower && w.arrange(layer.id, lower.id)}>↓</button>
          </div>
        </li>
      })}
      <li className={styles.avatarLayer}><span className={styles.assetBlank} aria-hidden="true">E</span><span><strong>头像预览</strong><small>固定底层 · 不导出</small></span><span className={styles.muted}>已锁定</span></li>
    </ol>
  </section>
}

function useFitSize(ref: RefObject<HTMLDivElement | null>) {
  const [edge, setEdge] = useState(320)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setEdge(Math.max(1, Math.min(720, Math.floor(entry.contentRect.width - 36)))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return edge
}

function WorkCanvas({ w, avatar, zoom, setZoom }: { w: Workspace; avatar?: string | null; zoom: number; setZoom: (value: number) => void }) {
  const viewport = useRef<HTMLDivElement>(null)
  const fit = useFitSize(viewport), edge = fit * zoom
  const [guides, setGuides] = useState(true)
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const listener = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      setZoom(within(zoom + (event.deltaY < 0 ? 0.125 : -0.125), .5, 2))
    }
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [zoom,setZoom])
  return <section className={styles.canvasPanel} aria-label="头像框工作画布">
    <header className={styles.canvasHeader}><div><span className={styles.kicker}>02 / CANVAS</span><h2>工作画布</h2></div><span className={styles.canvasSize}>1024 × 1024 PX</span></header>
    <div ref={viewport} className={styles.stageViewport}>
      <div className={styles.stageRail}>
        <div className={styles.stage} ref={w.stage} style={{ width: edge, height: edge }}
          data-dragging={w.editing} aria-label="画布编辑区"
          onPointerDown={w.start} onPointerMove={w.move} onPointerUp={w.finish} onPointerCancel={w.finish} onLostPointerCapture={w.finish}
          onDoubleClick={event => { if (!(event.target as HTMLElement).closest('[data-transform]')) w.resetPosition() }}>
          <div className={styles.stageAvatar}><SafeAvatar key={avatar || "default"} src={avatar} name="预览头像" frame={null} /></div>
          <canvas aria-label="头像框编辑画布" ref={w.canvas} width={512} height={512} className={styles.canvas} />
          {guides && <div className={styles.guides} aria-hidden="true"><span className={styles.safeCircle} /><span className={styles.guideX} data-aligned={w.editing && w.active?.x === 512} /><span className={styles.guideY} data-aligned={w.editing && w.active?.y === 512} /></div>}
          {!w.doc.layers.length && <div className={styles.canvasEmpty}>添加主体素材开始创作</div>}
          {w.active?.visible && !w.active.locked && w.size && <div className={styles.selection} data-tight={w.active.y - w.size.height / 2 < 48} style={{
            left: w.active.x / 10.24 + '%', top: w.active.y / 10.24 + '%', width: w.size.width / 10.24 + '%',
            height: w.size.height / 10.24 + '%', transform: 'translate(-50%,-50%) rotate(' + w.active.rotation + 'deg)',
          }}>
            {['nw','ne','se','sw'].map((position,index) =>
              <span key={position} className={styles.resizeHandle} data-position={position} data-transform="resize" aria-label={'缩放手柄 ' + (index+1)} />)}
            <span className={styles.rotateHandle} data-transform="rotate" aria-label="旋转手柄" />
          </div>}
        </div>
      </div>
    </div>
    <div className={styles.canvasTools}>
      <div className={styles.compactActions}><button type="button" aria-label="缩小画布" disabled={zoom <= .5} onClick={() => setZoom(within(zoom - .125,.5,2))}>−</button><output aria-label="画布缩放">{Math.round(zoom * 100)}%</output><button type="button" aria-label="放大画布" disabled={zoom >= 2} onClick={() => setZoom(within(zoom + .125,.5,2))}>＋</button></div>
      <button type="button" onClick={() => { setZoom(1); viewport.current?.scrollTo(0,0) }}>适应窗口</button>
      <button type="button" aria-pressed={guides} onClick={() => setGuides(!guides)}>辅助线</button>
      <span className={styles.canvasHelp}>双击让选中图层居中 · Ctrl / ⌘ + 滚轮缩放</span>
    </div>
  </section>
}

function WearPreview({ avatar, defaultAvatar, setAvatar, w }: {
  avatar?: string | null; defaultAvatar?: string | null; setAvatar: (url?: string | null) => void; w: Workspace
}) {
  const input = useRef<HTMLInputElement>(null), objectUrl = useRef('')
  useEffect(() => () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current) }, [])
  function replace(src?: string | null, file?: File) {
    if (file && (!file.type.startsWith('image/') || file.size > 2097152)) { w.setMessage('临时头像请选择 2 MB 内的图片。'); return }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = file ? URL.createObjectURL(file) : ''
    setAvatar(file ? objectUrl.current : src)
  }
  return <section className={styles.wearPanel} aria-label="正式尺寸试戴">
    <header className={styles.previewHeader}><div><span className={styles.kicker}>LIVE PREVIEW</span><h2>头像试戴</h2><p>与正式佩戴使用同一套定位。试戴头像不会导出，也不会改动个人头像。</p></div>
      <div className={styles.compactActions}>
        <button type="button" onClick={() => replace(defaultAvatar)}>当前头像</button><button type="button" onClick={() => replace(null)}>示例头像</button>
        <button type="button" onClick={() => input.current?.click()}>临时换图</button>
        <input type="file" className={styles.hiddenInput} ref={input} tabIndex={-1} aria-label="临时预览头像" accept="image/png,image/jpeg,image/webp" onChange={event => {
          if (event.currentTarget.files?.[0]) replace(undefined,event.currentTarget.files[0])
          event.currentTarget.value=''
        }} />
      </div>
    </header>
    <div className={styles.previewSizes}>{[36,48,64,96,160].map(size =>
      <figure key={size}><div className={styles.previewAvatar} style={{ width: size, height: size }}>
        {w.preview ? <AvatarFramePreview frameImageUrl={w.preview} frameName="编辑预览" avatarUrl={avatar} placement={EDITOR_FRAME_PLACEMENT} size={size} className={styles.wearFrame} />
          : <div className={styles.stageAvatar}><SafeAvatar key={avatar || "default"} src={avatar} name="试戴" frame={null} /></div>}
      </div><figcaption>{size}px</figcaption></figure>)}
    </div>
  </section>
}

function WorkDialog({ panel, children, close }: { panel: Panel; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return <dialog ref={ref} className={styles.drawer} aria-labelledby="workbench-drawer-title"
    onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className={styles.drawerContent}>
      <header className={styles.drawerTop}><h2 id="workbench-drawer-title">{{ materials:'素材库',properties:'图层属性',layers:'图层管理' }[panel]}</h2><button type="button" onClick={close}>关闭</button></header>
      {children}
    </div>
  </dialog>
}

export function AvatarFrameEditor({ avatarUrl,viewerUid,viewerId,projectId,fresh }: AvatarProps) {
  const w = useAvatarFrameWorkspace({ viewerUid,projectId,fresh }), draft = w.draft
  const accountFrameCallbacks=useRef({status:():AccountDraftStatus=>'busy',save:async():Promise<boolean>=>false,discard:():boolean=>false,fingerprint:():string=>''})
  accountFrameCallbacks.current={
    status:()=>{
      if(!draft.ready||draft.busy||w.editing||w.uploading||w.exporting)return 'busy'
      if(!w.doc.layers.length&&!Object.keys(w.sources).length&&draft.title==='未命名头像框'&&!draft.description&&!draft.cloud)return 'clean'
      return draft.accountDraftPersisted()?'clean':'unsaved'
    },
    save:()=>draft.saveLocal(),
    discard:()=>draft.discardAccountChanges(),
    fingerprint:()=>draft.accountDraftFingerprint(),
  }
  useEffect(()=>{
    if(!viewerId)return
    return webAccountDocumentDraftGuard.add({ownerId:viewerId,status:()=>accountFrameCallbacks.current.status(),
      save:()=>accountFrameCallbacks.current.save(),recoverLocal:()=>accountFrameCallbacks.current.save(),discard:()=>accountFrameCallbacks.current.discard(),fingerprint:()=>accountFrameCallbacks.current.fingerprint()})
  },[viewerId])
  const confirmation = useRef<HTMLDialogElement>(null)
  const [answer,setAnswer] = useState('')
  const declaration = answer.trim()
  const [avatar,setAvatar] = useState(avatarUrl)
  const [tab,setTab] = useState<LibraryTab>('body')
  const [dialog,setDialog] = useState<Panel | null>(null)
  const [desktop,setDesktop] = useState(true)
  const [zoom,setZoom] = useState(1)
  const outer = useRef<HTMLElement>(null)
  const submitSection = useRef<HTMLElement>(null)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const media = matchMedia('(min-width: 1024px)')
    function update() { setDesktop(media.matches); if (media.matches) setDialog(null) }
    update(); media.addEventListener('change',update)
    return () => media.removeEventListener('change',update)
  }, [])
  useEffect(() => {
    const header = document.querySelector('.site-header-frame')
    const workbench = outer.current
    if (!header || !workbench) return
    const sync = () => workbench.style.setProperty('--wb-header-offset', Math.ceil(header.getBoundingClientRect().height) + 'px')
    const observe = new ResizeObserver(sync)
    observe.observe(header); sync()
    return () => observe.disconnect()
  }, [])
  const focusSubmission = () => {
    submitSection.current?.scrollIntoView({ block: 'start' })
    title.current?.focus({ preventScroll: true })
  }
  const draftState = !draft.ready ? '正在恢复草稿' : draft.busy ? (draft.operation === 'submit' ? '正在提交审核…' : draft.operation === 'copy' ? '正在另存新稿…' : '正在保存云草稿…') : draft.pendingSubmission ? '投稿待确认' :
    draft.submitted ? '已提交审核' : draft.savedAt ? '最近保存 ' + new Date(draft.savedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) :
      draft.cloud ? '已载入云草稿' : viewerUid ? '尚未保存' : '未登录 · 可透明导出'
  const reviewLabel = ({ NONE:'未提交', PENDING:'待审核', APPROVING:'正在上架', APPROVED:'审核通过', REJECTED:'审核未通过' } as Record<string,string>)[draft.reviewStatus || ''] || (draft.submitted ? '已提交 · 在我的创作查看当前状态' : '未提交')
  return <main ref={outer} className={'site-page-main ' + styles.workspace} data-workbench="avatar-frame-v2">
    <header className={styles.topbar}>
      <div className={styles.identity}><Link href="/studio" aria-label="返回创作平台" className={styles.back}>← <span>创作平台</span></Link><div><h1>头像框制作</h1><span className={styles.workName}>{draft.title || '未命名头像框'}</span></div></div>
      <div className={styles.toolbar}>
        <span className={styles.saveStatus} role="status">{draftState}</span>
        <button type="button" disabled={!draft.ready || draft.busy || w.editing || w.uploading || w.exporting} onClick={() => void draft.startFresh()}>新建头像框</button>
        <button type="button" disabled={!w.editable || !w.canUndo} onClick={w.undo}>撤销</button>
        <button type="button" disabled={!w.editable || !w.canRedo} onClick={w.redo}>重做</button>
        <button type="button" disabled={!w.editable || !w.doc.layers.length} onClick={() => {
          if (window.confirm('清空当前画布？这项操作可以撤销。')) { w.change({ ...emptyFrameDocument(), mode: w.doc.mode }); w.setSelected('') }
        }}>重置画布</button>
        <button type="button" disabled={!w.editable || w.editing || draft.pendingSubmission} onClick={() => void draft.saveCloud()}>保存草稿</button>
        <button type="button" data-variant="primary" disabled={!draft.ready || draft.busy} onClick={focusSubmission}>提交审核</button>
      </div>
    </header>
    <div className={styles.workarea}>
      {desktop && <aside className={styles.sidePanel} aria-label="素材面板"><Materials w={w} tab={tab} setTab={setTab} /></aside>}
      <div className={styles.centerColumn}>
        <WorkCanvas w={w} avatar={avatar} zoom={zoom} setZoom={setZoom} />
        <WearPreview avatar={avatar} defaultAvatar={avatarUrl} setAvatar={setAvatar} w={w} />
        <section className={styles.submitPanel} ref={submitSection} aria-labelledby="frame-publication-title">
          <header className={styles.previewHeader}><div><span className={styles.kicker}>FINISH / PUBLISH</span><h2 id="frame-publication-title">作品信息与投稿</h2><p>先试戴，再导出或把作品提交给审核员。</p></div><span className={styles.saveStatus}>{draftState}</span></header>
          <fieldset disabled={!w.editable} className={styles.cleanFieldset}>
            <div className={styles.formFields}>
              <label className={styles.field}>作品名称<input ref={title} value={draft.title} maxLength={80} onChange={e => draft.setTitle(e.target.value)} /></label>
              <label className={styles.field}>作品介绍<textarea rows={3} value={draft.description} maxLength={500} onChange={e => draft.setDescription(e.target.value)} /></label>
              <p className={styles.muted}>{draft.cloud ? '云草稿版本 ' + draft.cloud.version : '尚未保存到云端'} · 审核进度：{reviewLabel} · <Link href="/studio/my">我的创作与审核进度</Link></p>
              <label className={styles.consent}><input type="checkbox" checked={draft.accepted} onChange={e => draft.setAccepted(e.target.checked)} /><span>{draft.declaration}</span></label>
              <div className={styles.compactActions}>
                <button type="button" data-variant="primary" disabled={draft.submitted || w.editing || (!draft.pendingSubmission && (!w.doc.layers.length || !draft.accepted))}
                  onClick={() => {
                    if (draft.retryDeclared) return void draft.submit(() => w.makePng(1024,true))
                    setAnswer('')
                    confirmation.current?.showModal()
                  }}>{draft.submitted ? '已提交审核' : draft.pendingSubmission ? '重试提交审核' : '确认投稿'}</button>
                <dialog ref={confirmation} className={styles.drawer} aria-labelledby="frame-declaration-title">
                  <form className={styles.formFields} onSubmit={event => {
                    event.preventDefault()
                    if (declaration !== '是' && declaration !== '否') return
                    confirmation.current?.close()
                    void draft.submit(() => w.makePng(1024,true),declaration)
                  }}>
                    <h2 id="frame-declaration-title" className="pt-4 font-bold">投稿前，请确认以下事项</h2>
                    <p>欢迎原创设计，也不排斥AI辅助创作。</p>
                    <p>少量使用AI进行辅助、优化或素材处理均可接受。但如果作品完全依赖AI生成，缺少个人设计及创作加工，可能较难通过审核。</p>
                    <p>我们更看重作品的整体质量、创意、完成度及实际视觉效果，不会仅因为使用AI而拒绝作品。</p>
                    <label className={styles.field}>本次投稿是否使用AI参与创作？
                      <input required autoComplete="off" placeholder="请输入：是 / 否" value={answer} onChange={event => setAnswer(event.target.value)} />
                    </label>
                    <p className={styles.muted}>选择「是」不代表作品会被拒绝，仅用于帮助审核人员了解作品创作情况。</p>
                    <div className={styles.compactActions}>
                      <button type="button" onClick={() => confirmation.current?.close()}>返回修改</button>
                      <button type="submit" data-variant="primary" disabled={draft.busy || (declaration !== '是' && declaration !== '否')}>确认并提交</button>
                    </div>
                  </form>
                </dialog>
                <button type="button" onClick={() => void draft.saveLocal()}>保存本机草稿</button>
                <button type="button" disabled={draft.pendingSubmission || w.editing} onClick={() => void draft.saveCloud()}>保存云草稿</button>
                <button type="button" disabled={draft.pendingSubmission} onClick={draft.newCopy}>另存为新草稿</button>
              </div>
              <div className={styles.exportRow}>
                <label className={styles.field}>导出尺寸<select aria-label="导出尺寸" value={w.exportSize} onChange={e => w.setExportSize(Number(e.target.value))}>
                  {[1024,512,256,128].map(size => <option key={size} value={size}>{size}px</option>)}
                </select></label>
                <button type="button" disabled={!w.doc.layers.length || w.exporting || w.editing} onClick={() => void w.download()}>{w.exporting ? '正在导出…' : '下载透明 PNG'}</button>
              </div>
              <p className={styles.muted}>{viewerUid?'编辑时本机草稿会自动保存。未审核素材只对本人和审核员可见。':'未登录时创作只保留在当前页面，可下载 PNG 保存；登录后可保存和投稿。'}</p>
            </div>
          </fieldset>
        </section>
      </div>
      {desktop && <aside className={styles.sidePanel} aria-label="属性与图层面板"><Properties w={w} /><LayerManager w={w} /></aside>}
    </div>
    {w.message && <p role="status" className={styles.message}>{w.message}</p>}
    {!desktop && <nav className={styles.mobileTools} aria-label="工作台工具">
      <button type="button" onClick={() => setDialog('materials')}>素材库</button><button type="button" onClick={() => setDialog('properties')}>属性</button>
      <button type="button" onClick={() => setDialog('layers')}>图层 {w.doc.layers.length}</button><button type="button" onClick={focusSubmission}>作品信息</button>
    </nav>}
    {!desktop && dialog && <WorkDialog panel={dialog} close={() => setDialog(null)}>
      {dialog === 'materials' ? <Materials w={w} tab={tab} setTab={setTab} /> : dialog === 'properties' ? <Properties w={w} /> : <LayerManager w={w} />}
    </WorkDialog>}
  </main>
}
