import type { StudioLocalProject, StudioProjectData, StudioProjectSummary, StudioRecentTool } from './types'
import { createUUID } from '@/lib/utils/uuid'

const DB_NAME = 'eason-studio-local'
const DB_VERSION = 1
const PROJECT_STORE = 'projects'
const DRAFT_STORE = 'drafts'
const PROJECT_INDEX_KEY = 'eason-studio-project-index-v1'
const RECENT_KEY = 'eason-studio-recent-v1'
const DRAFT_KEY_PREFIX = 'draft:'

/** Scope is the verified SSR account ID; null is a separate guest workspace.
 * Existing unowned v1 entries are never read by another signed-in user. */
export type StudioStorageOwner=string|null
const validOwner=(owner:unknown):owner is StudioStorageOwner=>owner===null||(typeof owner==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(owner))
export function studioOwnerStorageKey(base:string,owner:StudioStorageOwner){
  if(!validOwner(owner))throw Error('Invalid studio storage owner')
  return base+':v2:'+(owner===null?'guest':'account:'+encodeURIComponent(owner))
}
export function hasUnassignedStudioProjects(){
  if(typeof window==='undefined')return false
  try{const index=JSON.parse(window.localStorage.getItem(PROJECT_INDEX_KEY)??'[]');return Boolean((Array.isArray(index)&&index.length)||window.localStorage.getItem(DRAFT_KEY_PREFIX+'beads'))}catch{return false}
}
// The existing avatar-frame feature already keys its v1 drafts by numeric UID
// and project ID. Keep that exact storage (do not migrate or delete).
const isExistingOwnedFrameDraft=(key:string)=>/^avatar-frame:[1-9][0-9]*:/.test(key)

function hasIndexedDb() {
  return typeof window !== 'undefined' && 'indexedDB' in window
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  if (typeof window === 'undefined') return false
  try {
    const serialized=JSON.stringify(value)
    window.localStorage.setItem(key,serialized)
    return window.localStorage.getItem(key)===serialized
  } catch {
    // Quota and privacy-mode failures should not break the editor.
    return false
  }
}

function openDatabase(owner?:StudioStorageOwner): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null)
  return new Promise((resolve) => {
    const request = window.indexedDB.open(owner===undefined?DB_NAME:studioOwnerStorageKey(DB_NAME,owner), DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(PROJECT_STORE)) db.createObjectStore(PROJECT_STORE, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
}

async function putRecord(storeName: string, value: unknown, key?: string,owner?:StudioStorageOwner) {
  const db = await openDatabase(owner)
  if (!db) return false
  return new Promise<boolean>((resolve) => {
    const transaction = db.transaction(storeName, 'readwrite')
    const store = transaction.objectStore(storeName)
    const request = key ? store.put(value, key) : store.put(value)
    // A successful request can still be followed by a transaction abort (quota or disk failure).
    // Only the transaction commit makes navigation after saving safe.
    const failed=()=>{db.close();resolve(false)}
    request.onerror = failed
    transaction.oncomplete = () => {db.close();resolve(true)}
    transaction.onerror = failed
    transaction.onabort = failed
  })
}

async function getRecord<T>(storeName: string, key: string,owner?:StudioStorageOwner) {
  const db = await openDatabase(owner)
  if (!db) return null
  return new Promise<T | null>((resolve) => {
    const transaction = db.transaction(storeName, 'readonly')
    const request = transaction.objectStore(storeName).get(key)
    request.onsuccess = () => resolve((request.result as T | undefined) || null)
    request.onerror = () => resolve(null)
    transaction.oncomplete = () => db.close()
  })
}

async function deleteRecord(storeName: string, key: string,owner?:StudioStorageOwner) {
  const db = await openDatabase(owner)
  if (!db) return false
  return new Promise<boolean>((resolve) => {
    const transaction = db.transaction(storeName, 'readwrite')
    const request = transaction.objectStore(storeName).delete(key)
    request.onerror = () => {db.close();resolve(false)}
    transaction.oncomplete = () => {db.close();resolve(true)}
    transaction.onabort=transaction.onerror=()=>{db.close();resolve(false)}
  })
}

export function createStudioId() {
  return `local-${Date.now().toString(36)}-${createUUID().slice(0, 12)}`
}

function projectIndex(owner:StudioStorageOwner): StudioProjectSummary[] {
  if(!validOwner(owner))return []
  return readJson<StudioProjectSummary[]>(studioOwnerStorageKey(PROJECT_INDEX_KEY,owner), [])
    .filter((project) => project && typeof project.id === 'string')
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

function writeProjectIndex(projects: StudioProjectSummary[],owner:StudioStorageOwner) {
  writeJson(studioOwnerStorageKey(PROJECT_INDEX_KEY,owner), projects.slice(0, 100))
}

export async function getLocalStudioProject(id: string,owner:StudioStorageOwner) {
  if(!validOwner(owner))return null
  return getRecord<StudioLocalProject>(PROJECT_STORE, id,owner)
}

export function listLocalStudioProjects(owner:StudioStorageOwner) {
  return projectIndex(owner)
}

export async function saveLocalStudioProject(project: StudioLocalProject,owner:StudioStorageOwner) {
  if(!validOwner(owner))return false
  const summary: StudioProjectSummary = {
    id: project.id,
    toolSlug: project.toolSlug,
    title: project.title,
    description: project.description,
    version: project.version,
    thumbnailUrl: project.thumbnailUrl,
    physicalCoverImage: project.physicalCoverImage,
    visibility: project.visibility,
    reviewStatus: project.reviewStatus,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    lastOpenedAt: project.lastOpenedAt,
    metadata: project.metadata,
  }
  const saved = await putRecord(PROJECT_STORE, project,undefined,owner)
  if(!saved)return false
  const projects = projectIndex(owner).filter((item) => item.id !== project.id)
  projects.unshift(summary)
  writeProjectIndex(projects,owner)
  return saved
}

export async function deleteLocalStudioProject(id: string,owner:StudioStorageOwner) {
  if(!validOwner(owner))return false
  const deleted = await deleteRecord(PROJECT_STORE, id,owner)
  if(deleted)writeProjectIndex(projectIndex(owner).filter((project) => project.id !== id),owner)
  return deleted
}

export async function readStudioDraft<T extends StudioProjectData>(toolSlug: string,owner?:StudioStorageOwner) {
  if(owner===undefined&&!isExistingOwnedFrameDraft(toolSlug))return null
  const key=DRAFT_KEY_PREFIX+toolSlug
  const fallback=readJson<T|null>(owner===undefined?key:studioOwnerStorageKey(key,owner),null)
  const fromIndexedDb=await getRecord<T>(DRAFT_STORE,key,owner)
  // A scoped fallback is written only after a failed IDB commit; a later
  // successful IDB save removes it. The old frame drafts had timestamped
  // fallback copies, so compare timestamps rather than replacing newer data.
  if(fallback&&(owner!==undefined||!fromIndexedDb||Number(fallback.savedAt)>Number(fromIndexedDb.savedAt)))return fallback
  return fromIndexedDb??fallback
}

export async function writeStudioDraft(toolSlug: string, data: StudioProjectData,owner?:StudioStorageOwner) {
  if(owner===undefined&&!isExistingOwnedFrameDraft(toolSlug))return false
  const key=DRAFT_KEY_PREFIX+toolSlug
  const fallback=owner===undefined?key:studioOwnerStorageKey(key,owner)
  const saved=await putRecord(DRAFT_STORE,data,key,owner)
  // A synchronous fallback is acknowledged only after a successful readback.
  if(!saved)return writeJson(fallback,data)
  try{window.localStorage.removeItem(fallback)}catch{/* optional cache */}
  return true
}

export function clearStudioDraft(toolSlug: string,owner?:StudioStorageOwner) {
  if(owner===undefined&&!isExistingOwnedFrameDraft(toolSlug))return
  const key=DRAFT_KEY_PREFIX+toolSlug
  if(typeof window!=='undefined'){
    try{window.localStorage.removeItem(owner===undefined?key:studioOwnerStorageKey(key,owner))}catch{/* noop */}
  }
  void deleteRecord(DRAFT_STORE,key,owner)
}

export function recordStudioEvent(toolSlug: string,event:StudioRecentTool['event'],owner:StudioStorageOwner) {
  if(!validOwner(owner))return
  const key=studioOwnerStorageKey(RECENT_KEY,owner)
  const recent=readJson<StudioRecentTool[]>(key,[])
  recent.unshift({toolSlug,event,occurredAt:new Date().toISOString()})
  writeJson(key,recent.slice(0,30))
}

export function listRecentStudioEvents(owner:StudioStorageOwner) {
  return validOwner(owner)?readJson<StudioRecentTool[]>(studioOwnerStorageKey(RECENT_KEY,owner),[]):[]
}
