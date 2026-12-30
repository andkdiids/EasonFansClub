/** Per mounted account only: entries are never serialized or shared between viewers. */
export const ACTIVITY_DOCK_WARM_TTL = 30_000
export type GrowthDockCache<T> = {
  overview: T | null
  freshUntil: number
  revision: number
  pending: Promise<void> | null
  pendingReconcile: boolean
  needsReconcile: boolean
  scroll: Record<'today' | 'new-life', number>
}
export const buildGrowthDockCache = <T>(): GrowthDockCache<T> => ({
  overview:null,freshUntil:0,revision:0,pending:null,pendingReconcile:false,needsReconcile:false,scroll:{today:0,'new-life':0},
})
/** Invalidate both warm and already-in-flight snapshots before fresh reads. */
export function invalidateGrowthDockCache<T>(cache: GrowthDockCache<T>) {
  cache.freshUntil = 0
  cache.revision++
}
export type DockListStamp = { freshUntil:number; inFlight:boolean; dirty:boolean }
export const buildDockListStamp = ():DockListStamp => ({freshUntil:0,inFlight:false,dirty:false})
export function canStartDockValidation(stamp:DockListStamp, force:boolean, now=Date.now()):boolean {
  if (stamp.inFlight) { if(force) stamp.dirty=true; return false }
  if (!force && !stamp.dirty && stamp.freshUntil>now) return false
  stamp.inFlight=true
  stamp.dirty=false
  return true
}
export function finishDockValidation(stamp:DockListStamp, ok:boolean, now=Date.now()) {
  stamp.inFlight=false
  stamp.freshUntil=ok && !stamp.dirty ? now+ACTIVITY_DOCK_WARM_TTL : 0
  return stamp.dirty
}
export function cacheDockQuery<T>(queryCache:Map<string,T>,key:string,value:T) {
  queryCache.delete(key)
  queryCache.set(key,value)
  while(queryCache.size>8) {
    const oldest=queryCache.keys().next().value
    if (oldest!==undefined) queryCache.delete(oldest)
  }
}
