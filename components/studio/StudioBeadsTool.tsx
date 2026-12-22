'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { UiIcon } from '@/components/UiIcon'
import { shareContent } from '@/lib/share'
import { webAccountDocumentDraftGuard,type AccountDraftStatus } from '@/lib/web-account-draft-guard'
import { deletePrivateEditorDraft, readPrivateEditorDraft, writePrivateEditorDraft } from '@/lib/web-account-local-editor-draft'
import { createStudioId, clearStudioDraft, deleteLocalStudioProject, getLocalStudioProject, listLocalStudioProjects, listRecentStudioEvents, readStudioDraft, recordStudioEvent, saveLocalStudioProject, writeStudioDraft } from '@/lib/studio/storage'
import { hasSeenBeadStudioOnboarding, markBeadStudioOnboardingSeen } from '@/lib/studio/beads/onboarding'
import { getStudioTool } from '@/lib/studio/tools'
import { createBeadPatternPdf } from '@/lib/studio/beads/pdf'
import { getDefaultPalette, getPalette, getPaletteCoverage, getPaletteModeDefinition, getPaletteSourceNote, getSeriesForBrand, findPaletteColorByCode, normalizePaletteCode, PALETTE_MODES, supportedBeadBrands } from '@/lib/studio/beads/palette'
import { findNearestBeadColor } from '@/lib/studio/beads/color'
import { calculateMaterialList, createDemoPattern, floodFill, replaceColor, resizeBeadPattern } from '@/lib/studio/beads/grid'
import { generatePatternFromImageInWorker } from '@/lib/studio/beads/image'
import { DEFAULT_BEAD_EXPORT_SCALE, coordinateValues, renderPatternToCanvas, renderPatternToDataUrl } from '@/lib/studio/beads/renderer'
import { createPatternWithPhysicalCoverPng } from '@/lib/studio/beads/physical-cover-export'
import { createDefaultLayerStack, defaultBeadSettings, normalizeBeadProjectData, referenceLayerFromStack, beadsLayerFromStack } from '@/lib/studio/beads/compat'
import { CURRENT_BEAD_PROJECT_VERSION, EMPTY_CELL, MAX_BEAD_DIMENSION, type BeadLayer, type BeadLayerStack, type BeadPatternGrid, type BeadProjectData, type BeadReferenceLayer, type BeadSettings } from '@/lib/studio/beads/types'
import type { StudioExportFormat } from '@/lib/studio/tools'
import type { StudioLocalProject, StudioReviewStatus, StudioVisibility } from '@/lib/studio/types'
import { StudioToolShell, type StudioSaveStatus } from './StudioToolShell'
import { BeadPalettePicker } from './BeadPalettePicker'
import { BeadStudioOnboarding } from './BeadStudioOnboarding'
import styles from './studio.module.css'

const beadsTool = getStudioTool('beads')!

const MIN_ZOOM = .5
const MAX_ZOOM = 3
const PAN_BUFFER_RATIO = .5
const BOARD_PRESETS = [[29, 29], [58, 29], [58, 58], [87, 58], [87, 87], [102, 102]] as const

function getBeadStudioOnboardingStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

type ScopedBeadDraft=BeadProjectData & {draftTitle?:string;draftPhysicalCover?:string|null;draftVisibility?:StudioVisibility;savedAt?:number}

type EditorTool = 'brush' | 'eraser' | 'eyedropper' | 'fill' | 'select' | 'pan'
type DimensionKey = 'width' | 'height'
type RightPanel = 'color' | 'layers' | 'materials' | 'view' | 'more'
type MobilePanel = 'settings' | RightPanel
type CellPatch = { index: number; before: number; after: number }
type GridSnapshot = { width: number; height: number; palette: BeadPatternGrid['palette']; cells: number[] }
type PaletteSettingsSnapshot = Pick<BeadSettings, 'brand' | 'series' | 'paletteMode'>
type HistoryEntry = { patches: CellPatch[]; label: string; beforeGrid?: GridSnapshot; afterGrid?: GridSnapshot; beforePaletteSettings?: PaletteSettingsSnapshot; afterPaletteSettings?: PaletteSettingsSnapshot }
type PointerState = {
  kind: 'draw' | 'pan' | 'select' | 'craft' | null
  before: number[] | null
  changed: boolean
  lastCell: number
  lastX: number
  lastY: number
}
type PointerPoint = { x: number; y: number }
type PinchState = { distance: number; center: PointerPoint; zoom: number; pan: PointerPoint }
type Selection = { xStart: number; yStart: number; xEnd: number; yEnd: number }

function clampPanToViewport(nextPan: PointerPoint, viewport: HTMLElement | null, canvas: HTMLCanvasElement | null, currentZoom: number, nextZoom = currentZoom): PointerPoint {
  if (!viewport || !canvas) return nextPan
  const viewportRect = viewport.getBoundingClientRect()
  const canvasRect = canvas.getBoundingClientRect()
  if (!viewportRect.width || !viewportRect.height || !canvasRect.width || !canvasRect.height) return nextPan
  const safeCurrentZoom = Math.max(MIN_ZOOM, currentZoom)
  const baseWidth = canvasRect.width / safeCurrentZoom
  const baseHeight = canvasRect.height / safeCurrentZoom
  const contentWidth = baseWidth * nextZoom
  const contentHeight = baseHeight * nextZoom
  const xLimit = Math.max(0, (contentWidth - viewportRect.width) / 2) + viewportRect.width * PAN_BUFFER_RATIO
  const yLimit = Math.max(0, (contentHeight - viewportRect.height) / 2) + viewportRect.height * PAN_BUFFER_RATIO
  return {
    x: Math.max(-xLimit, Math.min(xLimit, nextPan.x)),
    y: Math.max(-yLimit, Math.min(yLimit, nextPan.y)),
  }
}

const RIGHT_PANEL_OPTIONS = [
  { id: 'color', label: '颜色', icon: 'palette' },
  { id: 'layers', label: '图层', icon: 'layers' },
  { id: 'materials', label: '材料', icon: 'grid' },
  { id: 'view', label: '视图', icon: 'eye' },
  { id: 'more', label: '更多', icon: 'menu' },
] as const

function isBeadProjectData(value: unknown): value is BeadProjectData {
  return normalizeBeadProjectData(value) !== null
}

function downloadUrl(url: string, filename: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  downloadUrl(url, filename)
  window.setTimeout(() => URL.revokeObjectURL(url), 1200)
}

function sameCells(left: readonly number[], right: readonly number[]) {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false
  return true
}

function diffCells(before: readonly number[], after: readonly number[]) {
  const patches: CellPatch[] = []
  const length = Math.max(before.length, after.length)
  for (let index = 0; index < length; index += 1) {
    const previous = before[index]
    const next = after[index]
    if (previous !== next && next !== undefined) patches.push({ index, before: previous ?? EMPTY_CELL, after: next })
  }
  return patches
}

function pointerDistance(left: PointerPoint, right: PointerPoint) {
  return Math.hypot(left.x - right.x, left.y - right.y)
}

function pointerCenter(left: PointerPoint, right: PointerPoint): PointerPoint {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }
}

function snapshotGrid(pattern: BeadPatternGrid): GridSnapshot {
  return { width: pattern.width, height: pattern.height, palette: [...pattern.palette], cells: [...pattern.cells] }
}

function layersForPersistence(stack: BeadLayerStack): BeadLayerStack {
  return {
    ...stack,
    layers: stack.layers.map((layer) => layer.kind === 'reference-image' && layer.imageUrl?.startsWith('blob:')
      ? { ...layer, imageUrl: null }
      : { ...layer }),
  }
}

export function StudioBeadsTool({ isAuthenticated,viewerId }: Readonly<{ isAuthenticated: boolean;viewerId:string|null }>) {
  const searchParams = useSearchParams()
  const requestedProject = searchParams.get('project')
  const requestedMode = searchParams.get('mode')
  const requestedExport = searchParams.get('export') === '1'
  const [settings, setSettings] = useState<BeadSettings>(defaultBeadSettings)
  const [dimensionDraft, setDimensionDraft] = useState({ width: String(defaultBeadSettings.width), height: String(defaultBeadSettings.height) })
  const [dimensionError, setDimensionError] = useState('')
  const [pattern, setPattern] = useState<BeadPatternGrid>(() => createDemoPattern(getDefaultPalette()))
  const [layers, setLayers] = useState<BeadLayerStack>(() => createDefaultLayerStack())
  const [title, setTitle] = useState('我的第一张图纸')
  const [projectId, setProjectId] = useState<string | null>(null)
  // projectId is also used as the local IndexedDB key. Keep the cloud
  // persistence state explicit so a local draft can never unlock publishing.
  const [cloudProjectId, setCloudProjectId] = useState<string | null>(null)
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  const [visibility, setVisibility] = useState<StudioVisibility>('PRIVATE')
  const [reviewStatus, setReviewStatus] = useState<StudioReviewStatus>('NONE')
  const [saveStatus, setSaveStatus] = useState<StudioSaveStatus>('unsaved')
  const [loaded, setLoaded] = useState(false)
  const [sourceImageUrl, setSourceImageUrl] = useState<string | null>(null)
  const [sourceImageName, setSourceImageName] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [hasExistingBeadWork, setHasExistingBeadWork] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const lastDraftFingerprint=useRef<string|null>(null)
  const draftRevision=useRef(new Map<string,string|null>())
  const draftDiscarded=useRef(false)
  const draftSaveInFlight=useRef<Promise<boolean>|null>(null)
  const [activeRightPanel, setActiveRightPanel] = useState<RightPanel>('color')
  const [activeMobilePanel, setActiveMobilePanel] = useState<MobilePanel>('color')
  const [viewMode, setViewMode] = useState<'grid' | 'bead'>('grid')
  const [editorTool, setEditorTool] = useState<EditorTool>('brush')
  const [currentColorIndex, setCurrentColorIndex] = useState(5)
  const [recentColorCodes, setRecentColorCodes] = useState<string[]>([])
  const [displayGrid, setDisplayGrid] = useState(true)
  const [displayCodes, setDisplayCodes] = useState(true)
  const [displayCoordinates, setDisplayCoordinates] = useState(true)
  const [canvasMetrics, setCanvasMetrics] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [physicalCoverImage, setPhysicalCoverImage] = useState<string | null>(null)
  const [physicalCoverPreviewUrl, setPhysicalCoverPreviewUrl] = useState<string | null>(null)
  const [physicalCoverUploading, setPhysicalCoverUploading] = useState(false)
  const [transparentBackground, setTransparentBackground] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isPanning, setIsPanning] = useState(false)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([])
  const [completed, setCompleted] = useState<Set<number>>(() => new Set())
  const [craftMode, setCraftMode] = useState(false)
  const [craftColor, setCraftColor] = useState<number | null>(null)
  const [packSize, setPackSize] = useState(500)
  const [replaceFrom, setReplaceFrom] = useState(5)
  const [replaceWith, setReplaceWith] = useState(0)
  const [replaceDialogOpen, setReplaceDialogOpen] = useState(false)
  const [resizeConfirmation, setResizeConfirmation] = useState<{ width: number; height: number } | null>(null)
  const [referenceUploading, setReferenceUploading] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewStageRef = useRef<HTMLDivElement>(null)
  const canvasViewportRef = useRef<HTMLDivElement>(null)
  const sourceImageRef = useRef<HTMLImageElement | null>(null)
  const sourceObjectUrlRef = useRef<string | null>(null)
  const referenceObjectUrlRef = useRef<string | null>(null)
  const physicalCoverObjectUrlRef = useRef<string | null>(null)
  const patternRef = useRef(pattern)
  const layersRef = useRef(layers)
  const zoomRef = useRef(zoom)
  const panRef = useRef(pan)
  const pointerRef = useRef<PointerState>({ kind: null, before: null, changed: false, lastCell: -1, lastX: 0, lastY: 0 })
  const gestureCellsRef = useRef<number[] | null>(null)
  const savingRef = useRef(false)
  const persistProjectRef = useRef<((silent?: boolean, physicalCoverOverride?: string | null) => Promise<void>) | null>(null)
  const pointersRef = useRef(new Map<number, PointerPoint>())
  const pinchRef = useRef<PinchState | null>(null)
  const selectionStartRef = useRef<number | null>(null)
  const craftCompletedRef = useRef<Set<number> | null>(null)
  const craftActionRef = useRef(true)

  useEffect(() => { patternRef.current = pattern }, [pattern])
  useEffect(() => { layersRef.current = layers }, [layers])
  useEffect(() => { zoomRef.current = zoom }, [zoom])
  useEffect(() => { panRef.current = pan }, [pan])

  useEffect(() => {
    return () => {
      if (sourceObjectUrlRef.current) URL.revokeObjectURL(sourceObjectUrlRef.current)
      sourceObjectUrlRef.current = null
      if (referenceObjectUrlRef.current) URL.revokeObjectURL(referenceObjectUrlRef.current)
      referenceObjectUrlRef.current = null
      if (physicalCoverObjectUrlRef.current) URL.revokeObjectURL(physicalCoverObjectUrlRef.current)
      physicalCoverObjectUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === previewStageRef.current)
    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  const materials = useMemo(() => calculateMaterialList(pattern, packSize), [packSize, pattern])
  const progressCount = useMemo(() => [...completed].filter((index) => Number.isInteger(index) && index >= 0 && index < pattern.cells.length && pattern.cells[index] !== EMPTY_CELL).length, [completed, pattern])
  const progressPercent = materials.totalBeads ? Math.round(progressCount / materials.totalBeads * 1000) / 10 : 0
  const activeMaterial = materials.materials.find((material) => material.index === (craftColor ?? currentColorIndex))
  const referenceLayer = referenceLayerFromStack(layers)
  const beadsLayer = beadsLayerFromStack(layers)
  const paletteCoverage = getPaletteCoverage(settings.paletteMode, settings.brand, settings.series)

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast((current) => current === message ? '' : current), 3600)
  }, [])

  function rememberColorCode(code: string) {
    const normalized = normalizePaletteCode(code)
    if (!normalized) return
    setRecentColorCodes((current) => [normalized, ...current.filter((item) => item !== normalized)].slice(0, 12))
  }

  function selectColor(index: number) {
    const color = patternRef.current.palette[index]
    if (!color) return
    setCurrentColorIndex(index)
    rememberColorCode(color.code)
    if (craftMode) setCraftColor(index)
  }

  function updateLayerStack(update: (current: BeadLayerStack) => BeadLayerStack) {
    setLayers((current) => update(current))
    setSaveStatus('unsaved')
  }

  function setActiveLayer(id: BeadLayer['id']) {
    updateLayerStack((current) => ({ ...current, activeLayerId: id }))
    if (id === 'reference') setEditorTool('pan')
  }

  function updateReferenceLayer(patch: Partial<BeadReferenceLayer>) {
    updateLayerStack((current) => ({
      ...current,
      layers: current.layers.map((layer) => layer.id === 'reference' ? { ...layer, ...patch } : layer),
    }))
  }

  function updateReferenceTransform(patch: Partial<BeadReferenceLayer['transform']>) {
    updateReferenceLayer({ transform: { ...referenceLayerFromStack(layersRef.current).transform, ...patch } })
  }

  function clearReferenceImage() {
    if (referenceObjectUrlRef.current) URL.revokeObjectURL(referenceObjectUrlRef.current)
    referenceObjectUrlRef.current = null
    updateReferenceLayer({ imageUrl: null, naturalWidth: undefined, naturalHeight: undefined })
    showToast('参考图已移除；拼豆图层不会受到影响。')
  }

  function alignReferenceImage() {
    updateReferenceTransform({ x: 0, y: 0, scale: 1, rotation: 0 })
    showToast('参考图已对齐画布。')
  }

  function handleReferenceFile(file: File | null) {
    if (!file) return
    const accepted = /^image\/(jpeg|png|webp|gif)$/.test(file.type) || /\.(jpe?g|png|webp|gif)$/i.test(file.name)
    if (!accepted) {
      showToast('参考图仅支持 JPG、PNG、WebP 或 GIF。')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('参考图不能超过 8MB。')
      return
    }
    const localUrl = URL.createObjectURL(file)
    if (referenceObjectUrlRef.current) URL.revokeObjectURL(referenceObjectUrlRef.current)
    referenceObjectUrlRef.current = localUrl
    updateReferenceLayer({ imageUrl: localUrl, visible: true })
    const localImage = new Image()
    localImage.onload = () => {
      if (referenceObjectUrlRef.current !== localUrl) return
      updateReferenceLayer({ naturalWidth: localImage.naturalWidth, naturalHeight: localImage.naturalHeight })
    }
    localImage.src = localUrl
    if (!isAuthenticated) {
      showToast('参考图已添加；登录后保存，才能跨设备保留图片。')
      return
    }
    setReferenceUploading(true)
    const form = new FormData()
    form.append('file', file)
    fetch('/api/uploads/studio-reference', { method: 'POST', body: form })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { url?: string; width?: number; height?: number; message?: string } | null
        if (!response.ok || !body?.url) throw new Error(body?.message || '参考图上传失败')
        return body
      })
      .then((body) => {
        if (referenceObjectUrlRef.current !== localUrl) return
        URL.revokeObjectURL(localUrl)
        referenceObjectUrlRef.current = null
        updateReferenceLayer({ imageUrl: body.url || null, naturalWidth: body.width, naturalHeight: body.height })
        showToast('参考图已安全保存到图片存储。')
      })
      .catch((uploadError) => {
        if (referenceObjectUrlRef.current === localUrl) showToast(uploadError instanceof Error ? `${uploadError.message}，当前仍保留本地预览。` : '参考图上传失败，当前仍保留本地预览。')
      })
      .finally(() => setReferenceUploading(false))
  }

  function handlePhysicalCoverFile(file: File | null) {
    if (!file) return
    const accepted = /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.type) || /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(file.name)
    if (!accepted) {
      showToast('实物封面仅支持 JPG、PNG、WebP、GIF、AVIF 或 HEIF。')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('实物封面不能超过 8MB。')
      return
    }
    const localUrl = URL.createObjectURL(file)
    if (physicalCoverObjectUrlRef.current) URL.revokeObjectURL(physicalCoverObjectUrlRef.current)
    physicalCoverObjectUrlRef.current = localUrl
    setPhysicalCoverPreviewUrl(localUrl)
    setSaveStatus('unsaved')
    if (!isAuthenticated) {
      showToast('实物封面已添加；登录后保存，才能跨设备保留图片。')
      return
    }
    setPhysicalCoverUploading(true)
    const form = new FormData()
    form.append('file', file)
    fetch('/api/uploads/studio-physical-cover', { method: 'POST', body: form })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { url?: string; message?: string } | null
        if (!response.ok || !body?.url) throw new Error(body?.message || '实物封面上传失败')
        return body
      })
      .then((body) => {
        if (physicalCoverObjectUrlRef.current === localUrl) {
          URL.revokeObjectURL(localUrl)
          physicalCoverObjectUrlRef.current = null
          setPhysicalCoverPreviewUrl(null)
        }
        setPhysicalCoverImage(body.url || null)
        setSaveStatus('unsaved')
        void persistProjectRef.current?.(false, body.url || null)
      })
      .catch((uploadError) => {
        if (physicalCoverObjectUrlRef.current === localUrl) showToast(uploadError instanceof Error ? `${uploadError.message}，当前仍保留本地预览。` : '实物封面上传失败，当前仍保留本地预览。')
      })
      .finally(() => setPhysicalCoverUploading(false))
  }

  function deletePhysicalCover() {
    if (physicalCoverObjectUrlRef.current) URL.revokeObjectURL(physicalCoverObjectUrlRef.current)
    physicalCoverObjectUrlRef.current = null
    setPhysicalCoverPreviewUrl(null)
    setPhysicalCoverImage(null)
    setSaveStatus('unsaved')
    void persistProjectRef.current?.(false, null)
  }

  const setZoomAroundPoint = useCallback((requestedZoom: number, point?: PointerPoint) => {
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, requestedZoom))
    const viewport = canvasViewportRef.current
    if (!viewport || !point) {
      const nextPan = clampPanToViewport(panRef.current, viewport, canvasRef.current, zoomRef.current, nextZoom)
      zoomRef.current = nextZoom
      panRef.current = nextPan
      setZoom(nextZoom)
      setPan(nextPan)
      return
    }
    const rect = viewport.getBoundingClientRect()
    const originX = rect.left + rect.width / 2
    const originY = rect.top + rect.height / 2
    const currentZoom = zoomRef.current
    const currentPan = panRef.current
    const contentX = (point.x - originX - currentPan.x) / currentZoom
    const contentY = (point.y - originY - currentPan.y) / currentZoom
    const nextPan = clampPanToViewport({ x: point.x - originX - contentX * nextZoom, y: point.y - originY - contentY * nextZoom }, viewport, canvasRef.current, currentZoom, nextZoom)
    zoomRef.current = nextZoom
    panRef.current = nextPan
    setZoom(nextZoom)
    setPan(nextPan)
  }, [])

  useEffect(() => {
    const viewport = canvasViewportRef.current
    if (!viewport) return undefined
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      setZoomAroundPoint(zoomRef.current * Math.exp(-event.deltaY * 0.001), { x: event.clientX, y: event.clientY })
    }
    viewport.addEventListener('wheel', handleWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', handleWheel)
  }, [setZoomAroundPoint])

  const syncCanvasMetrics = useCallback(() => {
    const viewport = canvasViewportRef.current
    const canvas = canvasRef.current
    if (!viewport || !canvas) return
    const viewportRect = viewport.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    const next = {
      left: canvasRect.left - viewportRect.left,
      top: canvasRect.top - viewportRect.top,
      width: canvasRect.width,
      height: canvasRect.height,
    }
    setCanvasMetrics((current) => current
      && Math.abs(current.left - next.left) < .5
      && Math.abs(current.top - next.top) < .5
      && Math.abs(current.width - next.width) < .5
      && Math.abs(current.height - next.height) < .5
      ? current
      : next)
  }, [])

  useEffect(() => {
    if (!displayCoordinates) {
      setCanvasMetrics(null)
      return undefined
    }
    let frame = 0
    const schedule = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(syncCanvasMetrics)
    }
    const viewport = canvasViewportRef.current
    const observer = typeof ResizeObserver === 'undefined' || !viewport ? null : new ResizeObserver(schedule)
    observer?.observe(viewport as Element)
    window.addEventListener('resize', schedule)
    schedule()
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [displayCoordinates, pattern.height, pattern.width, pan.x, pan.y, syncCanvasMetrics, zoom])

  useEffect(() => {
    if (editorTool !== 'pan') setIsPanning(false)
  }, [editorTool])

  useEffect(() => {
    let cancelled = false
    async function loadProject() {
      let localProject = requestedProject ? await getLocalStudioProject(requestedProject,viewerId) : null
      // A legacy cloud save could have reused a local-* id. Verify those ids
      // against the cloud before treating the local IndexedDB copy as saved.
      let loadedFromCloud = Boolean(localProject && !localProject.id.startsWith('local-'))
      if ((!localProject || localProject.id.startsWith('local-')) && requestedProject && isAuthenticated) {
        try {
          const response = await fetch(`/api/studio/projects/${encodeURIComponent(requestedProject)}`, { cache: 'no-store' })
          if (response.ok) {
            const body = await response.json() as { project?: Partial<StudioLocalProject> & { data?: unknown } }
            const remote = body.project
            if (remote && typeof remote.id === 'string' && typeof remote.title === 'string' && isBeadProjectData(remote.data)) {
              localProject = {
                id: remote.id,
                toolSlug: remote.toolSlug || 'beads',
                title: remote.title,
                description: remote.description,
                version: remote.version || 1,
                data: remote.data,
                thumbnailUrl: remote.thumbnailUrl,
                physicalCoverImage: remote.physicalCoverImage,
                visibility: remote.visibility || 'PRIVATE',
                reviewStatus: remote.reviewStatus || 'NONE',
                createdAt: remote.createdAt || new Date().toISOString(),
                updatedAt: remote.updatedAt || new Date().toISOString(),
                lastOpenedAt: remote.lastOpenedAt,
                metadata: remote.metadata,
                supportedExportFormats: beadsTool.supportedExportFormats,
              }
              loadedFromCloud = true
              await saveLocalStudioProject(localProject,viewerId)
            }
          }
        } catch {
          // The editor can still report a clear project-open failure below.
        }
      }
      const slot='beads:'+(requestedProject||'new')
      const privateDraft=viewerId?await readPrivateEditorDraft<ScopedBeadDraft>(viewerId,slot):null
      if(viewerId)draftRevision.current.set(slot,privateDraft?.revision??null)
      const draft=privateDraft?.data??(viewerId?null:await readStudioDraft<ScopedBeadDraft>(slot,viewerId))
      const useLocalDraft=Boolean(draft&&(!localProject||Number(draft.savedAt)>Date.parse(localProject.updatedAt)))
      const hasExistingWork = Boolean(requestedProject || localProject || draft || listLocalStudioProjects(viewerId).some((project) => project.toolSlug === 'beads'))
      const data = (useLocalDraft?normalizeBeadProjectData(draft):null)||normalizeBeadProjectData(localProject?.data)||normalizeBeadProjectData(draft)
      if (cancelled) return
      setHasExistingBeadWork(hasExistingWork)
      if (data) {
        // The grid is the source of truth for a project's logical board size.
        // Keep legacy settings metadata, but prevent stale settings dimensions
        // from making the inputs disagree with the persisted cell array.
        const loadedSettings = { ...data.settings, width: data.pattern.width, height: data.pattern.height }
        setSettings(loadedSettings)
        setDimensionDraft({ width: String(data.pattern.width), height: String(data.pattern.height) })
        setResizeConfirmation(null)
        setDimensionError('')
        setPattern(data.pattern)
        patternRef.current = data.pattern
        setLayers(data.layers)
        layersRef.current = data.layers
        setCurrentColorIndex(Math.min(5, Math.max(0, data.pattern.palette.length - 1)))
        setReplaceFrom(Math.min(5, Math.max(0, data.pattern.palette.length - 1)))
        setReplaceWith(0)
        const completedIndexes = Array.isArray(data.completed)
          ? data.completed.filter((index) => Number.isInteger(index) && index >= 0 && index < data.pattern.cells.length)
          : []
        setCompleted(new Set(completedIndexes))
        setHistory([])
        setRedoStack([])
        setSelection(null)
        if (localProject) {
          setProjectId(localProject.id)
          setCloudProjectId(loadedFromCloud ? localProject.id : null)
          setTitle(localProject.title)
          setPhysicalCoverImage(localProject.physicalCoverImage || null)
          setPhysicalCoverPreviewUrl(null)
          setCreatedAt(localProject.createdAt)
          setVisibility(localProject.visibility)
          setReviewStatus(localProject.reviewStatus)
          setSaveStatus('saved')
        } else {
          setCloudProjectId(null)
          setPhysicalCoverImage(null)
          setPhysicalCoverPreviewUrl(null)
        }
        if(useLocalDraft&&draft){
          if(typeof draft.draftTitle==='string')setTitle(draft.draftTitle)
          if(typeof draft.draftPhysicalCover==='string'||draft.draftPhysicalCover===null)setPhysicalCoverImage(draft.draftPhysicalCover)
          if(draft.draftVisibility==='PRIVATE'||draft.draftVisibility==='PUBLIC'||draft.draftVisibility==='UNLISTED')setVisibility(draft.draftVisibility)
          setSaveStatus('unsaved')
        }
      } else if (requestedProject) {
        setError('这个创作项目不存在、已损坏，或你没有访问权限。')
      }
      if (requestedMode === 'craft') setCraftMode(true)
      setLoaded(true)
      recordStudioEvent('beads', localProject ? 'project_open' : 'tool_open',viewerId)
    }
    void loadProject()
    return () => { cancelled = true }
  }, [isAuthenticated, requestedMode, requestedProject,viewerId])

  useEffect(() => {
    if (!loaded) return
    const storage = getBeadStudioOnboardingStorage()
    if (hasSeenBeadStudioOnboarding(storage)) return
    if (hasExistingBeadWork || listRecentStudioEvents(viewerId).some(event=>event.toolSlug==='beads') || listLocalStudioProjects(viewerId).some(project=>project.toolSlug==='beads')) {
      markBeadStudioOnboardingSeen(storage)
      return
    }
    markBeadStudioOnboardingSeen(storage)
    setOnboardingOpen(true)
  }, [hasExistingBeadWork, loaded,viewerId])

  const draftSlot='beads:'+(projectId||requestedProject||'new')
  const currentDraft=useCallback(()=>({version:CURRENT_BEAD_PROJECT_VERSION,tool:'beads' as const,settings,pattern:patternRef.current,completed:[...completed],layers: layersForPersistence(layersRef.current),draftTitle:title,draftPhysicalCover:physicalCoverImage,draftVisibility:visibility}),[settings,completed,title,physicalCoverImage,visibility])
  // Never state that a pending image/cover upload or a blob-only preview was
  // saved; the editor must complete or remove the preview first.
  const draftBusy=()=>!loaded||savingRef.current||processing||referenceUploading||physicalCoverUploading||Boolean(physicalCoverPreviewUrl)||layersRef.current.layers.some(layer=>layer.kind==='reference-image'&&layer.imageUrl?.startsWith('blob:'))
  const guardStatus=():AccountDraftStatus=>{
    if(draftDiscarded.current)return 'clean'
    if(draftBusy()||draftSaveInFlight.current)return 'busy'
    return lastDraftFingerprint.current===JSON.stringify(currentDraft())?'clean':'unsaved'
  }
  async function persistPrivateDraft(){
    if(draftDiscarded.current||draftBusy())return false
    if(draftSaveInFlight.current)return draftSaveInFlight.current
    const captured=currentDraft(),fingerprint=JSON.stringify(captured)
    const snapshot={...captured,savedAt:Date.now()}
    const save=async()=>{
      if(!viewerId)return writeStudioDraft(draftSlot,snapshot,viewerId)
      // Do not silently adopt another tab's revision after a conflict. A new
      // project slot may be initialized only when it does not already exist.
      const expected=draftRevision.current.get(draftSlot)??null
      const revision=await writePrivateEditorDraft(viewerId,draftSlot,fingerprint,snapshot,expected)
      if(!revision)return false
      draftRevision.current.set(draftSlot,revision)
      return true
    }
    const work=save()
      .then(ok=>{if(ok)lastDraftFingerprint.current=fingerprint;return ok&&JSON.stringify(currentDraft())===fingerprint}).catch(()=>false)
    draftSaveInFlight.current=work
    try{return await work}finally{if(draftSaveInFlight.current===work)draftSaveInFlight.current=null}
  }
  const draftAccountCallbacks=useRef({status:guardStatus,save:persistPrivateDraft,fingerprint:()=>JSON.stringify(currentDraft())})
  draftAccountCallbacks.current={status:guardStatus,save:persistPrivateDraft,fingerprint:()=>JSON.stringify(currentDraft())}
  useEffect(()=>{
    if(!loaded||draftDiscarded.current)return
    const timer=window.setTimeout(()=>{void draftAccountCallbacks.current.save()},650)
    return()=>window.clearTimeout(timer)
  },[completed,layers,loaded,pattern,settings,title,physicalCoverImage,visibility,draftSlot,viewerId,processing,referenceUploading,physicalCoverUploading])
  useEffect(()=>{
    if(!viewerId)return
    return webAccountDocumentDraftGuard.add({ownerId:viewerId,status:()=>draftAccountCallbacks.current.status(),save:()=>draftAccountCallbacks.current.save(),recoverLocal:()=>draftAccountCallbacks.current.save(),
      discard:()=>{if(draftAccountCallbacks.current.status()!=='unsaved')return false;draftDiscarded.current=true;return true},fingerprint:()=>draftAccountCallbacks.current.fingerprint()})
  },[viewerId])

  const persistPattern = useCallback((cells: number[], label: string, withHistory = true, replacementGrid?: BeadPatternGrid, paletteHistory?: { before: PaletteSettingsSnapshot; after: PaletteSettingsSnapshot }) => {
    const current = patternRef.current
    const next = replacementGrid ? { ...replacementGrid, palette: [...replacementGrid.palette], cells: [...cells] } : { ...current, cells: [...cells] }
    const structuralChange = current.width !== next.width || current.height !== next.height || current.palette !== next.palette
    if (!structuralChange && sameCells(current.cells, cells) && !paletteHistory) return false
    const patches = diffCells(current.cells, next.cells)
    if (withHistory) {
      const entry: HistoryEntry = {
        patches,
        label,
        ...(structuralChange ? { beforeGrid: snapshotGrid(current), afterGrid: snapshotGrid(next) } : {}),
        ...(paletteHistory ? { beforePaletteSettings: paletteHistory.before, afterPaletteSettings: paletteHistory.after } : {}),
      }
      setHistory((items) => [...items, entry].slice(-100))
    }
    setRedoStack([])
    patternRef.current = next
    setPattern(next)
    setSaveStatus('unsaved')
    return true
  }, [])

  function dimensionValidationMessage(rawValue: string) {
    const value = rawValue.trim()
    if (!/^\d+$/.test(value)) return '宽度和高度必须是 1–102 的整数。'
    const numberValue = Number(value)
    if (!Number.isSafeInteger(numberValue) || numberValue < 1) return '宽度和高度必须是 1–102 的整数。'
    if (numberValue > MAX_BEAD_DIMENSION) return `画板最大为 ${MAX_BEAD_DIMENSION} × ${MAX_BEAD_DIMENSION}。`
    return ''
  }

  function commitBoardDimensions(width: number, height: number) {
    const current = patternRef.current
    const next = resizeBeadPattern(current, width, height)
    const changed = persistPattern(next.cells, '调整画板大小', true, next)
    updateSettings({ width: next.width, height: next.height })
    if (changed) {
      setCompleted((previous) => {
        const mapped = new Set<number>()
        previous.forEach((index) => {
          const x = index % current.width
          const y = Math.floor(index / current.width)
          if (x < next.width && y < next.height) mapped.add(y * next.width + x)
        })
        return mapped
      })
      setSelection(null)
    }
  }

  function requestBoardDimensions(width: number, height: number) {
    const widthError = dimensionValidationMessage(String(width))
    const heightError = dimensionValidationMessage(String(height))
    if (widthError || heightError) {
      setDimensionError(widthError || heightError)
      return
    }
    setDimensionDraft({ width: String(width), height: String(height) })
    setDimensionError('')
    if (width === settings.width && height === settings.height) return
    if (loaded && projectId) {
      const current = patternRef.current
      const hasCroppedContent = current.cells.some((cell, index) => {
        if (cell === EMPTY_CELL) return false
        const x = index % current.width
        const y = Math.floor(index / current.width)
        return x >= width || y >= height
      })
      if (hasCroppedContent) {
        setResizeConfirmation({ width, height })
        return
      }
    }
    commitBoardDimensions(width, height)
  }

  function setBoardSize(width: number, height: number) {
    requestBoardDimensions(width, height)
  }

  function setDimension(key: DimensionKey, rawValue: string) {
    setDimensionDraft((current) => ({ ...current, [key]: rawValue }))
    const errorMessage = dimensionValidationMessage(rawValue)
    if (errorMessage) {
      setDimensionError(errorMessage)
      return
    }

    const value = Number(rawValue)
    const current = settings
    let width = key === 'width' ? value : current.width
    let height = key === 'height' ? value : current.height
    if (current.lockRatio) {
      const ratio = current.width / Math.max(1, current.height)
      if (key === 'width') height = Math.max(1, Math.min(MAX_BEAD_DIMENSION, Math.round(value / Math.max(.0001, ratio))))
      else width = Math.max(1, Math.min(MAX_BEAD_DIMENSION, Math.round(value * ratio)))
    }
    setDimensionDraft({ width: String(width), height: String(height) })
    setDimensionError('')
    // Keep typing separate from applying: resizing only happens after the
    // user presses the explicit apply button.
  }

  function applyDimensionDraft() {
    const widthError = dimensionValidationMessage(dimensionDraft.width)
    const heightError = dimensionValidationMessage(dimensionDraft.height)
    if (widthError || heightError) {
      setDimensionError(widthError || heightError)
      return
    }
    requestBoardDimensions(Number(dimensionDraft.width), Number(dimensionDraft.height))
  }

  function cancelResizeConfirmation() {
    setResizeConfirmation(null)
    setDimensionDraft({ width: String(settings.width), height: String(settings.height) })
    setDimensionError('')
  }

  function confirmResize() {
    if (!resizeConfirmation) return
    const next = resizeConfirmation
    setResizeConfirmation(null)
    setDimensionDraft({ width: String(next.width), height: String(next.height) })
    commitBoardDimensions(next.width, next.height)
  }

  function settleDimensionInput(key: DimensionKey) {
    const errorMessage = dimensionValidationMessage(dimensionDraft[key])
    if (!errorMessage) return
    setDimensionDraft((current) => ({ ...current, [key]: String(settings[key]) }))
    setDimensionError(errorMessage)
  }

  function beginDrawGesture() {
    // Keep the history snapshot immutable while the stroke mutates its own
    // working copy. Sharing this array makes the before-state change along
    // with the brush and leaves finishGesture with an empty diff.
    const before = [...patternRef.current.cells]
    gestureCellsRef.current = [...before]
    pointerRef.current = { kind: 'draw', before, changed: false, lastCell: -1, lastX: 0, lastY: 0 }
  }

  function applyGestureCell(index: number) {
    if (index < 0 || pointerRef.current.kind !== 'draw') return
    if (pointerRef.current.lastCell === index) return
    const current = patternRef.current
    const cells = gestureCellsRef.current
    if (!cells) return
    const nextValue = editorTool === 'eraser' ? EMPTY_CELL : currentColorIndex
    if (cells[index] === nextValue) {
      pointerRef.current.lastCell = index
      return
    }
    cells[index] = nextValue
    pointerRef.current.changed = true
    pointerRef.current.lastCell = index
    const next = { ...current, cells }
    patternRef.current = next
    setPattern(next)
    setSaveStatus('unsaved')
  }

  const finishGesture = useCallback(() => {
    const gesture = pointerRef.current
    if (gesture.kind === 'draw' && gesture.changed && gesture.before) {
      const patches = diffCells(gesture.before, patternRef.current.cells)
      if (patches.length) {
        setHistory((items) => [...items, { patches, label: editorTool === 'eraser' ? '擦除图纸' : '绘制图纸' }].slice(-100))
        setRedoStack([])
      }
    }
    gestureCellsRef.current = null
    craftCompletedRef.current = null
    pointerRef.current = { kind: null, before: null, changed: false, lastCell: -1, lastX: 0, lastY: 0 }
  }, [editorTool])

  function applyCraftCell(index: number, completedValue: boolean) {
    if (index < 0 || patternRef.current.cells[index] === EMPTY_CELL || (craftColor !== null && patternRef.current.cells[index] !== craftColor)) return
    if (pointerRef.current.lastCell === index) return
    const next = craftCompletedRef.current
    if (!next) return
    if (completedValue) next.add(index)
    else next.delete(index)
    pointerRef.current.lastCell = index
    setCompleted(new Set(next))
    setSaveStatus('unsaved')
  }

  function applyCraftSelection(nextSelection: Selection | null) {
    if (!nextSelection) return
    const next = craftCompletedRef.current || new Set(completed)
    const xStart = Math.max(0, Math.min(nextSelection.xStart, nextSelection.xEnd))
    const xEnd = Math.min(patternRef.current.width - 1, Math.max(nextSelection.xStart, nextSelection.xEnd))
    const yStart = Math.max(0, Math.min(nextSelection.yStart, nextSelection.yEnd))
    const yEnd = Math.min(patternRef.current.height - 1, Math.max(nextSelection.yStart, nextSelection.yEnd))
    for (let y = yStart; y <= yEnd; y += 1) {
      for (let x = xStart; x <= xEnd; x += 1) {
        const index = y * patternRef.current.width + x
        if (patternRef.current.cells[index] === EMPTY_CELL || (craftColor !== null && patternRef.current.cells[index] !== craftColor)) continue
        if (craftActionRef.current) next.add(index)
        else next.delete(index)
      }
    }
    craftCompletedRef.current = next
    setCompleted(new Set(next))
    setSaveStatus('unsaved')
  }

  function selectionFromIndexes(startIndex: number, endIndex: number): Selection | null {
    if (startIndex < 0 || endIndex < 0) return null
    const width = patternRef.current.width
    return {
      xStart: startIndex % width,
      yStart: Math.floor(startIndex / width),
      xEnd: endIndex % width,
      yEnd: Math.floor(endIndex / width),
    }
  }

  function cellFromPointer(event: { clientX: number; clientY: number }) {
    const canvas = canvasRef.current
    if (!canvas) return -1
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return -1
    const x = Math.floor((event.clientX - rect.left) / rect.width * patternRef.current.width)
    const y = Math.floor((event.clientY - rect.top) / rect.height * patternRef.current.height)
    if (x < 0 || y < 0 || x >= patternRef.current.width || y >= patternRef.current.height) return -1
    return y * patternRef.current.width + x
  }

  function editCell(index: number) {
    if (index < 0) return
    const current = patternRef.current
    if (editorTool === 'eyedropper') {
      const picked = current.cells[index]
      if (picked !== EMPTY_CELL) {
        setCurrentColorIndex(picked)
        setEditorTool('brush')
        showToast(`已取色 ${current.palette[picked]?.code || ''}`)
      } else showToast('这里是空白格，没有可吸取的颜色。')
      return
    }
    if (editorTool === 'fill') {
      const next = floodFill(current.cells, current.width, current.height, index, currentColorIndex)
      if (persistPattern(next, '填充区域')) showToast('已填充相连区域。')
    }
  }

  function onCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const isCanvasTarget = event.target === canvasRef.current
    if (!isCanvasTarget && editorTool !== 'pan') return
    if (!craftMode && layers.activeLayerId !== 'beads' && editorTool !== 'pan') {
      showToast('请先选择拼豆层，再使用编辑工具。')
      return
    }
    const index = isCanvasTarget ? cellFromPointer(event) : -1
    if (craftMode && editorTool !== 'pan' && (index < 0 || (editorTool !== 'select' && (patternRef.current.cells[index] === EMPTY_CELL || (craftColor !== null && patternRef.current.cells[index] !== craftColor))))) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)
    if (pointersRef.current.size >= 2) {
      event.preventDefault()
      finishGesture()
      selectionStartRef.current = null
      const points = [...pointersRef.current.values()]
      pinchRef.current = { distance: Math.max(1, pointerDistance(points[0], points[1])), center: pointerCenter(points[0], points[1]), zoom: zoomRef.current, pan: panRef.current }
      setIsPanning(true)
      return
    }
    if (editorTool === 'pan') {
      event.preventDefault()
      setIsPanning(true)
      pointerRef.current = { kind: 'pan', before: null, changed: false, lastCell: -1, lastX: event.clientX, lastY: event.clientY }
      return
    }
    if (craftMode) {
      craftCompletedRef.current = new Set(completed)
      craftActionRef.current = patternRef.current.cells[index] !== EMPTY_CELL && (craftColor === null || patternRef.current.cells[index] === craftColor) ? !craftCompletedRef.current.has(index) : true
      if (editorTool === 'select') {
        selectionStartRef.current = index
        setSelection(selectionFromIndexes(index, index))
        pointerRef.current = { kind: 'select', before: null, changed: false, lastCell: index, lastX: event.clientX, lastY: event.clientY }
      } else {
        pointerRef.current = { kind: 'craft', before: null, changed: false, lastCell: -1, lastX: event.clientX, lastY: event.clientY }
        applyCraftCell(index, craftActionRef.current)
      }
      return
    }
    if (editorTool === 'select') {
      selectionStartRef.current = index
      setSelection(selectionFromIndexes(index, index))
      pointerRef.current = { kind: 'select', before: null, changed: false, lastCell: index, lastX: event.clientX, lastY: event.clientY }
      return
    }
    beginDrawGesture()
    if (editorTool === 'brush' || editorTool === 'eraser') applyGestureCell(index)
    else editCell(index)
  }

  function onCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (pointersRef.current.has(event.pointerId)) pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointersRef.current.size >= 2) {
      const points = [...pointersRef.current.values()]
      const pinch = pinchRef.current
      if (pinch) {
        event.preventDefault()
        const distanceRatio = pointerDistance(points[0], points[1]) / pinch.distance
        const center = pointerCenter(points[0], points[1])
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinch.zoom * distanceRatio))
        const nextPan = clampPanToViewport({ x: pinch.pan.x + center.x - pinch.center.x, y: pinch.pan.y + center.y - pinch.center.y }, canvasViewportRef.current, canvasRef.current, pinch.zoom, nextZoom)
        zoomRef.current = nextZoom
        panRef.current = nextPan
        setZoom(nextZoom)
        setPan(nextPan)
      }
      return
    }
    const pointer = pointerRef.current
    if (pointer.kind === 'pan') {
      event.preventDefault()
      const nextPan = clampPanToViewport({ x: panRef.current.x + event.clientX - pointer.lastX, y: panRef.current.y + event.clientY - pointer.lastY }, canvasViewportRef.current, canvasRef.current, zoomRef.current)
      panRef.current = nextPan
      setPan(nextPan)
      pointer.lastX = event.clientX
      pointer.lastY = event.clientY
      return
    }
    if (pointer.kind) event.preventDefault()
    if (pointer.kind === 'craft') {
      applyCraftCell(cellFromPointer(event), craftActionRef.current)
      return
    }
    if (pointer.kind === 'select' && selectionStartRef.current !== null) {
      const index = cellFromPointer(event)
      if (index >= 0) setSelection(selectionFromIndexes(selectionStartRef.current, index))
      return
    }
    if (pointer.kind === 'draw' && (editorTool === 'brush' || editorTool === 'eraser')) applyGestureCell(cellFromPointer(event))
  }

  function onCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const pointer = pointerRef.current
    const wasPinching = Boolean(pinchRef.current)
    if (pointer.kind === 'pan' || wasPinching) event.preventDefault()
    if (pointer.kind === 'select' && craftMode && selectionStartRef.current !== null) {
      const finalSelection = selectionFromIndexes(selectionStartRef.current, cellFromPointer(event))
      if (finalSelection) {
        setSelection(finalSelection)
        applyCraftSelection(finalSelection)
      }
    }
    pointersRef.current.delete(event.pointerId)
    if (wasPinching && pointersRef.current.size < 2) pinchRef.current = null
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* pointer may already be released */ }
    if (pointer.kind === 'select') selectionStartRef.current = null
    finishGesture()
    const remainingPoints = [...pointersRef.current.values()]
    if (wasPinching && remainingPoints.length === 1 && editorTool === 'pan') {
      setIsPanning(true)
      pointerRef.current = { kind: 'pan', before: null, changed: false, lastCell: -1, lastX: remainingPoints[0].x, lastY: remainingPoints[0].y }
    } else if (!remainingPoints.length || wasPinching) {
      setIsPanning(false)
    }
  }

  function onCanvasPointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
    // Pointer capture keeps an active drag alive outside the canvas. If capture
    // is unavailable, commit the partial stroke before the browser drops it.
    if (event.currentTarget.hasPointerCapture(event.pointerId)) return
    if (pointerRef.current.kind === 'select') selectionStartRef.current = null
    pointersRef.current.delete(event.pointerId)
    pinchRef.current = null
    finishGesture()
    if (!pointersRef.current.size) setIsPanning(false)
  }

  useEffect(() => {
    const finishActivePointer = () => {
      selectionStartRef.current = null
      pointersRef.current.clear()
      pinchRef.current = null
      finishGesture()
      setIsPanning(false)
    }
    window.addEventListener('blur', finishActivePointer)
    return () => window.removeEventListener('blur', finishActivePointer)
  }, [finishGesture])

  const undo = useCallback(() => {
    setHistory((items) => {
      const entry = items.at(-1)
      if (!entry) return items
      const current = patternRef.current
      setRedoStack((redo) => [...redo, entry].slice(-100))
      const next = entry.beforeGrid
        ? { ...entry.beforeGrid, palette: [...entry.beforeGrid.palette], cells: [...entry.beforeGrid.cells] }
        : (() => {
          const cells = [...current.cells]
          entry.patches.forEach((patch) => { cells[patch.index] = patch.before })
          return { ...current, cells }
        })()
      patternRef.current = next
      setPattern(next)
      if (entry.beforeGrid) {
        setSettings((currentSettings) => ({ ...currentSettings, width: next.width, height: next.height }))
        setDimensionDraft({ width: String(next.width), height: String(next.height) })
        setDimensionError('')
      }
      setSaveStatus('unsaved')
      if (entry.beforePaletteSettings) setSettings((currentSettings) => ({ ...currentSettings, ...entry.beforePaletteSettings }))
      return items.slice(0, -1)
    })
  }, [])

  const redo = useCallback(() => {
    setRedoStack((items) => {
      const entry = items.at(-1)
      if (!entry) return items
      const current = patternRef.current
      setHistory((historyItems) => [...historyItems, entry].slice(-100))
      const next = entry.afterGrid
        ? { ...entry.afterGrid, palette: [...entry.afterGrid.palette], cells: [...entry.afterGrid.cells] }
        : (() => {
          const cells = [...current.cells]
          entry.patches.forEach((patch) => { cells[patch.index] = patch.after })
          return { ...current, cells }
        })()
      patternRef.current = next
      setPattern(next)
      if (entry.afterGrid) {
        setSettings((currentSettings) => ({ ...currentSettings, width: next.width, height: next.height }))
        setDimensionDraft({ width: String(next.width), height: String(next.height) })
        setDimensionError('')
      }
      setSaveStatus('unsaved')
      if (entry.afterPaletteSettings) setSettings((currentSettings) => ({ ...currentSettings, ...entry.afterPaletteSettings }))
      return items.slice(0, -1)
    })
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const toolByKey: Record<string, EditorTool> = { b: 'brush', e: 'eraser', i: 'eyedropper', g: 'fill', s: 'select', p: 'pan' }
      const nextTool = toolByKey[event.key.toLowerCase()]
      if (nextTool) setEditorTool(nextTool)
      if (event.key.toLowerCase() === 'r') {
        const safeFrom = Math.max(0, Math.min(currentColorIndex, Math.max(0, patternRef.current.palette.length - 1)))
        setReplaceFrom(safeFrom)
        setReplaceWith((current) => current === safeFrom ? (safeFrom === 0 ? 1 : 0) : current)
        setReplaceDialogOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentColorIndex, redo, undo])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    renderPatternToCanvas(canvas, pattern, {
      beadMode: viewMode === 'bead',
      displayGrid,
      displayCodes,
      transparentBackground: Boolean(referenceLayer.visible && referenceLayer.imageUrl),
      completed,
      activeColorIndex: craftMode ? craftColor : null,
      selection,
    })
  }, [beadsLayer.opacity, beadsLayer.visible, completed, craftColor, craftMode, displayCodes, displayGrid, pattern, referenceLayer.imageUrl, referenceLayer.visible, selection, viewMode])

  function updateSettings(patch: Partial<BeadSettings>) {
    setSettings((current) => ({ ...current, ...patch }))
    setSaveStatus('unsaved')
  }

  function switchPalette(brand: BeadSettings['brand'], series: string, mode: BeadSettings['paletteMode']) {
    const current = patternRef.current
    const nextPalette = getPalette(brand, series, mode)
    const samePalette = current.palette.length === nextPalette.length && current.palette.every((color, index) => {
      const next = nextPalette[index]
      return Boolean(next && color.brand === next.brand && color.series === next.series && color.code === next.code && color.hex === next.hex)
    })
    if (brand === settings.brand && series === settings.series && mode === settings.paletteMode && samePalette) return
    const mapColorIndex = (previous: BeadPatternGrid['palette'][number] | undefined) => {
      if (!previous) return -1
      const exact = findPaletteColorByCode(nextPalette, previous.code)
      if (exact) return nextPalette.indexOf(exact)
      return findNearestBeadColor(previous.rgb, nextPalette, settings.matchingMode)
    }
    const nextCells = current.cells.map((cell) => {
      if (cell === EMPTY_CELL) return EMPTY_CELL
      const previous = current.palette[cell]
      const mappedIndex = mapColorIndex(previous)
      return mappedIndex >= 0 ? mappedIndex : EMPTY_CELL
    })
    const currentSelected = current.palette[currentColorIndex]
    const nextSelectedIndex = mapColorIndex(currentSelected)
    const currentReplaceFrom = current.palette[replaceFrom]
    const currentReplaceWith = current.palette[replaceWith]
    const nextReplaceFromIndex = mapColorIndex(currentReplaceFrom)
    const nextReplaceWithIndex = mapColorIndex(currentReplaceWith)
    const beforePaletteSettings: PaletteSettingsSnapshot = { brand: settings.brand, series: settings.series, paletteMode: settings.paletteMode }
    const afterPaletteSettings: PaletteSettingsSnapshot = { brand, series, paletteMode: mode }
    updateSettings({ brand, series, paletteMode: mode })
    if (persistPattern(nextCells, '切换色板', true, { ...current, palette: nextPalette, cells: nextCells }, { before: beforePaletteSettings, after: afterPaletteSettings })) {
      if (nextSelectedIndex >= 0) selectColor(nextSelectedIndex)
      else selectColor(Math.min(currentColorIndex, Math.max(0, nextPalette.length - 1)))
      setReplaceFrom(nextReplaceFromIndex >= 0 ? nextReplaceFromIndex : 0)
      setReplaceWith(nextReplaceWithIndex >= 0 ? nextReplaceWithIndex : Math.min(1, Math.max(0, nextPalette.length - 1)))
      showToast(`已切换为${getPaletteModeDefinition(mode).label}。`)
    }
  }

  function changeBrand(brand: BeadSettings['brand']) {
    const series = getSeriesForBrand(brand)[0] || 'Standard'
    switchPalette(brand, series, settings.paletteMode)
  }

  function changeSeries(series: string) {
    switchPalette(settings.brand, series, settings.paletteMode)
  }

  function changePaletteMode(mode: BeadSettings['paletteMode']) {
    switchPalette(settings.brand, settings.series, mode)
  }

  function resetCropSettings() {
    updateSettings({ cropZoom: 1, cropX: 0, cropY: 0, rotation: 0 })
  }

  function resetImageAdjustments() {
    updateSettings({ brightness: 0, contrast: 0, saturation: 0 })
  }

  function renderAdvancedImageSettings() {
    return <details className={styles.advancedDetails} open>
      <summary className={styles.advancedSummary}>高级图片调整</summary>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>最大颜色数 <span className={styles.formHint}>量化后不超过此数</span></label><select className={styles.select} value={settings.maxColors} onChange={(event) => updateSettings({ maxColors: Number(event.target.value) as BeadSettings['maxColors'] })}>{[8, 12, 16, 24, 32, 0].map((value) => <option key={value} value={value}>{value || '不限'}</option>)}</select></div>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>亮度 <span className={styles.rangeValue}>{settings.brightness}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.brightness} onChange={(event) => updateSettings({ brightness: Number(event.target.value) })} /></div>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>对比度 <span className={styles.rangeValue}>{settings.contrast}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.contrast} onChange={(event) => updateSettings({ contrast: Number(event.target.value) })} /></div>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>饱和度 <span className={styles.rangeValue}>{settings.saturation}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.saturation} onChange={(event) => updateSettings({ saturation: Number(event.target.value) })} /><button type="button" className={styles.panelToggle} onClick={resetImageAdjustments}>重置亮度 / 对比度 / 饱和度</button></div>
      <label className={styles.checkboxRow} style={{ marginTop: 12 }}><input className={styles.checkbox} type="checkbox" checked={settings.whiteAsEmpty} onChange={(event) => updateSettings({ whiteAsEmpty: event.target.checked })} />接近白色的区域视为空白</label>
      <label className={styles.checkboxRow} style={{ marginTop: 9 }}><input className={styles.checkbox} type="checkbox" checked={settings.removeBackground} onChange={(event) => updateSettings({ removeBackground: event.target.checked })} />吸管去背景（使用左上角颜色）</label>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>抖动</label><select className={styles.select} value={settings.dithering} onChange={(event) => updateSettings({ dithering: event.target.value as BeadSettings['dithering'] })}><option value="none">关闭</option><option value="floyd-steinberg">Floyd–Steinberg</option></select></div>
      <div className={styles.fieldGroup}><label className={styles.formLabel}>清理零碎颜色</label><select className={styles.select} value={settings.cleanupThreshold} onChange={(event) => updateSettings({ cleanupThreshold: Number(event.target.value) as BeadSettings['cleanupThreshold'] })}><option value="0">关闭</option><option value="2">≤ 2 颗</option><option value="3">≤ 3 颗</option><option value="5">≤ 5 颗</option><option value="10">≤ 10 颗</option></select></div>
    </details>
  }

  function clearSourceImage() {
    if (sourceObjectUrlRef.current) URL.revokeObjectURL(sourceObjectUrlRef.current)
    sourceObjectUrlRef.current = null
    sourceImageRef.current = null
    setSourceImageUrl(null)
    setSourceImageName('')
    setError('')
  }

  function handleFile(file: File | null) {
    if (!file) return
    const accepted = /^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)
    if (!accepted) return setError('暂不支持这个格式，请选择 JPG、PNG 或 WebP 图片。')
    if (file.size > 20 * 1024 * 1024) return setError('图片不能超过 20MB，请先压缩后再试。')
    setError('')
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      if (image.naturalWidth > 12000 || image.naturalHeight > 12000) {
        URL.revokeObjectURL(url)
        setError('图片像素尺寸过大，请使用 12000 × 12000 以内的图片。')
        return
      }
      if (sourceObjectUrlRef.current) URL.revokeObjectURL(sourceObjectUrlRef.current)
      sourceObjectUrlRef.current = url
      sourceImageRef.current = image
      setSourceImageUrl(url)
      setSourceImageName(file.name)
      showToast('图片已在浏览器本地读取，可以调整后生成。')
    }
    image.onerror = () => { URL.revokeObjectURL(url); setError('图片解析失败，请换一张图片再试。') }
    image.src = url
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    handleFile(event.target.files?.[0] || null)
    event.target.value = ''
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    setDragActive(false)
    handleFile(event.dataTransfer.files?.[0] || null)
  }

  function generate() {
    if (dimensionError || dimensionDraft.width !== String(settings.width) || dimensionDraft.height !== String(settings.height)) {
      setError(dimensionError || '请先输入有效的画板宽度和高度。')
      setActiveMobilePanel('settings')
      return
    }
    const source = sourceImageRef.current
    if (!source) {
      setError('请先上传一张图片，再生成拼豆图纸。')
      setActiveMobilePanel('settings')
      return
    }
    setError('')
    setProcessing(true)
    setActiveMobilePanel('settings')
    window.setTimeout(async () => {
      try {
        const next = await generatePatternFromImageInWorker(source, settings, getPalette(settings.brand, settings.series, settings.paletteMode))
        if (persistPattern(next.cells, '生成新图纸', true, next)) {
          setCompleted(new Set())
          recordStudioEvent('beads', 'project_create',viewerId)
          showToast('图纸已生成，可以继续编辑。')
        }
      } catch {
        setError('图纸生成失败，请降低尺寸或换一张图片再试。')
      } finally {
        setProcessing(false)
      }
    }, 80)
  }

  const persistProject = useCallback(async (silent = false, physicalCoverOverride = physicalCoverImage) => {
    if (savingRef.current) return
    if (dimensionError || dimensionDraft.width !== String(settings.width) || dimensionDraft.height !== String(settings.height)) {
      if (!silent) showToast(dimensionError || '请先输入有效的画板宽度和高度。')
      return
    }
    savingRef.current = true
    const now = new Date().toISOString()
    const localId = projectId || createStudioId()
    const requestedCloudId = cloudProjectId || (projectId && !projectId.startsWith('local-') ? projectId : null)
    const data: BeadProjectData = { version: CURRENT_BEAD_PROJECT_VERSION, tool: 'beads', settings, pattern: patternRef.current, completed: [...completed], layers: layersForPersistence(layers) }
    const savedFingerprint=JSON.stringify({...data,draftTitle:title,draftPhysicalCover:physicalCoverOverride,draftVisibility:visibility})
    const summary = calculateMaterialList(patternRef.current, packSize)
    const localProject: StudioLocalProject = {
      id: localId,
      toolSlug: 'beads',
      title: title.trim() || '未命名图纸',
      description: '拼豆图纸作品',
      version: CURRENT_BEAD_PROJECT_VERSION,
      data,
      thumbnailUrl: renderPatternToDataUrl(patternRef.current, { displayGrid: true, displayCodes: false }),
      physicalCoverImage: physicalCoverOverride,
      visibility,
      reviewStatus,
      createdAt: createdAt || now,
      updatedAt: now,
      lastOpenedAt: now,
      metadata: { width: summary.width, height: summary.height, totalBeads: summary.totalBeads, colorCount: summary.colorCount },
      supportedExportFormats: beadsTool.supportedExportFormats,
    }
    setSaveStatus('saving')
    try {
      await draftSaveInFlight.current?.catch(()=>false)
      const savedDraftRevision=draftRevision.current.get(draftSlot)
      await saveLocalStudioProject(localProject,viewerId)
      let resolvedId = localId
      let remoteProject: Partial<StudioLocalProject> | null = null
      if (isAuthenticated) {
        let response: Response
        try {
          const savePayload = {
            ...(requestedCloudId ? { projectId: requestedCloudId } : {}),
            toolSlug: 'beads',
            title: localProject.title,
            description: localProject.description,
            version: CURRENT_BEAD_PROJECT_VERSION,
            data,
            thumbnailUrl: localProject.thumbnailUrl,
            physicalCoverImage: physicalCoverOverride,
          }
          response = await fetch('/api/studio/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(savePayload),
          })
        } catch {
          savingRef.current = false
          setSaveStatus('failed')
          if (!silent) showToast('云端保存失败，请检查网络后重试。')
          return
        }
        if (!response.ok) {
          const message = await readStudioSaveErrorMessage(response)
          savingRef.current = false
          setSaveStatus('failed')
          if (!silent) showToast(message)
          return
        }
        const body = await response.json() as { project?: Partial<StudioLocalProject> }
        remoteProject = body.project || null
        const savedProject = remoteProject
        const savedCloudId = typeof savedProject?.id === 'string' ? savedProject.id.trim() : ''
        if (!savedProject || !savedCloudId) throw new Error('云端存档未返回项目 ID')
        resolvedId = savedCloudId
        if (savedCloudId !== localId) {
          const stored=await saveLocalStudioProject({ ...localProject, ...savedProject, id: resolvedId, thumbnailUrl: savedProject.thumbnailUrl || localProject.thumbnailUrl, physicalCoverImage: savedProject.physicalCoverImage ?? physicalCoverOverride },viewerId)
          if(stored)await deleteLocalStudioProject(localId,viewerId)
        }
        setCloudProjectId(savedCloudId)
      } else {
        setCloudProjectId(null)
      }
      setProjectId(resolvedId)
      setCreatedAt(localProject.createdAt)
      // A cloud response must never clear an edit made while it was pending.
      if(draftAccountCallbacks.current.fingerprint()===savedFingerprint){
        if(viewerId){
          if(savedDraftRevision&&await deletePrivateEditorDraft(viewerId,draftSlot,savedDraftRevision))draftRevision.current.set(draftSlot,null)
        }else clearStudioDraft(draftSlot,viewerId)
        lastDraftFingerprint.current=savedFingerprint
        if(draftAccountCallbacks.current.fingerprint()===savedFingerprint)setSaveStatus('saved')
        else setSaveStatus('unsaved')
      }else setSaveStatus('unsaved')
      recordStudioEvent('beads', 'project_save',viewerId)
      if (!silent) showToast(isAuthenticated ? '作品已保存到云端。' : '作品已保存到此设备；登录后可跨设备同步。')
    } catch {
      setSaveStatus('failed')
      if (!silent) showToast(isAuthenticated ? '已保存到此设备，但云端同步失败。' : '已保存到此设备。')
    } finally {
      savingRef.current = false
      if(draftAccountCallbacks.current.fingerprint()!==savedFingerprint)window.setTimeout(()=>{void draftAccountCallbacks.current.save()},0)
    }
  }, [cloudProjectId, completed, createdAt, dimensionDraft.height, dimensionDraft.width, dimensionError, isAuthenticated, layers, packSize, physicalCoverImage, projectId, reviewStatus, settings, showToast, title, visibility,viewerId,draftSlot])

  useEffect(() => {
    persistProjectRef.current = persistProject
    return () => {
      if (persistProjectRef.current === persistProject) persistProjectRef.current = null
    }
  }, [persistProject])

  async function readStudioSaveErrorMessage(response: Response): Promise<string> {
    try {
      const payload = await response.clone().json() as { message?: string; code?: string }
      if (payload && typeof payload.message === 'string' && payload.message) return payload.message
    } catch {
      // ignore JSON parse errors and fall back to status-based classification
    }
    if (response.status === 401) return '登录状态已失效，请重新登录'
    if (response.status === 403) return '请求来源校验失败，请刷新页面后重试'
    if (response.status === 413) return '作品数据过大，无法保存到云端'
    if (response.status === 400) return '作品数据格式错误，请重新尝试保存'
    if (response.status === 503) return '登录服务暂时不可用，请稍后再试'
    return '云端保存失败，请稍后重试'
  }

  useEffect(() => {
    if (!loaded || !projectId || saveStatus !== 'unsaved') return
    const timer = window.setTimeout(() => { void persistProject(true) }, 6500)
    return () => window.clearTimeout(timer)
  }, [loaded, pattern, persistProject, physicalCoverImage, projectId, saveStatus, settings, title])

  async function exportFile(format: StudioExportFormat, options?: { includePhysicalCover?: boolean }) {
    const name = (title.trim() || '拼豆图纸').replace(/[\\/:*?"<>|]/g, '_')
    try {
      if (format === 'PNG') {
        if (options?.includePhysicalCover && physicalCoverImage) {
          const blob = await createPatternWithPhysicalCoverPng(patternRef.current, physicalCoverImage, { beadMode: viewMode === 'bead', displayGrid, displayCodes, renderScale: DEFAULT_BEAD_EXPORT_SCALE })
          downloadBlob(blob, `${name}.png`)
        } else {
          downloadUrl(renderPatternToDataUrl(patternRef.current, { beadMode: viewMode === 'bead', displayGrid, displayCodes, transparentBackground, renderScale: DEFAULT_BEAD_EXPORT_SCALE }), `${name}.png`)
        }
      } else if (format === 'PDF') {
        downloadBlob(createBeadPatternPdf(patternRef.current, title), `${name}.pdf`)
      } else {
        showToast(`${format} 导出将在对应工具上线后提供。`)
        return
      }
      recordStudioEvent('beads', 'project_export',viewerId)
      showToast(`${format} 文件已开始下载。`)
    } catch {
      showToast('导出失败，请稍后再试。')
    }
  }

  async function updateLocalPublicationStatus(projectKey: string, nextVisibility: StudioVisibility, nextReviewStatus: StudioReviewStatus) {
    const localProject = await getLocalStudioProject(projectKey,viewerId)
    if (localProject) await saveLocalStudioProject({ ...localProject, visibility: nextVisibility, reviewStatus: nextReviewStatus, updatedAt: new Date().toISOString() },viewerId)
  }

  async function share() {
    if (!isAuthenticated) {
      showToast('登录后保存并发布作品，才能生成公开分享链接。')
      return
    }
    if (saveStatus === 'saving') {
      showToast('作品正在保存，请稍候再分享。')
      return
    }
    if (!cloudProjectId) {
      showToast('请先保存作品，再申请发布。私密项目不会直接生成公开链接。')
      return
    }
    if (saveStatus !== 'saved') {
      showToast('请先保存最新修改，再申请发布。')
      return
    }
    const shareProjectId = cloudProjectId
    if ((visibility === 'PUBLIC' && reviewStatus === 'APPROVED') || visibility === 'UNLISTED') {
      try {
        const result = await shareContent({ title: title.trim() || '拼豆图纸', text: '来自贝多芬与我的拼豆图纸', url: `${window.location.origin}/studio/project/${encodeURIComponent(shareProjectId)}` })
        showToast(result === 'shared' ? '已打开分享面板。' : '作品链接已复制。')
      } catch {
        showToast('分享已取消。')
      }
      return
    }
    if (reviewStatus === 'PENDING') {
      showToast('作品正在等待公开审核，通过后即可生成分享链接。')
      return
    }
    try {
      const response = await fetch(`/api/studio/projects/${encodeURIComponent(shareProjectId)}/publish`, { method: 'POST' })
      const body = await response.json() as { message?: string; visibility?: StudioVisibility; reviewStatus?: StudioReviewStatus }
      if (!response.ok) throw new Error(body.message || 'publish failed')
      const nextVisibility = body.visibility || 'PUBLIC'
      const nextReviewStatus = body.reviewStatus || 'PENDING'
      setVisibility(nextVisibility)
      setReviewStatus(nextReviewStatus)
      await updateLocalPublicationStatus(shareProjectId, nextVisibility, nextReviewStatus)
      recordStudioEvent('beads', 'project_publish',viewerId)
      showToast(body.message || '已提交公开审核。')
    } catch (publishError) {
      showToast(publishError instanceof Error ? publishError.message : '提交公开审核失败，请稍后重试。')
    }
  }

  function openReplaceDialog(from = currentColorIndex) {
    const safeFrom = Math.max(0, Math.min(from, Math.max(0, patternRef.current.palette.length - 1)))
    setReplaceFrom(safeFrom)
    setReplaceWith(replaceWith === safeFrom ? (safeFrom === 0 ? 1 : 0) : replaceWith)
    setReplaceDialogOpen(true)
  }

  function replaceSelectedColor() {
    if (replaceFrom === replaceWith) return
    const amount = patternRef.current.cells.filter((cell) => cell === replaceFrom).length
    if (!amount) return showToast('当前颜色没有出现在图纸中。')
    if (persistPattern(replaceColor(patternRef.current.cells, replaceFrom, replaceWith), '全局换色')) {
      setReplaceDialogOpen(false)
      selectColor(replaceWith)
      showToast(`已替换 ${amount} 颗拼豆。`)
    }
  }

  function clearPattern() {
    const next = new Array<number>(patternRef.current.cells.length).fill(EMPTY_CELL)
    if (persistPattern(next, '清空图纸')) {
      setCompleted(new Set())
      showToast('图纸已清空，可以撤回。')
    }
  }

  function updateSelection(value: number) {
    if (!selection) return
    const xStart = Math.max(0, Math.min(selection.xStart, selection.xEnd))
    const xEnd = Math.min(patternRef.current.width - 1, Math.max(selection.xStart, selection.xEnd))
    const yStart = Math.max(0, Math.min(selection.yStart, selection.yEnd))
    const yEnd = Math.min(patternRef.current.height - 1, Math.max(selection.yStart, selection.yEnd))
    const cells = [...patternRef.current.cells]
    for (let y = yStart; y <= yEnd; y += 1) {
      for (let x = xStart; x <= xEnd; x += 1) cells[y * patternRef.current.width + x] = value
    }
    if (persistPattern(cells, value === EMPTY_CELL ? '清除选区' : '填充选区')) showToast(value === EMPTY_CELL ? '已清除选区。' : '已用当前颜色填充选区。')
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await previewStageRef.current?.requestFullscreen()
    } catch {
      showToast('当前浏览器不支持全屏预览。')
    }
  }

  function resetView() {
    zoomRef.current = 1
    panRef.current = { x: 0, y: 0 }
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  function dismissOnboarding() {
    markBeadStudioOnboardingSeen(getBeadStudioOnboardingStorage())
    setOnboardingOpen(false)
  }

  function selectRightPanel(panel: RightPanel) {
    setActiveRightPanel(panel)
    setActiveMobilePanel(panel)
  }

  function selectMobilePanel(panel: MobilePanel) {
    setActiveMobilePanel(panel)
    if (panel !== 'settings') setActiveRightPanel(panel)
  }

  const mobilePanelClass = (panel: MobilePanel) => activeMobilePanel === panel ? '' : styles.mobilePanelHidden
  const rightPanelClass = (panel: RightPanel) => activeRightPanel === panel ? '' : styles.rightPanelHidden
  const canvasViewportClassName = [styles.canvasViewport, editorTool === 'pan' ? styles.canvasViewportPan : '', isPanning ? styles.canvasViewportPanning : ''].filter(Boolean).join(' ')
  const palette = pattern.palette
  const replacementAmount = pattern.cells.filter((cell) => cell === replaceFrom).length
  return <>
  <StudioToolShell tool={beadsTool} title={title} saveStatus={saveStatus} onSave={() => void persistProject(false)} onShare={share} shareDisabled={saveStatus === 'saving'} onExport={exportFile} physicalCoverImage={physicalCoverImage} openExportOnMount={requestedExport}>
    <div className={styles.beadsPage}>
      {onboardingOpen ? <BeadStudioOnboarding onDismiss={dismissOnboarding} /> : null}
      <div className={styles.mobilePanelTabs} role="tablist" aria-label="拼豆工具面板">
        {([['settings', '设置'], ['color', '颜色'], ['layers', '图层'], ['materials', '材料'], ['view', '视图'], ['more', '更多']] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={activeMobilePanel === key} className={`${styles.mobilePanelTab} ${activeMobilePanel === key ? styles.mobilePanelTabActive : ''}`} onClick={() => selectMobilePanel(key)}>{label}</button>)}
      </div>
      <div className={styles.beadsWorkspace}>
        <aside className={`${styles.beadsPanel} ${styles.beadsSettingsPanel} ${mobilePanelClass('settings')}`}>
          <section className={`${styles.panelSection} ${styles.panelSectionFirst}`}>
            <div className={styles.panelHeader}><div><span className={styles.panelStep}>01 / START</span><h2 className={styles.panelTitle}>上传图片</h2></div><button type="button" className={styles.panelToggle} onClick={clearSourceImage}>清空</button></div>
            {sourceImageUrl ? <div className={styles.sourcePreview}>
              <img src={sourceImageUrl} alt="已选择的本地图片预览" className={styles.sourcePreviewImage} style={{ transform: `translate(${settings.cropX / 2}%, ${settings.cropY / 2}%) scale(${settings.cropZoom}) rotate(${settings.rotation}deg)` }} draggable={false} />
              <span className={styles.sourcePreviewOverlay}>{sourceImageName || '本地图片'}</span>
              <label className={styles.sourceReplaceButton}>
                <input className={styles.sourceReplaceInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={onFileChange} aria-label="更换图片" />
                <UiIcon name="edit" /><span className={styles.sourceReplaceText}>更换图片</span>
              </label>
            </div> : <label className={`${styles.uploadDropzone} ${dragActive ? styles.uploadDropzoneActive : ''}`} onDragOver={(event) => { event.preventDefault(); setDragActive(true) }} onDragLeave={() => setDragActive(false)} onDrop={onDrop}>
              <input className={styles.uploadInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={onFileChange} aria-label="选择图片" />
              <span className={styles.uploadIcon}><UiIcon name="camera" /></span><span className={styles.uploadTitle}>点击或拖入图片</span><span className={styles.uploadHint}>JPG / PNG / WebP · 最大 20MB<br />原图只在本地处理</span>
            </label>}
            {sourceImageUrl ? <div className={styles.fieldGroup}><label className={styles.formLabel}>缩放 <span className={styles.rangeValue}>{settings.cropZoom.toFixed(2)}×</span></label><input className={styles.range} type="range" min="1" max="2.5" step="0.05" value={settings.cropZoom} onChange={(event) => updateSettings({ cropZoom: Number(event.target.value) })} /><label className={styles.formLabel}>水平 / 垂直 <span className={styles.rangeValue}>{settings.cropX} / {settings.cropY}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.cropX} onChange={(event) => updateSettings({ cropX: Number(event.target.value) })} /><input className={styles.range} type="range" min="-100" max="100" value={settings.cropY} onChange={(event) => updateSettings({ cropY: Number(event.target.value) })} /><label className={styles.formLabel}>旋转 <span className={styles.rangeValue}>{settings.rotation}°</span></label><input className={styles.range} type="range" min="-180" max="180" value={settings.rotation} onChange={(event) => updateSettings({ rotation: Number(event.target.value) })} /><button type="button" className={styles.panelToggle} onClick={resetCropSettings}>重置裁切</button></div> : null}
            <div className={styles.fieldGroup}><label className={styles.formLabel}>裁切比例</label><div className={styles.ratioGrid}>{(['free', '1:1', '4:3', '3:4', '16:9', '9:16'] as const).map((ratio) => <button key={ratio} type="button" className={`${styles.ratioButton} ${settings.cropRatio === ratio ? styles.ratioActive : ''}`} onClick={() => updateSettings({ cropRatio: ratio })}>{ratio === 'free' ? '自由' : ratio}</button>)}</div></div>
          </section>
          <section className={styles.panelSection}>
            <div className={styles.panelHeader}><div><span className={styles.panelStep}>02 / SETUP</span><h2 className={styles.panelTitle}>图纸设置</h2></div></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>作品名称</label><input className={styles.numberInput} value={title} onChange={(event) => { setTitle(event.target.value); setSaveStatus('unsaved') }} maxLength={80} /></div>
            <div className={styles.fieldGroup}>
              <label className={styles.formLabel}>画板大小 <span className={styles.formHint}>单位：格 · {settings.lockRatio ? '比例已锁定' : '宽高可独立设置'} · 最大 {MAX_BEAD_DIMENSION}×{MAX_BEAD_DIMENSION}</span></label>
              <div className={styles.customSizePanel}>
                <div className={styles.sizeRow}>
                  <label className={styles.dimensionInput}><span>宽度</span><input className={styles.numberInput} type="number" min="1" max={MAX_BEAD_DIMENSION} step="1" inputMode="numeric" value={dimensionDraft.width} onChange={(event) => setDimension('width', event.target.value)} onBlur={() => settleDimensionInput('width')} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyDimensionDraft() } }} aria-label="图纸宽度" aria-invalid={Boolean(dimensionError)} /></label>
                  <label className={styles.dimensionInput}><span>高度</span><input className={styles.numberInput} type="number" min="1" max={MAX_BEAD_DIMENSION} step="1" inputMode="numeric" value={dimensionDraft.height} onChange={(event) => setDimension('height', event.target.value)} onBlur={() => settleDimensionInput('height')} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyDimensionDraft() } }} aria-label="图纸高度" aria-invalid={Boolean(dimensionError)} /></label>
                </div>
                <p className={styles.sizeSummary}>当前：{settings.width} × {settings.height} 格</p>
                {dimensionError ? <p className={styles.dimensionError} role="alert">{dimensionError}</p> : null}
                <button type="button" className={`${styles.actionButton} ${styles.actionButtonPrimary}`} onClick={applyDimensionDraft}>应用尺寸</button>
              </div>
              <div className={styles.presetRow} aria-label="常用画板尺寸">{BOARD_PRESETS.map(([width, height]) => <button key={`${width}x${height}`} type="button" className={`${styles.preset} ${settings.width === width && settings.height === height ? styles.presetActive : ''}`} onClick={() => setBoardSize(width, height)}>{width}×{height}</button>)}</div>
              <label className={styles.checkboxRow} style={{ marginTop: 10 }}><input className={styles.checkbox} type="checkbox" checked={settings.lockRatio} onChange={(event) => updateSettings({ lockRatio: event.target.checked })} />锁定宽高比</label>
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.formLabel}>实物封面 <span className={styles.formHint}>选填</span></label>
              {physicalCoverPreviewUrl || physicalCoverImage ? <div className={styles.physicalCoverEditor}>
                <img src={physicalCoverPreviewUrl || physicalCoverImage || ''} alt={`${title || '作品'}实物封面`} className={styles.physicalCoverPreview} />
                <div className={styles.physicalCoverActions}>
                  <label className={styles.actionButton}><input className={styles.uploadInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.avif,.heic,.heif" onChange={(event) => { handlePhysicalCoverFile(event.target.files?.[0] || null); event.target.value = '' }} />更换</label>
                  <button type="button" className={styles.actionButton} onClick={deletePhysicalCover} disabled={physicalCoverUploading}>删除</button>
                </div>
              </div> : <label className={styles.physicalCoverUpload}>
                <input className={styles.uploadInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.avif,.heic,.heif" onChange={(event) => { handlePhysicalCoverFile(event.target.files?.[0] || null); event.target.value = '' }} />
                <UiIcon name="upload" /><span>{physicalCoverUploading ? '正在上传实物封面…' : '＋ 上传实物照片'}</span><small>可以上传完成后的实物照片，让大家更直观地看到作品效果。</small>
              </label>}
              {physicalCoverUploading ? <p className={styles.settingsSubtle}>正在安全保存实物封面…</p> : null}
            </div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>图片类型</label><div className={styles.segmented}><button type="button" className={`${styles.segment} ${settings.imageType === 'cartoon' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ imageType: 'cartoon' })}>卡通 / 像素</button><button type="button" className={`${styles.segment} ${settings.imageType === 'photo' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ imageType: 'photo' })}>照片</button></div></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>品牌 / 系列</label><div className={styles.sizeRow}><select className={styles.select} value={settings.brand} onChange={(event) => changeBrand(event.target.value as BeadSettings['brand'])}>{supportedBeadBrands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}</select><select className={styles.select} value={settings.series} onChange={(event) => changeSeries(event.target.value)}>{getSeriesForBrand(settings.brand).map((series) => <option key={series} value={series}>{series}</option>)}</select></div><label className={styles.formLabel} style={{ marginTop: 11 }}>颜色范围 <span className={styles.rangeValue}>{palette.length} / {paletteCoverage.requested} 已载入</span></label><div className={styles.paletteModeSwitch}>{PALETTE_MODES.map((mode) => <button key={mode.id} type="button" className={`${styles.paletteModeButton} ${settings.paletteMode === mode.id ? styles.paletteModeButtonActive : ''}`} onClick={() => changePaletteMode(mode.id)}>{mode.shortLabel}</button>)}</div><p className={styles.settingsSubtle}>{getPaletteSourceNote(settings.brand, settings.series)} 当前可用 {paletteCoverage.available} 色。</p></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>颜色匹配</label><div className={styles.segmented}><button type="button" className={`${styles.segment} ${settings.matchingMode === 'fast' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'fast' })}>快速</button><button type="button" className={`${styles.segment} ${settings.matchingMode === 'balanced' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'balanced' })}>均衡</button><button type="button" className={`${styles.segment} ${settings.matchingMode === 'precise' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'precise' })}>精确</button></div></div>
            <details className={styles.advancedDetails}><summary className={styles.advancedSummary}>更多图像调整</summary><div className={styles.fieldGroup}><label className={styles.formLabel}>最大颜色数 <span className={styles.formHint}>量化后不超过此数</span></label><select className={styles.select} value={settings.maxColors} onChange={(event) => updateSettings({ maxColors: Number(event.target.value) as BeadSettings['maxColors'] })}>{[8, 12, 16, 24, 32, 0].map((value) => <option key={value} value={value}>{value || '不限'}</option>)}</select></div><div className={styles.fieldGroup}><label className={styles.formLabel}>亮度 <span className={styles.rangeValue}>{settings.brightness}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.brightness} onChange={(event) => updateSettings({ brightness: Number(event.target.value) })} /></div><div className={styles.fieldGroup}><label className={styles.formLabel}>对比度 <span className={styles.rangeValue}>{settings.contrast}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.contrast} onChange={(event) => updateSettings({ contrast: Number(event.target.value) })} /></div><div className={styles.fieldGroup}><label className={styles.formLabel}>饱和度 <span className={styles.rangeValue}>{settings.saturation}</span></label><input className={styles.range} type="range" min="-100" max="100" value={settings.saturation} onChange={(event) => updateSettings({ saturation: Number(event.target.value) })} /><button type="button" className={styles.panelToggle} onClick={resetImageAdjustments}>重置亮度 / 对比度 / 饱和度</button></div><label className={styles.checkboxRow} style={{ marginTop: 12 }}><input className={styles.checkbox} type="checkbox" checked={settings.whiteAsEmpty} onChange={(event) => updateSettings({ whiteAsEmpty: event.target.checked })} />接近白色的区域视为空白</label><label className={styles.checkboxRow} style={{ marginTop: 9 }}><input className={styles.checkbox} type="checkbox" checked={settings.removeBackground} onChange={(event) => updateSettings({ removeBackground: event.target.checked })} />吸管去背景（使用左上角颜色）</label><div className={styles.fieldGroup}><label className={styles.formLabel}>抖动</label><select className={styles.select} value={settings.dithering} onChange={(event) => updateSettings({ dithering: event.target.value as BeadSettings['dithering'] })}><option value="none">关闭</option><option value="floyd-steinberg">Floyd–Steinberg</option></select></div><div className={styles.fieldGroup}><label className={styles.formLabel}>清理零碎颜色</label><select className={styles.select} value={settings.cleanupThreshold} onChange={(event) => updateSettings({ cleanupThreshold: Number(event.target.value) as BeadSettings['cleanupThreshold'] })}><option value="0">关闭</option><option value="2">≤ 2 颗</option><option value="3">≤ 3 颗</option><option value="5">≤ 5 颗</option><option value="10">≤ 10 颗</option></select></div></details>
            <button type="button" className={styles.generateButton} onClick={generate} disabled={processing}><UiIcon name="grid" className={styles.generateButtonIcon} /><span className={styles.generateButtonText}>{processing ? '正在生成…' : '生成拼豆图纸'}</span></button>
            <p className={`${styles.settingsSubtle} ${styles.generateHint}`}>生成和编辑都在浏览器本地完成，原图不会自动上传到服务器。</p>
          </section>
          <section className={styles.panelSection}>
            <div className={styles.panelHeader}><div><span className={styles.panelStep}>03 / EDIT</span><h2 className={styles.panelTitle}>颜色面板</h2></div><span className={styles.formHint}>{palette.length} 色</span></div>
            <BeadPalettePicker palette={palette} selectedIndex={currentColorIndex} onSelect={selectColor} recentCodes={recentColorCodes} onRecentChange={rememberColorCode} label="画笔颜色" />
            <p className={styles.settingsSubtle}>支持搜索色号、颜色名称和手动输入；点击画布中的颜色可用吸管取色。</p>
          </section>
        </aside>

          <section className={styles.beadsPreviewPanel}>
            <header className={styles.previewHeader}><div><strong className={styles.previewTitle}>图纸预览</strong><p className={styles.previewMeta}>{pattern.width} × {pattern.height} 颗 · {settings.brand} {settings.series}{craftMode && activeMaterial ? ` · 正在拼 ${activeMaterial.code}` : ''}</p></div><div className={styles.viewToggle}><button type="button" className={`${styles.viewToggleButton} ${viewMode === 'grid' ? styles.viewToggleActive : ''}`} onClick={() => setViewMode('grid')}>图纸</button><button type="button" className={`${styles.viewToggleButton} ${viewMode === 'bead' ? styles.viewToggleActive : ''}`} onClick={() => setViewMode('bead')}>圆豆</button></div></header>
          <div ref={previewStageRef} className={`${styles.previewStage} ${isFullscreen ? styles.previewStageFullscreen : ''}`}><div ref={canvasViewportRef} className={canvasViewportClassName} onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={onCanvasPointerUp} onPointerCancel={onCanvasPointerUp} onPointerLeave={onCanvasPointerLeave}><div className={`${styles.canvasFrame} ${styles.canvasStage}`} style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>{referenceLayer.imageUrl ? <img src={referenceLayer.imageUrl} alt="参考图层" className={styles.referenceImage} style={{ opacity: referenceLayer.visible ? referenceLayer.opacity / 100 : 0, transform: `translate(${referenceLayer.transform.x}%, ${referenceLayer.transform.y}%) scale(${referenceLayer.transform.scale}) rotate(${referenceLayer.transform.rotation}deg)` }} draggable={false} /> : null}<canvas ref={canvasRef} className={styles.previewCanvas} style={{ opacity: beadsLayer.visible ? beadsLayer.opacity / 100 : 0 }} aria-label="拼豆图纸编辑画布" /></div>{displayCoordinates && canvasMetrics ? <div className={styles.rulerOverlay} aria-hidden="true"><div className={styles.rulerCorner} /><div className={styles.rulerTrackTop}>{coordinateValues(pattern.width, canvasMetrics.width / Math.max(1, pattern.width)).map((value) => <span key={`column-${value}`} className={`${styles.rulerLabel} ${value % 5 === 0 ? styles.rulerLabelFive : ''} ${value % 10 === 0 ? styles.rulerLabelTen : ''}`} style={{ left: canvasMetrics.left - 36 + (value - .5) * canvasMetrics.width / Math.max(1, pattern.width) }}>{value}</span>)}</div><div className={styles.rulerTrackLeft}>{coordinateValues(pattern.height, canvasMetrics.height / Math.max(1, pattern.height)).map((value) => <span key={`row-${value}`} className={`${styles.rulerLabel} ${value % 5 === 0 ? styles.rulerLabelFive : ''} ${value % 10 === 0 ? styles.rulerLabelTen : ''}`} style={{ top: canvasMetrics.top - 25 + (value - .5) * canvasMetrics.height / Math.max(1, pattern.height) }}>{value}</span>)}</div></div> : null}</div>{processing ? <div className={styles.processing}><i className={styles.processingMark} /><span>正在分析图片并匹配色板…</span></div> : null}</div>
          <div className={styles.previewFooter}><div className={styles.previewTools} aria-label="图纸工具"><button type="button" className={`${styles.iconButton} ${editorTool === 'brush' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('brush')} aria-label="画笔" title="画笔（B）"><UiIcon name="brush" /><span className={styles.toolButtonText}>画笔</span></button><button type="button" className={`${styles.iconButton} ${editorTool === 'eraser' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('eraser')} aria-label="橡皮擦" title="橡皮擦（E）"><UiIcon name="eraser" /><span className={styles.toolButtonText}>橡皮</span></button><button type="button" className={`${styles.iconButton} ${editorTool === 'eyedropper' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('eyedropper')} aria-label="吸管" title="吸管（I）"><UiIcon name="eyedropper" /><span className={styles.toolButtonText}>吸管</span></button><button type="button" className={`${styles.iconButton} ${editorTool === 'fill' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('fill')} aria-label="填充" title="填充（G）"><UiIcon name="fill" /><span className={styles.toolButtonText}>填充</span></button><button type="button" className={`${styles.iconButton} ${editorTool === 'select' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('select')} aria-label="选区" title="选区（S）"><UiIcon name="select" /><span className={styles.toolButtonText}>选区</span></button><button type="button" className={`${styles.iconButton} ${editorTool === 'pan' ? styles.iconButtonActive : ''}`} onClick={() => setEditorTool('pan')} aria-label="移动画布" title="移动画布（P）"><UiIcon name="move" /><span className={styles.toolButtonText}>移动</span></button><button type="button" className={styles.iconButton} onClick={() => openReplaceDialog()} aria-label="换色" title="换色（R）"><UiIcon name="replace" /><span className={styles.toolButtonText}>换色</span></button><button type="button" className={styles.iconButton} onClick={undo} disabled={!history.length} aria-label="撤回" title="撤回（Ctrl+Z）"><UiIcon name="undo" /><span className={styles.toolButtonText}>撤回</span></button><button type="button" className={styles.iconButton} onClick={redo} disabled={!redoStack.length} aria-label="重做" title="重做（Ctrl+Shift+Z）"><UiIcon name="redo" /><span className={styles.toolButtonText}>重做</span></button><button type="button" className={styles.iconButton} onClick={() => setZoomAroundPoint(zoomRef.current + .2)} aria-label="放大" title="放大"><UiIcon name="zoom-in" /><span className={styles.toolButtonText}>放大</span></button><button type="button" className={styles.iconButton} onClick={() => setZoomAroundPoint(zoomRef.current - .2)} aria-label="缩小" title="缩小"><UiIcon name="zoom-out" /><span className={styles.toolButtonText}>缩小</span></button><button type="button" className={styles.iconButton} onClick={resetView} aria-label="适应画布" title="适应画布"><UiIcon name="fit" /><span className={styles.toolButtonText}>适应</span></button><button type="button" className={styles.iconButton} onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? '退出全屏' : '全屏预览'} title={isFullscreen ? '退出全屏' : '全屏预览'}><UiIcon name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} /><span className={styles.toolButtonText}>{isFullscreen ? '退出' : '全屏'}</span></button><button type="button" className={styles.iconButton} onClick={clearPattern} aria-label="清空图纸" title="清空图纸"><UiIcon name="trash" /><span className={styles.toolButtonText}>清空</span></button></div><div className={styles.previewLegend}><label className={styles.legendItem}><input className={styles.checkbox} type="checkbox" checked={displayGrid} onChange={(event) => setDisplayGrid(event.target.checked)} />网格</label><label className={styles.legendItem}><input className={styles.checkbox} type="checkbox" checked={displayCodes} onChange={(event) => setDisplayCodes(event.target.checked)} />色号</label><label className={styles.legendItem}><input className={styles.checkbox} type="checkbox" checked={displayCoordinates} onChange={(event) => setDisplayCoordinates(event.target.checked)} />坐标尺</label></div></div>
          {selection ? <div className={styles.selectionBar}><span>已选 {Math.abs(selection.xEnd - selection.xStart) + 1} × {Math.abs(selection.yEnd - selection.yStart) + 1} 格</span><button type="button" className={styles.selectionAction} onClick={() => updateSelection(currentColorIndex)}>填充选区</button><button type="button" className={styles.selectionAction} onClick={() => updateSelection(EMPTY_CELL)}>清除选区</button><button type="button" className={styles.selectionAction} onClick={() => setSelection(null)}>取消</button></div> : null}
        </section>

        <aside className={styles.beadsStatsPanel}>
          <nav className={styles.rightPanelToolbar} role="tablist" aria-label="右侧编辑面板">
            {RIGHT_PANEL_OPTIONS.map(({ id, label, icon }) => <button key={id} type="button" role="tab" aria-selected={activeRightPanel === id} className={`${styles.rightPanelTab} ${activeRightPanel === id ? styles.rightPanelTabActive : ''}`} onClick={() => selectRightPanel(id)}><UiIcon name={icon} /><span>{label}</span></button>)}
          </nav>
          <section className={`${styles.panelSection} ${styles.rightPanelPanel} ${styles.colorPanel} ${rightPanelClass('color')} ${mobilePanelClass('color')}`}>
            <div className={styles.panelHeader}><div><span className={styles.panelStep}>COLOR / 03</span><h2 className={styles.panelTitle}><UiIcon name="palette" className={styles.inlineIcon} /> 颜色面板</h2></div><span className={styles.formHint}>{palette.length} 色</span></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>品牌 / 系列</label><div className={styles.sizeRow}><select className={styles.select} value={settings.brand} onChange={(event) => changeBrand(event.target.value as BeadSettings['brand'])}><option value="MARD">MARD</option></select><select className={styles.select} value={settings.series} onChange={(event) => changeSeries(event.target.value)}><option value="221">221</option></select></div></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>颜色模式 <span className={styles.rangeValue}>{palette.length} / {paletteCoverage.requested} 色</span></label><div className={styles.paletteModeSwitch}>{PALETTE_MODES.map((mode) => <button key={mode.id} type="button" className={`${styles.paletteModeButton} ${settings.paletteMode === mode.id ? styles.paletteModeButtonActive : ''}`} onClick={() => changePaletteMode(mode.id)}>{mode.shortLabel}</button>)}</div><p className={styles.settingsSubtle}>{getPaletteSourceNote(settings.brand, settings.series)} 当前可用 {paletteCoverage.available} 色。</p></div>
            <div className={styles.fieldGroup}><label className={styles.formLabel}>颜色匹配</label><div className={styles.segmented}><button type="button" className={`${styles.segment} ${settings.matchingMode === 'fast' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'fast' })}>快速</button><button type="button" className={`${styles.segment} ${settings.matchingMode === 'balanced' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'balanced' })}>均衡</button><button type="button" className={`${styles.segment} ${settings.matchingMode === 'precise' ? styles.segmentActive : ''}`} onClick={() => updateSettings({ matchingMode: 'precise' })}>精确</button></div></div>
            <BeadPalettePicker palette={palette} selectedIndex={currentColorIndex} onSelect={selectColor} recentCodes={recentColorCodes} onRecentChange={rememberColorCode} label="画笔颜色" compact />
            <p className={styles.settingsSubtle}>支持搜索 A1、A01、HEX、色号和颜色名称；点击画布中的颜色可用吸管取色。</p>
          </section>
          <section className={`${styles.panelSection} ${styles.rightPanelPanel} ${styles.layersPanel} ${rightPanelClass('layers')} ${mobilePanelClass('layers')}`}>
            <div className={styles.panelHeader}><div><span className={styles.panelStep}>LAYERS / 02</span><h2 className={styles.panelTitle}><UiIcon name="layers" className={styles.inlineIcon} /> 图层</h2></div><span className={styles.formHint}>参考图不计入统计</span></div>
            <div className={styles.layerList}>{layers.layers.map((layer) => <div key={layer.id} className={`${styles.layerRow} ${layers.activeLayerId === layer.id ? styles.layerRowActive : ''}`}><button type="button" className={styles.layerMain} onClick={() => setActiveLayer(layer.id)}><UiIcon name={layer.visible ? 'eye' : 'eye-off'} className={styles.layerEye} /><span><b>{layer.name}</b><small>{layer.kind === 'reference-image' ? (layer.imageUrl ? '图片参考层' : '尚未添加图片') : '可编辑拼豆网格'}</small></span></button><button type="button" className={styles.layerVisibility} onClick={() => updateLayerStack((current) => ({ ...current, layers: current.layers.map((item) => item.id === layer.id ? { ...item, visible: !item.visible } : item) }))} aria-label={`${layer.visible ? '隐藏' : '显示'}${layer.name}`}><UiIcon name={layer.visible ? 'eye' : 'eye-off'} /></button></div>)}</div>
            {referenceLayer.imageUrl ? <><div className={styles.referenceControls}><label className={styles.formLabel}>透明度 <span className={styles.rangeValue}>{referenceLayer.opacity}%</span></label><input className={styles.range} type="range" min="0" max="100" value={referenceLayer.opacity} onChange={(event) => updateReferenceLayer({ opacity: Number(event.target.value) })} /><label className={styles.formLabel}>缩放 <span className={styles.rangeValue}>{referenceLayer.transform.scale.toFixed(2)}×</span></label><input className={styles.range} type="range" min="0.25" max="4" step="0.05" value={referenceLayer.transform.scale} onChange={(event) => updateReferenceTransform({ scale: Number(event.target.value) })} /><label className={styles.formLabel}>移动 X / Y <span className={styles.rangeValue}>{Math.round(referenceLayer.transform.x)} / {Math.round(referenceLayer.transform.y)}</span></label><input className={styles.range} type="range" min="-100" max="100" value={referenceLayer.transform.x} onChange={(event) => updateReferenceTransform({ x: Number(event.target.value) })} /><input className={styles.range} type="range" min="-100" max="100" value={referenceLayer.transform.y} onChange={(event) => updateReferenceTransform({ y: Number(event.target.value) })} /><label className={styles.formLabel}>旋转 <span className={styles.rangeValue}>{Math.round(referenceLayer.transform.rotation)}°</span></label><input className={styles.range} type="range" min="-180" max="180" value={referenceLayer.transform.rotation} onChange={(event) => updateReferenceTransform({ rotation: Number(event.target.value) })} /></div><div className={styles.layerActions}><button type="button" className={styles.actionButton} onClick={alignReferenceImage}><UiIcon name="align" />对齐画布</button><button type="button" className={styles.actionButton} onClick={clearReferenceImage}><UiIcon name="trash" />删除图片</button></div></> : <label className={styles.referenceUpload}><input className={styles.uploadInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" onChange={(event) => { handleReferenceFile(event.target.files?.[0] || null); event.target.value = '' }} /><UiIcon name="upload" /><span>{referenceUploading ? '正在安全保存参考图…' : '上传参考图片'}</span><small>垫在豆板下方，透明度、缩放和位置可调</small></label>}
          </section>
           <section className={`${styles.rightPanelPanel} ${styles.materialsPanel} ${rightPanelClass('materials')} ${mobilePanelClass('materials')}`}>
             <div className={styles.statsGrid}><div className={styles.statCard}><span className={styles.statLabel}>总拼豆</span><strong className={styles.statValue}>{materials.totalBeads.toLocaleString()}</strong><small className={styles.statNote}>非空格子</small></div><div className={styles.statCard}><span className={styles.statLabel}>空白格</span><strong className={styles.statValue}>{materials.emptyCells.toLocaleString()}</strong><small className={styles.statNote}>无需放豆</small></div><div className={styles.statCard}><span className={styles.statLabel}>颜色</span><strong className={styles.statValue}>{materials.colorCount}</strong><small className={styles.statNote}>当前色板</small></div><div className={styles.statCard}><span className={styles.statLabel}>底板</span><strong className={styles.statValue}>{materials.boardCount}</strong><small className={styles.statNote}>{materials.boardColumns} × {materials.boardRows}</small></div></div>
           <div className={styles.craftToolbar}><span className={`${styles.craftMode} ${craftMode ? styles.craftModeActive : ''}`}>{craftMode ? `制作中 · ${progressCount}/${materials.totalBeads}` : '制作模式'}</span><button type="button" className={`${styles.actionButton} ${craftMode ? styles.actionButtonPrimary : ''}`} onClick={() => { setCraftMode((current) => !current); selectRightPanel('materials') }}>{craftMode ? '退出' : '开始拼豆'}</button></div>
          {craftMode ? <><div className={styles.progressTrack}><div className={styles.progressFill} style={{ width: `${progressPercent}%` }} /></div><div className={styles.craftBanner}>{activeMaterial ? `${activeMaterial.code} · ${activeMaterial.quantity} 颗 · 已完成 ${[...completed].filter((index) => pattern.cells[index] === activeMaterial.index).length} 颗` : `完成 ${progressCount} / ${materials.totalBeads} 颗 · ${progressPercent}%`}</div></> : null}
           <div className={styles.materialsHeader}><div><h2>材料统计</h2><small className={styles.materialsSummary}>{palette.length} 色 · {materials.colorCount} 种实际使用</small></div><span>每包 {packSize} 颗</span></div>
          <div className={styles.materialsList}>{materials.materials.length ? materials.materials.map((material) => <div key={material.code} className={styles.materialRow}><button type="button" className={styles.materialMainButton} onClick={() => selectColor(material.index)}><i className={styles.materialSwatch} style={{ background: material.hex }} /><span className={styles.materialInfo}><b className={styles.materialCode}>{material.code} · {material.brand}</b><small className={styles.materialName}>{material.name}<span className={styles.materialBar}><i className={styles.materialBarFill} style={{ width: `${Math.max(4, material.percentage)}%` }} /></span></small></span><span className={styles.materialQuantity}>{material.quantity}<small className={styles.materialPercentage}>{material.percentage.toFixed(1)}%</small></span></button><button type="button" className={styles.materialReplaceButton} onClick={() => openReplaceDialog(material.index)} aria-label={`将${material.code}换成其他颜色`}>换色</button></div>) : <p className={styles.settingsSubtle}>生成图纸后会显示需要的颜色和数量。</p>}</div>
          <div className={styles.materialsTools}><label htmlFor="studio-pack-size">材料包计算</label><div className={styles.sizeRow}><select id="studio-pack-size" className={styles.miniSelect} value={packSize === 500 || packSize === 1000 || packSize === 2000 ? packSize : 'custom'} onChange={(event) => setPackSize(event.target.value === 'custom' ? (packSize === 500 || packSize === 1000 || packSize === 2000 ? 750 : packSize) : Number(event.target.value))}><option value="500">500 / 包</option><option value="1000">1000 / 包</option><option value="2000">2000 / 包</option><option value="custom">自定义</option></select><button type="button" className={styles.actionButton} onClick={() => openReplaceDialog()}><UiIcon name="replace" />换色</button></div>{packSize !== 500 && packSize !== 1000 && packSize !== 2000 ? <input className={styles.miniNumberInput} type="number" min="1" max="100000" value={packSize} onChange={(event) => setPackSize(Math.max(1, Math.min(100000, Number(event.target.value) || 1)))} aria-label="自定义每包拼豆数量" /> : null}</div>
           </section>
           <section className={[styles.panelSection, styles.rightPanelPanel, styles.viewPanel, rightPanelClass('view'), mobilePanelClass('view')].join(' ')}><div className={styles.panelHeader}><div><span className={styles.panelStep}>VIEW / OPTIONS</span><h2 className={styles.panelTitle}>显示与导出</h2></div></div><label className={styles.checkboxRow}><input className={styles.checkbox} type="checkbox" checked={displayGrid} onChange={(event) => setDisplayGrid(event.target.checked)} />显示网格</label><label className={styles.checkboxRow} style={{ marginTop: 9 }}><input className={styles.checkbox} type="checkbox" checked={displayCodes} onChange={(event) => setDisplayCodes(event.target.checked)} />显示色号</label><label className={styles.checkboxRow} style={{ marginTop: 9 }}><input className={styles.checkbox} type="checkbox" checked={displayCoordinates} onChange={(event) => setDisplayCoordinates(event.target.checked)} />显示坐标尺</label><label className={styles.checkboxRow} style={{ marginTop: 9 }}><input className={styles.checkbox} type="checkbox" checked={transparentBackground} onChange={(event) => setTransparentBackground(event.target.checked)} />PNG 导出透明空白格</label><p className={styles.notice}>坐标尺只属于编辑辅助，不会进入作品数据或普通导出图片。透明像素会保留为空白格；暗色主题只改变界面，不会改变拼豆本身的颜色。</p></section>
           <section className={[styles.panelSection, styles.rightPanelPanel, styles.morePanel, rightPanelClass('more'), mobilePanelClass('more')].join(' ')}><div className={styles.panelHeader}><div><span className={styles.panelStep}>MORE / 05</span><h2 className={styles.panelTitle}><UiIcon name="menu" className={styles.inlineIcon} /> 更多</h2></div><span className={styles.formHint}>低频设置</span></div><div className={styles.moreActions}><button type="button" className={styles.moreAction} onClick={clearPattern}><UiIcon name="trash" /><span><b>清理图纸</b><small>清除当前网格内容，可撤回</small></span></button><button type="button" className={styles.moreAction} onClick={clearSourceImage} disabled={!sourceImageUrl}><UiIcon name="trash" /><span><b>删除原图</b><small>{sourceImageUrl ? '移除当前上传图片' : '当前没有上传图片'}</small></span></button><button type="button" className={styles.moreAction} onClick={clearReferenceImage} disabled={!referenceLayer.imageUrl}><UiIcon name="trash" /><span><b>删除参考图</b><small>{referenceLayer.imageUrl ? '移除参考图层图片' : '当前没有参考图'}</small></span></button><button type="button" className={styles.moreAction} onClick={alignReferenceImage} disabled={!referenceLayer.imageUrl}><UiIcon name="align" /><span><b>对齐参考图</b><small>重置参考图位置、缩放和旋转</small></span></button></div>{renderAdvancedImageSettings()}</section>
        </aside>
      </div>
      {error ? <div className={`${styles.notice} ${styles.noticeError}`} role="alert">{error}</div> : null}
    </div>
    {toast ? <div className={styles.toast} role="status">{toast}{!isAuthenticated && toast.includes('登录') ? <Link className={styles.toastLink} href="/login?redirect=%2Fstudio%2Fbeads">去登录</Link> : null}</div> : null}
  </StudioToolShell>
  {replaceDialogOpen ? <div className={styles.dialogBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReplaceDialogOpen(false) }}>
    <section className={styles.replaceDialog} role="dialog" aria-modal="true" aria-labelledby="beads-replace-title">
      <header className={styles.replaceDialogHeader}><div><span className={styles.panelStep}>EDIT / REPLACE</span><h2 id="beads-replace-title" className={styles.panelTitle}>全局换色</h2></div><button type="button" className={styles.dialogClose} onClick={() => setReplaceDialogOpen(false)} aria-label="关闭换色窗口">×</button></header>
      <div className={styles.replaceFields}>
        <div><span className={styles.formLabel}>原颜色</span><BeadPalettePicker palette={palette} selectedIndex={replaceFrom} onSelect={(index) => { setReplaceFrom(index); rememberColorCode(palette[index]?.code) }} recentCodes={recentColorCodes} onRecentChange={rememberColorCode} label="原颜色" /></div>
        <div className={styles.replaceArrow} aria-hidden="true">→</div>
        <div><span className={styles.formLabel}>替换为</span><BeadPalettePicker palette={palette} selectedIndex={replaceWith} onSelect={(index) => { setReplaceWith(index); rememberColorCode(palette[index]?.code) }} recentCodes={recentColorCodes} onRecentChange={rememberColorCode} label="替换颜色" /></div>
      </div>
      <p className={styles.replaceSummary}>{palette[replaceFrom]?.code || '—'} 将替换为 {palette[replaceWith]?.code || '—'}，共影响 <strong>{replacementAmount.toLocaleString()}</strong> 颗拼豆。</p>
      <div className={styles.dialogActions}><button type="button" className={styles.actionButton} onClick={() => setReplaceDialogOpen(false)}>取消</button><button type="button" className={`${styles.actionButton} ${styles.actionButtonPrimary}`} onClick={replaceSelectedColor} disabled={replaceFrom === replaceWith || replacementAmount === 0}>确认换色</button></div>
    </section>
  </div> : null}
  {resizeConfirmation ? <div className={styles.dialogBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancelResizeConfirmation() }}>
    <section className={styles.replaceDialog} role="dialog" aria-modal="true" aria-labelledby="beads-resize-title" aria-describedby="beads-resize-copy">
      <header className={styles.replaceDialogHeader}><div><span className={styles.panelStep}>BOARD / RESIZE</span><h2 id="beads-resize-title" className={styles.panelTitle}>调整画板大小</h2></div><button type="button" className={styles.dialogClose} onClick={cancelResizeConfirmation} aria-label="关闭调整画板窗口">×</button></header>
      <p id="beads-resize-copy" className={styles.replaceSummary}>当前 {settings.width} × {settings.height} 格 → {resizeConfirmation.width} × {resizeConfirmation.height} 格。{resizeConfirmation.width < settings.width || resizeConfirmation.height < settings.height ? '缩小画板可能裁掉现有内容，被裁掉区域无法自动恢复；本次操作会进入撤销历史。' : '已有内容会保留在左上角，新增区域为空；本次操作会进入撤销历史。'}</p>
      <div className={styles.dialogActions}><button type="button" className={styles.actionButton} onClick={cancelResizeConfirmation}>取消</button><button type="button" className={`${styles.actionButton} ${styles.actionButtonPrimary}`} onClick={confirmResize}>确认调整</button></div>
    </section>
  </div> : null}
  </>
}
