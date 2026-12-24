'use client'

import { BadgeGifArtworkAdmin, NewBadgeGifSelection } from './BadgeGifArtworkAdmin'

import { BadgeSerialConfig } from './BadgeSerialConfig'
import { BadgeCdMusicConfig } from './BadgeCdMusicConfig'
import { adminUserMatchLabels, type AdminUserSearchMatch } from '@/lib/admin-user-search'
import { readPrescriptionAmountBadgeConfig } from '@/lib/badge-prescription-amount'

import './badge-workspace.css'
import { EMPTY_BADGE_FILTERS, filterBadgeWorkspace, isLimitedBadge, paginateBadgeWorkspace, type BadgeWorkspaceFilters, type BadgeWorkspacePageSize, DEFAULT_BADGE_WORKSPACE_PAGE_SIZE, parseBadgeWorkspacePageSize } from './badge-workspace'
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BadgeEffectType, BadgeGrantType, BadgeNicknameEffect, BadgeRarity, BadgeValidityType, BadgeVisibility } from '@/lib/badge-types'
import { BADGE_EFFECT_TYPE_LABELS, BADGE_GRANT_TYPE_LABELS, BADGE_NICKNAME_SHINE_FALLBACK, BADGE_RARITY_LABELS, BADGE_VALIDITY_TYPE_LABELS, BADGE_VISIBILITY_LABELS, getBadgeNicknameShineColor, isBadgeNicknameShineEnabled } from '@/lib/badge-types'
import { BADGE_ADMIN_RULE_TYPES, BADGE_RULE_REGISTRY, BADGE_RULE_TYPE_DESCRIPTIONS, BADGE_RULE_TYPE_LABELS, BADGE_RETENTION_POLICY_LABELS, BADGE_RETENTION_POLICY_DESCRIPTIONS, generateBadgeAcquisitionDescription, getDefaultBadgeRetentionPolicy, getZodiacFromRuleConfig, parseBadgeRuleInput, supportsBadgeRetentionPolicy, type BadgeRetentionPolicyValue, type BadgeRuleOperatorValue, type SupportedBadgeRuleType } from '@/lib/badge-rules'
import { getBadgeOwnershipRuleConfig, type BadgeOwnershipMatchMode } from '@/lib/badge-ownership-config'
import { formatZodiacDateRange, formatZodiacLabel, ZODIAC_LABELS, ZODIAC_SIGNS, type ZodiacSign } from '@/lib/zodiac'
import { BadgeImage, UserDisplayName } from '@/components/UserDisplayName'
import { SafeAvatar } from '@/components/SafeAvatar'
import { BIRTHDAY_BADGE_SLUG } from '@/lib/birthday-constants'
import { BADGE_REVOKE_REASON_LABELS, type BadgeRevokeReason } from '@/lib/badge-revocation'
import { ASPIRIN_CLINIC_MODULE, ASPIRIN_DAILY_CONSULTATIONS, ASPIRIN_INITIAL_STREAK_DAYS, ASPIRIN_INACTIVE_AFTER_DAYS, ASPIRIN_MIN_LENGTH, ASPIRIN_REVOKE_AFTER_DAYS, getAspirinRuleConfig } from '@/lib/aspirin-badge-config'
import { formatCheckinOnDateRuleDescription, normalizeCheckinOnDateRuleConfig } from '@/lib/checkin-specific-date'

export type AdminBadge = {
  id: string
  name: string
  code: string
  slug: string
  description: string | null
  acquisitionDescription: string | null
  resolvedAcquisitionDescription: string | null
  acquisitionDescriptionCustomized: boolean
  rule: { id: string; ruleType: SupportedBadgeRuleType; operator: BadgeRuleOperatorValue; threshold: number | null; secondaryThreshold: number | null; configJson?: unknown; isEnabled: boolean; retentionPolicy: BadgeRetentionPolicyValue | null; sustainedQualification: boolean; inactiveAfterDays: number | null; revokeAfterDays: number | null } | null
  iconUrl: string | null
  category: string
  visibility: BadgeVisibility
  rarity: BadgeRarity
  grantType: BadgeGrantType
  salonAssignable: boolean
  validityType: BadgeValidityType
  validityDays: number | null
  isWearable: boolean
  isEnabled: boolean
  effectType: BadgeEffectType
  nicknameEffect: BadgeNicknameEffect
  nicknameColor: string | null
  nicknameGradientStart: string | null
  nicknameGradientEnd: string | null
  sortOrder: number
  isActive?: boolean
  Series?: AdminBadge['series']
  historyCount?: number
  _count?: { UserBadge: number }
  ownerCount: number
  ownershipStats: { ownerCount: number; totalUsers: number; rate: number; display: string } | null
  seriesId: string | null
  series: { id: string; code: string; name: string; description: string | null; sortOrder: number; isEnabled: boolean } | null
  tierGroupCode: string | null
  tierLevel: number | null
  availableFrom: string | null
  availableUntil: string | null
  availabilityStatus: 'PERMANENT' | 'UPCOMING' | 'AVAILABLE' | 'ENDED'
  announceOnGrant: boolean
  countsTowardSeriesCompletion: boolean
  createdAt: string
}

type BadgeDraft = Omit<AdminBadge, 'id' | 'ownerCount' | 'createdAt' | 'isEnabled'> & { id?: string; isEnabled: boolean; imageUrl?: string | null; badgeType: 'STANDARD' | 'SERIES'; ruleType: SupportedBadgeRuleType; operator: BadgeRuleOperatorValue; threshold: number; secondaryThreshold: number | null; zodiac: ZodiacSign; ruleEnabled: boolean; legacyAuto: boolean; legacyTier: boolean; seriesCompletionRule: boolean; tierEnabled: boolean; limitedEnabled: boolean; targetId: string; targetLabel: string; ownershipBadgeIds: string[]; ownershipBadgeNames: string[]; ownershipMatchMode: BadgeOwnershipMatchMode; ownershipMinimumCount: number; retentionPolicy: BadgeRetentionPolicyValue | null; sustainedQualification: boolean; inactiveAfterDays: number | null; revokeAfterDays: number | null; aspirinMinLength: number; checkinOnDates: string[]; prescriptionAmount: number; prescriptionHistory: boolean }
type BadgeOwnerStatus = 'ACTIVE' | 'GRAYED' | 'EXPIRED' | 'REVOKED'
type AdminSeries = { id: string; code: string; name: string; description: string | null; sortOrder: number; isEnabled: boolean; completionRewardBadgeId: string | null; _count?: { Badges: number } }
type SeriesDraft = { id?: string; name: string; description: string; sortOrder: number; isEnabled: boolean; completionRewardBadgeId: string | null }
type ConcertOption = { id: string; title: string | null; concertDate: string; city: string; venue: string | null; MusicTour: { id: string; name: string } }
type TourOption = { id: string; name: string }
type ActivityOption = { id: string; title: string; status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED'; startsAt: string | null; endsAt: string | null }
type OwnershipBadgeOption = Pick<AdminBadge, 'id' | 'name' | 'code' | 'iconUrl' | 'rarity'>
type BadgeRevokePreviewStatus = 'ALL' | 'PENDING_REVOKE' | 'STILL_ELIGIBLE' | 'RETAINED_INELIGIBLE'
type BadgeRevokePreviewRow = {
  recordId: string
  user: { id: string; uid: number; username: string; displayName: string; avatarUrl: string | null }
  currentBirthday: { month: number; day: number } | null
  badge: { id: string; name: string; slug: string; iconUrl: string | null }
  rule: { id: string; ruleType: SupportedBadgeRuleType; description: string }
  obtainedAt: string
  awardedAt: string
  expiresAt: string | null
  ruleMatches: boolean
  status: Exclude<BadgeRevokePreviewStatus, 'ALL'>
  reason: string
  retentionPolicy: BadgeRetentionPolicyValue
}
type BadgeRevokePreviewData = {
  generatedAt: string
  badge: { id: string; name: string; slug: string; iconUrl: string | null }
  rule: { id: string; ruleType: SupportedBadgeRuleType; description: string; retentionPolicy: BadgeRetentionPolicyValue }
  currentOwnersCount: number
  stillEligibleCount: number
  pendingRevokeCount: number
  retainedIneligibleCount: number
  rows: BadgeRevokePreviewRow[]
}
type ZodiacPreviewCandidate = {
  userId: string
  uid: number
  displayName: string
  birthday: string | null
  zodiac: ZodiacSign | null
  status: 'PENDING' | 'INCIDENT_REGRANT'
  revokeReason: BadgeRevokeReason | null
}
type BadgeRevokeExecutionSummary = {
  executedAt: string
  previewCount: number
  actualRevoked: number
  skipped: number
  failed: number
  skippedReasons: Array<{ reason: string; count: number }>
  failures: Array<{ userId: string; message: string }>
}

const emptyDraft: BadgeDraft = {
  name: '', code: '', slug: '', description: '', acquisitionDescription: '', resolvedAcquisitionDescription: null, acquisitionDescriptionCustomized: false, iconUrl: null, imageUrl: null, category: 'SYSTEM', visibility: 'PUBLIC', rarity: 'COMMON', grantType: 'MANUAL', salonAssignable: false, validityType: 'PERMANENT', validityDays: null, isWearable: true, isEnabled: true, effectType: 'NONE', nicknameEffect: 'NONE', nicknameColor: '', nicknameGradientStart: '', nicknameGradientEnd: '', sortOrder: 0, rule: null, badgeType: 'STANDARD', seriesId: null, series: null, tierGroupCode: null, tierLevel: null, availableFrom: null, availableUntil: null, availabilityStatus: 'PERMANENT', ownershipStats: null, announceOnGrant: false, countsTowardSeriesCompletion: true, ruleType: 'POST_COUNT', operator: 'GTE', threshold: 1, secondaryThreshold: null, zodiac: 'ARIES', ruleEnabled: true, legacyAuto: false, legacyTier: false, seriesCompletionRule: false, tierEnabled: false, limitedEnabled: false, targetId: '', targetLabel: '', ownershipBadgeIds: [], ownershipBadgeNames: [], ownershipMatchMode: 'ALL', ownershipMinimumCount: 1, retentionPolicy: null, sustainedQualification: false, inactiveAfterDays: null, revokeAfterDays: null, aspirinMinLength: ASPIRIN_MIN_LENGTH, checkinOnDates: [], prescriptionAmount: 7, prescriptionHistory: true,
}

function toDraft(badge: AdminBadge): BadgeDraft {
  const rule = badge.rule
  const followsGeneratedDescription = badge.grantType === 'AUTO' && Boolean(rule) && !badge.acquisitionDescriptionCustomized && !isTargetRule(rule!.ruleType)
  const acquisitionDescription = followsGeneratedDescription
    ? generateBadgeAcquisitionDescription(rule!.ruleType, rule!.threshold, rule!.configJson)
    : badge.acquisitionDescription
  const zodiac = rule?.ruleType === 'BIRTHDAY_ZODIAC' ? getZodiacFromRuleConfig(rule.configJson) || 'ARIES' : 'ARIES'
  const ownershipConfig = rule?.ruleType === 'BADGE_OWNERSHIP' ? getBadgeOwnershipRuleConfig(rule.configJson) : null
  const aspirinConfig = rule?.ruleType === 'CLINIC_CONSULTATION_STREAK' ? getAspirinRuleConfig(rule.configJson) : null
  const prescriptionConfig = rule?.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? readPrescriptionAmountBadgeConfig(rule.configJson) : null
  const checkinOnDateConfig = rule?.ruleType === 'CHECKIN_ON_DATE' ? normalizeCheckinOnDateRuleConfig(rule.configJson) : null
  return {
    ...badge,
    imageUrl: badge.iconUrl,
    nicknameEffect: isBadgeNicknameShineEnabled(badge) ? 'COLOR' : 'NONE',
    nicknameColor: isBadgeNicknameShineEnabled(badge) ? getBadgeNicknameShineColor(badge) : '',
    // The columns stay in the DTO for backward compatibility, but are no
    // longer editable or used by the nickname renderer.
    nicknameGradientStart: '',
    nicknameGradientEnd: '',
    badgeType: badge.seriesId ? 'SERIES' : 'STANDARD',
    acquisitionDescription,
    ruleType: rule?.ruleType || 'POST_COUNT',
    operator: rule?.operator || 'GTE',
    threshold: rule?.threshold || 1,
    secondaryThreshold: rule?.secondaryThreshold ?? null,
    zodiac,
    ruleEnabled: rule?.isEnabled ?? true,
    legacyAuto: badge.grantType === 'AUTO' && !badge.rule,
    legacyTier: badge.seriesId === null && badge.tierGroupCode !== null,
    seriesCompletionRule: rule?.ruleType === 'BADGE_SERIES_COMPLETE',
    tierEnabled: badge.tierGroupCode !== null || badge.tierLevel !== null,
    limitedEnabled: badge.availableFrom !== null || badge.availableUntil !== null,
    targetId: typeof (rule?.configJson as { concertId?: unknown; tourId?: unknown; activityId?: unknown } | null)?.concertId === 'string'
      ? String((rule?.configJson as { concertId: string }).concertId)
      : typeof (rule?.configJson as { tourId?: unknown } | null)?.tourId === 'string' ? String((rule?.configJson as { tourId: string }).tourId)
        : typeof (rule?.configJson as { activityId?: unknown } | null)?.activityId === 'string' ? String((rule?.configJson as { activityId: string }).activityId) : '',
    targetLabel: '',
    ownershipBadgeIds: ownershipConfig?.badgeIds || [],
    ownershipBadgeNames: ownershipConfig?.badgeNames || [],
    ownershipMatchMode: ownershipConfig?.matchMode || 'ALL',
    ownershipMinimumCount: ownershipConfig?.minimumCount || 1,
    retentionPolicy: rule?.retentionPolicy ?? null,
    sustainedQualification: rule?.sustainedQualification ?? false,
    inactiveAfterDays: rule?.inactiveAfterDays ?? (rule?.ruleType === 'CLINIC_CONSULTATION_STREAK' ? ASPIRIN_INACTIVE_AFTER_DAYS : null),
    revokeAfterDays: rule?.revokeAfterDays ?? (rule?.ruleType === 'CLINIC_CONSULTATION_STREAK' ? ASPIRIN_REVOKE_AFTER_DAYS : null),
    aspirinMinLength: aspirinConfig?.minLength ?? ASPIRIN_MIN_LENGTH,
    checkinOnDates: checkinOnDateConfig?.dates || [],
    prescriptionAmount: prescriptionConfig?.amount ?? 7,
    prescriptionHistory: prescriptionConfig?.includeHistory ?? true,
  }
}

function defaultAcquisitionDescription(draft: Pick<BadgeDraft, 'grantType' | 'ruleType' | 'threshold' | 'zodiac' | 'secondaryThreshold' | 'aspirinMinLength' | 'checkinOnDates' | 'prescriptionAmount' | 'prescriptionHistory'> & { legacyAuto?: boolean; targetLabel?: string; ownershipBadgeIds?: string[]; ownershipBadgeNames?: string[]; ownershipMatchMode?: BadgeOwnershipMatchMode; ownershipMinimumCount?: number }) {
  if (draft.grantType !== 'AUTO' || draft.legacyAuto) return ''
  if (draft.ruleType === 'CONCERT_SHOW_ATTENDED' && draft.targetLabel) return `观看「${draft.targetLabel}」后获得`
  if (draft.ruleType === 'CONCERT_TOUR_ATTENDED' && draft.targetLabel) return `观看「${draft.targetLabel}」巡演任意一场后获得`
  if (draft.ruleType === 'ACTIVITY_PARTICIPATION' && draft.targetLabel) return `参加「${draft.targetLabel}」后获得`
  if (draft.ruleType === 'BADGE_OWNERSHIP') return generateBadgeAcquisitionDescription(draft.ruleType, null, { badgeIds: draft.ownershipBadgeIds || [], badgeNames: draft.ownershipBadgeNames || [], matchMode: draft.ownershipMatchMode || 'ALL', ...(draft.ownershipMatchMode === 'AT_LEAST' ? { minimumCount: draft.ownershipMinimumCount || 1 } : {}) })
  if (draft.ruleType === 'CLINIC_CONSULTATION_STREAK') return generateBadgeAcquisitionDescription(draft.ruleType, draft.threshold, { module: ASPIRIN_CLINIC_MODULE, minLength: draft.aspirinMinLength, initialStreakDays: draft.secondaryThreshold || ASPIRIN_INITIAL_STREAK_DAYS })
  if (draft.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT') return generateBadgeAcquisitionDescription(draft.ruleType, draft.threshold, { amount: draft.prescriptionAmount })
  if (draft.ruleType === 'CHECKIN_ON_DATE') return formatCheckinOnDateRuleDescription(normalizeCheckinOnDateRuleConfig({ dates: draft.checkinOnDates }))
  return generateBadgeAcquisitionDescription(draft.ruleType, draft.threshold, draft.ruleType === 'BIRTHDAY_ZODIAC' ? { zodiac: draft.zodiac } : undefined)
}

const RULE_GROUPS = ['社区', '挂号', '账号', '娱乐天空', 'EasMusic / 演唱会', '歌·颂', '活动', '系统'] as const
function isTargetRule(ruleType: SupportedBadgeRuleType) { return ruleType === 'CONCERT_SHOW_ATTENDED' || ruleType === 'CONCERT_TOUR_ATTENDED' || ruleType === 'ACTIVITY_PARTICIPATION' }
function isBirthdayRule(ruleType: SupportedBadgeRuleType) { return ruleType === 'BIRTHDAY_ZODIAC' || ruleType === 'BIRTHDAY_TODAY' }
function isZodiacRule(ruleType: SupportedBadgeRuleType) { return ruleType === 'BIRTHDAY_ZODIAC' }
function isBirthdayTodayRule(ruleType: SupportedBadgeRuleType) { return ruleType === 'BIRTHDAY_TODAY' }
function isRevokePreviewBadge(badge: Pick<AdminBadge, 'grantType' | 'rule' | 'slug'>) { return badge.grantType === 'AUTO' && (Boolean(badge.rule) || badge.slug === BIRTHDAY_BADGE_SLUG) }
function revokePreviewStatusLabel(status: BadgeRevokePreviewStatus) {
  return status === 'PENDING_REVOKE' ? '待收回' : status === 'STILL_ELIGIBLE' ? '仍符合' : status === 'RETAINED_INELIGIBLE' ? '资格失效但保留' : '全部'
}
function retentionPolicyLabel(policy: BadgeRetentionPolicyValue) { return BADGE_RETENTION_POLICY_LABELS[policy] || policy }
function getRuleUnit(ruleType: SupportedBadgeRuleType) {
  const definition = BADGE_RULE_REGISTRY[ruleType]
  return 'unit' in definition ? definition.unit : ''
}

function getBackfillUiState(badge: Pick<AdminBadge, 'rule' | 'availabilityStatus' | 'availableFrom' | 'availableUntil'>) {
  if (!badge.rule) return { disabled: true, label: '保存后扫描', reason: '请先保存结构化自动规则' }
  if (badge.availabilityStatus === 'UPCOMING') return { disabled: true, label: '限定尚未开始', reason: '限定勋章尚未开始，不能进行历史扫描' }
  const definition = BADGE_RULE_REGISTRY[badge.rule.ruleType]
  const limited = Boolean(badge.availableFrom || badge.availableUntil)
  if (isZodiacRule(badge.rule.ruleType)) {
    return limited
      ? { disabled: true, label: '需手动补发', reason: '限定星座勋章无法可靠回溯历史资格，请使用管理员手动授予。' }
      : { disabled: false, label: '扫描并补发', reason: '按用户真实生日所属星座且当前星座周期扫描；已合法获得的历史记录按保留策略处理。' }
  }
  if (isBirthdayTodayRule(badge.rule.ruleType)) {
    return limited
      ? { disabled: true, label: '需手动补发', reason: '生日当天规则不能可靠回溯限定期历史资格，请使用管理员手动授予。' }
      : { disabled: false, label: '扫描今日生日', reason: '只扫描今天生日的用户；2 月 29 日仅在真实 2 月 29 日发放，历史获得记录会保留。' }
  }
  if (limited && !definition.supportsHistoricalBackfill) return { disabled: true, label: '需手动补发', reason: `该规则无法可靠判断限定期历史资格：${definition.historicalBasis}` }
  return {
    disabled: false,
    label: limited ? '扫描限定期补发' : '扫描并补发',
    reason: limited ? `将按限定期历史数据扫描：${definition.historicalBasis}` : '将按当前真实业务数据扫描',
  }
}

function getAutoRuleError(draft: Pick<BadgeDraft, 'grantType' | 'legacyAuto' | 'seriesCompletionRule' | 'ruleType' | 'operator' | 'threshold' | 'secondaryThreshold' | 'zodiac' | 'ruleEnabled' | 'targetId' | 'ownershipBadgeIds' | 'ownershipMatchMode' | 'ownershipMinimumCount' | 'retentionPolicy' | 'sustainedQualification' | 'inactiveAfterDays' | 'revokeAfterDays' | 'aspirinMinLength' | 'checkinOnDates' | 'prescriptionAmount' | 'prescriptionHistory'>) {
  if (draft.grantType !== 'AUTO' || draft.legacyAuto || draft.seriesCompletionRule) return null
  return parseBadgeRuleInput({
    ruleType: draft.ruleType,
    operator: draft.operator,
    threshold: isTargetRule(draft.ruleType) || isBirthdayRule(draft.ruleType) || draft.ruleType === 'BADGE_OWNERSHIP' || draft.ruleType === 'CHECKIN_ON_DATE' ? null : draft.threshold,
    secondaryThreshold: draft.ruleType === 'CLINIC_CONSULTATION_STREAK' ? draft.secondaryThreshold : null,
    configJson: draft.ruleType === 'BIRTHDAY_ZODIAC' ? { zodiac: draft.zodiac } : draft.ruleType === 'BIRTHDAY_TODAY' ? {} : draft.ruleType === 'CONCERT_SHOW_ATTENDED' ? { concertId: draft.targetId } : draft.ruleType === 'CONCERT_TOUR_ATTENDED' ? { tourId: draft.targetId } : draft.ruleType === 'ACTIVITY_PARTICIPATION' ? { activityId: draft.targetId } : draft.ruleType === 'BADGE_OWNERSHIP' ? { badgeIds: draft.ownershipBadgeIds, matchMode: draft.ownershipMatchMode, ...(draft.ownershipMatchMode === 'AT_LEAST' ? { minimumCount: draft.ownershipMinimumCount } : {}) } : draft.ruleType === 'CLINIC_CONSULTATION_STREAK' ? { module: ASPIRIN_CLINIC_MODULE, minLength: draft.aspirinMinLength, initialStreakDays: draft.secondaryThreshold || ASPIRIN_INITIAL_STREAK_DAYS } : draft.ruleType === 'CHECKIN_ON_DATE' ? { dates: draft.checkinOnDates } : draft.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? { amount: draft.prescriptionAmount, includeHistory: draft.prescriptionHistory } : undefined,
    isEnabled: draft.ruleEnabled,
    retentionPolicy: draft.retentionPolicy,
    sustainedQualification: draft.sustainedQualification,
    inactiveAfterDays: draft.sustainedQualification ? draft.inactiveAfterDays : null,
    revokeAfterDays: draft.sustainedQualification ? draft.revokeAfterDays : null,
  }).error || null
}

function formatRuleSummary(rule: AdminBadge['rule'], context: 'AUTO' | 'ADMIN_BACKFILL' = 'AUTO') {
  if (!rule) return ''
  if (rule.ruleType === 'CLINIC_CONSULTATION_STREAK') {
    const config = getAspirinRuleConfig(rule.configJson)
    return config ? generateBadgeAcquisitionDescription(rule.ruleType, rule.threshold, config) : '阿士匹灵连续问诊规则配置无效'
  }
  if (rule.ruleType === 'BIRTHDAY_ZODIAC') {
    const zodiac = getZodiacFromRuleConfig(rule.configJson)
    const label = formatZodiacLabel(zodiac)
    if (context === 'ADMIN_BACKFILL') return `用户当前生日属于${label}且当前处于该星座周期，当前未有效持有该勋章即可补发`
    return `用户当前生日属于${label}，且当前处于${label}周期时自动获得`
  }
  if (rule.ruleType === 'BIRTHDAY_TODAY') return '生日当天自动获得'
  if (rule.ruleType === 'CHECKIN_ON_DATE') {
    const config = normalizeCheckinOnDateRuleConfig(rule.configJson)
    return config ? formatCheckinOnDateRuleDescription(config) : '指定日期挂号规则配置无效'
  }
  if (rule.ruleType === 'BADGE_SERIES_COMPLETE') return '集齐指定系列全部勋章后获得'
  if (rule.ruleType === 'BADGE_OWNERSHIP') return generateBadgeAcquisitionDescription(rule.ruleType, null, rule.configJson)
  const operator = rule.operator === 'GTE' ? '≥' : rule.operator === 'LTE' ? '≤' : '='
  return `${BADGE_RULE_TYPE_LABELS[rule.ruleType]} ${operator} ${rule.threshold}`
}

function formatDate(value: string) { return new Date(value).toLocaleDateString('zh-CN') }
function formatDateTime(value: string | null) { return value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—' }
function formatDateTimeInput(value: string | null) {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return values.year ? `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}` : ''
}

function editableBadgeSnapshot(draft: BadgeDraft) {
  return JSON.stringify(draft, (key, value: unknown) => key === 'targetLabel' || key === 'ownershipBadgeNames' ? undefined : value)
}

const MuseumMaterialPreview = dynamic(() => import('@/components/BadgeMuseumPreview').then((module) => module.BadgeMuseumPreview), { ssr: false })

export function BadgeAdminManager({ initialBadges, ruleTools, adminKey, gifArtworkEnabled = false }: { initialBadges: AdminBadge[]; ruleTools?: React.ReactNode; adminKey: string; gifArtworkEnabled?: boolean }) {
  const [badges, setBadges] = useState(initialBadges)
  const [draft, setDraft] = useState<BadgeDraft | null>(null)
  const [newGif, setNewGif] = useState<{ file: File; badgeId: string | null } | null>(null)
  const [gifBusy, setGifBusy] = useState(false)
  const [cdMusicFilter,setCdMusicFilter]=useState('')
  const [cdMusicRows,setCdMusicRows]=useState<Record<string,{title:string;status:string}>|null>(null)
  useEffect(()=>{
    if(draft)return
    const abort=new AbortController()
    fetch('/api/admin/badges/cd-music',{cache:'no-store',signal:abort.signal}).then(async r=>{
      if(!r.ok)throw Error('read failed')
      const data=await r.json() as {bindings:{badgeId:string;title:string;status:string}[]}
      if(!abort.signal.aborted)setCdMusicRows(Object.fromEntries(data.bindings.map(b=>[b.badgeId,b])))
    }).catch(()=>{if(!abort.signal.aborted)setCdMusicRows(null)})
    return()=>abort.abort()
  },[draft])
  const [filters, setFilters] = useState<BadgeWorkspaceFilters>({ ...EMPTY_BADGE_FILTERS })
  const [pageNumber, setPageNumber] = useState(1)
  const [view, setView] = useState<'cards' | 'table'>('cards')
  const [section, setSection] = useState<'inventory' | 'series' | 'rules' | 'history'>('inventory')
  const [showFilters, setShowFilters] = useState(false)
  const [pageSize, setPageSize] = useState<BadgeWorkspacePageSize>(DEFAULT_BADGE_WORKSPACE_PAGE_SIZE)
  const listMutation = useRef(false)
  const [selectedBadges, setSelectedBadges] = useState<string[]>([])
  const [batchSeriesId, setBatchSeriesId] = useState('')
  const [firstSort, setFirstSort] = useState('0')
  const [seriesLoaded, setSeriesLoaded] = useState(false)
  const changeFilters = (patch: Partial<BadgeWorkspaceFilters>) => {
    setFilters((current) => ({ ...current, ...patch }))
    setPageNumber(1)
    setSelectedBadges([])
  }
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [ownersBadge, setOwnersBadge] = useState<AdminBadge | null>(null)
  const [owners, setOwners] = useState<Array<{ id: string; awardedAt: string; obtainedAt: string; expiresAt: string | null; expiredAt: string | null; revokedAt: string | null; revokeReason: BadgeRevokeReason | null; status: BadgeOwnerStatus; grantReason: string | null; user: { uid: number; displayName: string } }>>([])
  const [ownerFilter, setOwnerFilter] = useState({ query: '', from: '', through: '' })
  const [ownerApplied, setOwnerApplied] = useState({ query: '', from: '', through: '' })
  const [ownerPage, setOwnerPage] = useState({ page: 1, pageSize: 20, total: 0 })
  const [ownerError, setOwnerError] = useState('')
  const [ownerLoading, setOwnerLoading] = useState(false)
  const ownerRequest = useRef<AbortController | null>(null)
  const [grantBadgeTarget, setGrantBadgeTarget] = useState<AdminBadge | null>(null)
  const [grantQuery, setGrantQuery] = useState('')
  const grantLookupGeneration = useRef(0)
  const [grantUsers, setGrantUsers] = useState<Array<{ id: string; uid: number; displayName: string; searchMatch?: AdminUserSearchMatch }>>([])
  const [grantUserId, setGrantUserId] = useState('')
  const [grantReason, setGrantReason] = useState('')
  const [specifiedGrantSerial, setSpecifiedGrantSerial] = useState('')
  const [grantConfirmed, setGrantConfirmed] = useState(false)
  const [grantUserStatus, setGrantUserStatus] = useState<{ user: { id: string; uid: number; displayName: string }; badge: { validityType: BadgeValidityType; validityDays: number | null; validityLabel: string; previewExpiresAt: string | null } | null; ownership: { owned: boolean; obtainedAt: string | null; expiresAt: string | null; status: string | null }; currentMetric: number | null; historicalMetric: number | null; rule: { threshold: number | null; historicalSupported: boolean; historicalBasis: string } | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [series, setSeries] = useState<AdminSeries[]>([])
  const [seriesDraft, setSeriesDraft] = useState<SeriesDraft | null>(null)
  const [preview, setPreview] = useState<AdminBadge | null>(null)
  const [previewData, setPreviewData] = useState<{ eligibleCount: number; ownedCount: number; pendingCount: number; regrantableCount?: number; blockedByRevokeCount?: number; pendingUsers?: ZodiacPreviewCandidate[]; availability: string; historical?: { supported: boolean; mode: string; basis: string; from: string | null; until: string | null; message: string | null } } | null>(null)
  const [revokePreview, setRevokePreview] = useState<AdminBadge | null>(null)
  const [revokePreviewData, setRevokePreviewData] = useState<BadgeRevokePreviewData | null>(null)
  const [revokePreviewQuery, setRevokePreviewQuery] = useState('')
  const [revokePreviewFilter, setRevokePreviewFilter] = useState<BadgeRevokePreviewStatus>('PENDING_REVOKE')
  const [revokePreviewLoading, setRevokePreviewLoading] = useState(false)
  const [revokeExecution, setRevokeExecution] = useState<BadgeRevokeExecutionSummary | null>(null)
  const [formSections, setFormSections] = useState({ basic: true, rules: true, display: false })
  const [concertOptions, setConcertOptions] = useState<ConcertOption[]>([])
  const [tourOptions, setTourOptions] = useState<TourOption[]>([])
  const [activityOptions, setActivityOptions] = useState<ActivityOption[]>([])
  const [concertSearch, setConcertSearch] = useState('')
  const [ownershipSearch, setOwnershipSearch] = useState('')
  const [ownershipOptions, setOwnershipOptions] = useState<OwnershipBadgeOption[]>(initialBadges.map(({ id, name, code, iconUrl, rarity }) => ({ id, name, code, iconUrl, rarity })))
  const [ownershipLoading, setOwnershipLoading] = useState(false)

  const overview = useMemo(() => ({
    total: badges.length,
    enabled: badges.filter((badge) => badge.isEnabled).length,
    disabled: badges.filter((badge) => !badge.isEnabled).length,
    limited: badges.filter(isLimitedBadge).length,
    recordedOwners: badges.reduce((sum, badge) => sum + (badge.historyCount ?? 0), 0),
  }), [badges])
  const [draftSeed, setDraftSeed] = useState('')
  const [previewSurface, setPreviewSurface] = useState<'checker' | 'light' | 'dark'>('checker')
  const [showMaterial, setShowMaterial] = useState(false)
  const sourceScroll = useRef(0)
  const [workspaceRestored, setWorkspaceRestored] = useState(false)
  const storageKey = `ecfc:admin:badges:v2:${adminKey}`
  const pageSizeKey = `${storageKey}:page-size`

  useEffect(() => {
    try {
      const preferredSize = parseBadgeWorkspacePageSize(localStorage.getItem(pageSizeKey))
      setPageSize(preferredSize)
      const encoded = sessionStorage.getItem(storageKey)
      if (encoded) {
        const saved = JSON.parse(encoded) as { filters?: Partial<BadgeWorkspaceFilters>; page?: number; view?: string; section?: string; showFilters?: boolean; scroll?: number; pageSize?: BadgeWorkspacePageSize }
        const safe = { ...EMPTY_BADGE_FILTERS }
        for (const key of Object.keys(safe) as Array<keyof BadgeWorkspaceFilters>) {
          if (key === 'order') {
            const order = saved.filters?.order
            if (order === 'sortOrder' || order === 'ownerCount' || order === 'rate' || order === 'createdAt') safe.order = order
          } else {
            const value = saved.filters?.[key]
            if (typeof value === 'string') safe[key] = value.slice(0, 160)
          }
        }
        setFilters(safe)
        if (saved.pageSize === preferredSize && saved.page && Number.isSafeInteger(saved.page) && saved.page > 0) setPageNumber(saved.page)
        if (saved.view === 'cards' || saved.view === 'table') setView(saved.view)
        if (saved.section === 'series' || saved.section === 'rules' || saved.section === 'history') setSection(saved.section)
        setShowFilters(saved.showFilters === true)
        if (typeof saved.scroll === 'number' && saved.scroll > 0) requestAnimationFrame(() => window.scrollTo({ top: saved.scroll, behavior: 'instant' }))
      }
    } catch { /* The workspace still works when session storage is unavailable. */ }
    setWorkspaceRestored(true)
  }, [pageSizeKey, storageKey])

  useEffect(() => {
    if (!workspaceRestored) return
    const persist = () => {
      try { sessionStorage.setItem(storageKey, JSON.stringify({ filters, page: pageNumber, pageSize, view, section, showFilters, scroll: draft ? sourceScroll.current : window.scrollY })) } catch { /* Optional preference only. */ }
    }
    persist()
    window.addEventListener('pagehide', persist)
    return () => window.removeEventListener('pagehide', persist)
  }, [draft, filters, pageNumber, pageSize, section, showFilters, storageKey, view, workspaceRestored])
  const draftDirty = draft !== null && (editableBadgeSnapshot(draft) !== draftSeed || (!draft.id && newGif !== null))

  useEffect(() => {
    if (!draftDirty) return
    const confirmPageExit = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const confirmLinkExit = (event: MouseEvent) => {
      const currentLink = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!currentLink || currentLink.target === '_blank' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      const next = new URL(currentLink.href, window.location.href)
      if (next.origin === window.location.origin && next.pathname === window.location.pathname && next.search === window.location.search) return
      if (!window.confirm('尚有未保存的勋章修改。离开并放弃修改？')) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('beforeunload', confirmPageExit)
    document.addEventListener('click', confirmLinkExit, true)
    return () => { window.removeEventListener('beforeunload', confirmPageExit); document.removeEventListener('click', confirmLinkExit, true) }
  }, [draftDirty])

  function enterEditor(next: BadgeDraft) {
    if (busy || uploading || gifBusy || (draftDirty && !window.confirm('放弃未保存的勋章修改？'))) return
    sourceScroll.current = window.scrollY
    setNewGif(null)
    setGifBusy(false)
    setDraftSeed(editableBadgeSnapshot(next))
    setDraft(next)
    setPreviewSurface('checker')
    setShowMaterial(false)
    setFormSections({ basic: true, rules: true, display: false })
    requestAnimationFrame(() => document.getElementById('badge-editor-heading')?.scrollIntoView({ block: 'start' }))
  }

  function leaveEditor(saved = false) {
    if (!saved && (busy || uploading || gifBusy || draftDirty && !window.confirm('放弃未保存的勋章修改？'))) return
    setDraft(null)
    setNewGif(null)
    setGifBusy(false)
    setShowMaterial(false)
    requestAnimationFrame(() => window.scrollTo({ top: sourceScroll.current, behavior: 'instant' }))
  }
  const visibleBadges = useMemo(() => filterBadgeWorkspace(section === 'rules' ? badges.filter((badge) => badge.rule || badge.grantType === 'AUTO') : badges, filters)
    .filter(badge=>!cdMusicFilter||!cdMusicRows||(cdMusicFilter==='bound'?Boolean(cdMusicRows[badge.id]):(cdMusicRows[badge.id]?.status??'unbound')===cdMusicFilter)), [badges, filters, section,cdMusicFilter,cdMusicRows])
  const { rows, page, pageCount, first, last } = useMemo(() => paginateBadgeWorkspace(visibleBadges, pageNumber, pageSize), [visibleBadges, pageNumber, pageSize])
  const pageLinks = [...new Set([1, pageCount, page - 1, page, page + 1])].filter((number) => number > 0 && number <= pageCount).sort((a, b) => a - b)
  function selectSection(next: typeof section) {
    setSection(next)
    setSelectedBadges([])
  }

  useEffect(() => {
    void (async () => {
      const response = await fetch('/api/admin/badges/series', { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { series?: AdminSeries[] } | null
      if (response.ok && data?.series) { setSeries(data.series); setSeriesLoaded(true) }
    })()
  }, [])

  useEffect(() => {
    void fetch('/api/music/concerts/options?kind=tours', { cache: 'no-store' }).then((response) => response.json()).then((data: { tours?: TourOption[] }) => setTourOptions(data.tours || [])).catch(() => undefined)
  }, [])

  useEffect(() => {
    void fetch('/api/admin/badges/activities', { cache: 'no-store' }).then((response) => response.json()).then((data: { activities?: ActivityOption[] }) => setActivityOptions(data.activities || [])).catch(() => undefined)
  }, [])

  useEffect(() => {
    const incoming = badges.map(({ id, name, code, iconUrl, rarity }) => ({ id, name, code, iconUrl, rarity }))
    setOwnershipOptions((current) => {
      const merged = new Map(current.map((option) => [option.id, option]))
      for (const option of incoming) merged.set(option.id, option)
      return [...merged.values()]
    })
  }, [badges])

  useEffect(() => {
    if (!draft?.targetId || draft.targetLabel) return
    if (draft.ruleType === 'CONCERT_TOUR_ATTENDED') {
      const tour = tourOptions.find((item) => item.id === draft.targetId)
      if (tour) setDraft((current) => current?.targetId === tour.id ? { ...current, targetLabel: tour.name } : current)
    } else if (draft.ruleType === 'CONCERT_SHOW_ATTENDED') {
      void fetch(`/api/music/concerts/options?id=${encodeURIComponent(draft.targetId)}`, { cache: 'no-store' }).then((response) => response.json()).then((data: { concerts?: ConcertOption[] }) => {
        const concert = data.concerts?.find((item) => item.id === draft.targetId)
        if (concert) setDraft((current) => current?.targetId === concert.id ? { ...current, targetLabel: `${concert.MusicTour.name} · ${concert.city} · ${new Date(concert.concertDate).toLocaleDateString('zh-CN')}` } : current)
      }).catch(() => undefined)
    } else if (draft.ruleType === 'ACTIVITY_PARTICIPATION') {
      const activity = activityOptions.find((item) => item.id === draft.targetId)
      if (activity) setDraft((current) => current?.targetId === activity.id ? { ...current, targetLabel: activity.title } : current)
    }
  }, [activityOptions, draft?.ruleType, draft?.targetId, draft?.targetLabel, tourOptions])

  async function searchConcertOptions() {
    const value = concertSearch.trim()
    const params = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `date=${encodeURIComponent(value)}` : `q=${encodeURIComponent(value)}`
    const response = await fetch(`/api/music/concerts/options?${params}`, { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { concerts?: ConcertOption[] } | null
    if (!response.ok || !data?.concerts) return fail('演唱会搜索失败')
    setConcertOptions(data.concerts)
  }

  async function searchOwnershipBadges() {
    setOwnershipLoading(true)
    try {
      const params = new URLSearchParams({ enabled: 'true' })
      if (ownershipSearch.trim()) params.set('q', ownershipSearch.trim())
      const response = await fetch(`/api/admin/badges?${params}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { badges?: AdminBadge[]; message?: string } | null
      if (!response.ok || !data?.badges) throw new Error(data?.message || '勋章搜索失败')
      setOwnershipOptions(data.badges.map(({ id, name, code, iconUrl, rarity }) => ({ id, name, code, iconUrl, rarity })))
    } catch (searchError) {
      fail(searchError instanceof Error ? searchError.message : '勋章搜索失败')
    } finally {
      setOwnershipLoading(false)
    }
  }

  async function reload() {
    const response = await fetch('/api/admin/badges', { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { badges?: AdminBadge[]; message?: string } | null
    if (!response.ok || !data?.badges) throw new Error(data?.message || '勋章列表加载失败')
    setBadges(data.badges.map((badge) => ({ ...badge, series: badge.series ?? badge.Series ?? null, isEnabled: badge.isEnabled && badge.isActive !== false, historyCount: badge.historyCount ?? badge._count?.UserBadge ?? 0 })))
  }

  async function saveSeries(event: React.FormEvent) {
    event.preventDefault()
    if (!seriesDraft) return
    setBusy(true)
    try {
      const response = await fetch(seriesDraft.id ? `/api/admin/badges/series/${seriesDraft.id}` : '/api/admin/badges/series', {
        method: seriesDraft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(seriesDraft),
      })
      const data = await response.json().catch(() => null) as { message?: string } | null
      if (!response.ok) throw new Error(data?.message || '系列保存失败')
      const refreshed = await fetch('/api/admin/badges/series', { cache: 'no-store' })
      const refreshedData = await refreshed.json().catch(() => null) as { series?: AdminSeries[] } | null
      if (refreshed.ok && refreshedData?.series) setSeries(refreshedData.series)
      await reload()
      setSeriesDraft(null)
      notify(seriesDraft.id ? '勋章系列已更新' : '勋章系列已创建')
    } catch (seriesError) { fail(seriesError instanceof Error ? seriesError.message : '系列保存失败') } finally { setBusy(false) }
  }

  async function deleteSeries(item: AdminSeries) {
    if (!window.confirm(`确认删除系列「${item.name}」吗？其下勋章只会解除关联，不会删除。`)) return
    const response = await fetch(`/api/admin/badges/series/${item.id}`, { method: 'DELETE' })
    const data = await response.json().catch(() => null) as { message?: string } | null
    if (!response.ok) return fail(data?.message || '系列删除失败')
    setSeries((current) => current.filter((seriesItem) => seriesItem.id !== item.id))
    notify('系列已删除，勋章已解除系列关联')
    await reload()
  }

  function notify(nextMessage: string) { setMessage(nextMessage); setError('') }
  function fail(nextError: string) { setError(nextError); setMessage('') }

  async function saveDraft(event: React.FormEvent) {
    event.preventDefault()
    if (!draft || busy || uploading || gifBusy) return
    const ruleError = getAutoRuleError(draft)
    if (ruleError) {
      setFormSections((current) => ({ ...current, rules: true }))
      return fail(ruleError)
    }
    if (draft.validityType === 'DAYS' && (!Number.isSafeInteger(draft.validityDays) || !draft.validityDays || draft.validityDays < 1)) {
      setFormSections((current) => ({ ...current, basic: true }))
      return fail('有效天数必须是正整数')
    }
    const ruleChanged = Boolean(
      draft.id && draft.rule && draft.grantType === 'AUTO' && !draft.legacyAuto && !draft.seriesCompletionRule && (
        draft.rule.ruleType !== draft.ruleType ||
        draft.rule.operator !== draft.operator ||
        (!isTargetRule(draft.ruleType) && !isBirthdayRule(draft.ruleType) && draft.ruleType !== 'BADGE_OWNERSHIP' && draft.ruleType !== 'CHECKIN_ON_DATE' && draft.rule.threshold !== draft.threshold) ||
        (isTargetRule(draft.ruleType) && (typeof (draft.rule.configJson as { concertId?: unknown; tourId?: unknown; activityId?: unknown } | null)?.concertId === 'string' ? String((draft.rule.configJson as { concertId: string }).concertId) : typeof (draft.rule.configJson as { tourId?: unknown } | null)?.tourId === 'string' ? String((draft.rule.configJson as { tourId: string }).tourId) : typeof (draft.rule.configJson as { activityId?: unknown } | null)?.activityId === 'string' ? String((draft.rule.configJson as { activityId: string }).activityId) : '') !== draft.targetId) ||
        (isZodiacRule(draft.ruleType) && getZodiacFromRuleConfig(draft.rule.configJson) !== draft.zodiac) ||
        (draft.ruleType === 'BADGE_OWNERSHIP' && (() => { const saved = getBadgeOwnershipRuleConfig(draft.rule.configJson); return !saved || saved.matchMode !== draft.ownershipMatchMode || saved.minimumCount !== (draft.ownershipMatchMode === 'AT_LEAST' ? draft.ownershipMinimumCount : undefined) || saved.badgeIds.length !== draft.ownershipBadgeIds.length || saved.badgeIds.some((badgeId, index) => badgeId !== draft.ownershipBadgeIds[index]) })()) ||
        (draft.ruleType === 'CLINIC_CONSULTATION_STREAK' && (() => { const saved = getAspirinRuleConfig(draft.rule.configJson); return !saved || saved.minLength !== draft.aspirinMinLength || saved.initialStreakDays !== (draft.secondaryThreshold || ASPIRIN_INITIAL_STREAK_DAYS) || draft.rule.secondaryThreshold !== draft.secondaryThreshold })()) ||
        (draft.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' && (() => { const saved = readPrescriptionAmountBadgeConfig(draft.rule.configJson); return !saved || saved.amount !== draft.prescriptionAmount || saved.includeHistory !== draft.prescriptionHistory })()) ||
        (draft.ruleType === 'CHECKIN_ON_DATE' && (() => { const saved = normalizeCheckinOnDateRuleConfig(draft.rule.configJson); return !saved || saved.dates.length !== draft.checkinOnDates.length || saved.dates.some((date, index) => date !== draft.checkinOnDates[index]) })()) ||
        draft.rule.isEnabled !== draft.ruleEnabled ||
        (draft.rule.retentionPolicy ?? null) !== draft.retentionPolicy ||
        draft.rule.sustainedQualification !== draft.sustainedQualification ||
        (draft.rule.inactiveAfterDays ?? null) !== (draft.sustainedQualification ? draft.inactiveAfterDays : null) ||
        (draft.rule.revokeAfterDays ?? null) !== (draft.sustainedQualification ? draft.revokeAfterDays : null)
      ),
    )
    if (ruleChanged && !window.confirm('规则修改不会撤销已获得用户的历史勋章；保存后，新规则将用于后续自动授予。确定继续吗？')) return
    setBusy(true)
    try {
      const draftPayload = Object.fromEntries(Object.entries(draft).filter(([key]) => key !== 'resolvedAcquisitionDescription'))
      const response = await fetch(draft.id ? `/api/admin/badges/${draft.id}` : '/api/admin/badges', {
        method: draft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draftPayload,
          // The legacy enum is retained server-side, but the admin surface now
          // sends only the new enabled + shine-color semantics.
          nicknameEffect: draft.nicknameEffect !== 'NONE' ? 'COLOR' : 'NONE',
          nicknameColor: draft.nicknameEffect !== 'NONE' ? draft.nicknameColor || BADGE_NICKNAME_SHINE_FALLBACK : null,
          imageUrl: draft.imageUrl || draft.iconUrl || null,
          rule: draft.grantType === 'AUTO' && !draft.legacyAuto
            ? draft.seriesCompletionRule
              ? { ruleType: 'BADGE_SERIES_COMPLETE', operator: 'GTE', threshold: null, configJson: draft.rule?.configJson, isEnabled: draft.ruleEnabled, retentionPolicy: draft.rule?.retentionPolicy ?? null, sustainedQualification: false, inactiveAfterDays: null, revokeAfterDays: null }
              : { ruleType: draft.ruleType, operator: draft.operator, threshold: isTargetRule(draft.ruleType) || isBirthdayRule(draft.ruleType) || draft.ruleType === 'BADGE_OWNERSHIP' || draft.ruleType === 'CHECKIN_ON_DATE' ? null : draft.threshold, secondaryThreshold: draft.ruleType === 'CLINIC_CONSULTATION_STREAK' ? draft.secondaryThreshold : null, configJson: draft.ruleType === 'BIRTHDAY_ZODIAC' ? { zodiac: draft.zodiac } : draft.ruleType === 'BIRTHDAY_TODAY' ? {} : draft.ruleType === 'CONCERT_SHOW_ATTENDED' ? { concertId: draft.targetId } : draft.ruleType === 'CONCERT_TOUR_ATTENDED' ? { tourId: draft.targetId } : draft.ruleType === 'ACTIVITY_PARTICIPATION' ? { activityId: draft.targetId } : draft.ruleType === 'BADGE_OWNERSHIP' ? { badgeIds: draft.ownershipBadgeIds, matchMode: draft.ownershipMatchMode, ...(draft.ownershipMatchMode === 'AT_LEAST' ? { minimumCount: draft.ownershipMinimumCount } : {}) } : draft.ruleType === 'CLINIC_CONSULTATION_STREAK' ? { module: ASPIRIN_CLINIC_MODULE, minLength: draft.aspirinMinLength, initialStreakDays: draft.secondaryThreshold || ASPIRIN_INITIAL_STREAK_DAYS } : draft.ruleType === 'CHECKIN_ON_DATE' ? { dates: draft.checkinOnDates } : draft.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? { amount: draft.prescriptionAmount, includeHistory: draft.prescriptionHistory } : undefined, isEnabled: draft.ruleEnabled, retentionPolicy: draft.retentionPolicy ?? null, sustainedQualification: draft.sustainedQualification, inactiveAfterDays: draft.sustainedQualification ? draft.inactiveAfterDays : null, revokeAfterDays: draft.sustainedQualification ? draft.revokeAfterDays : null }
            : null,
        }),
      })
      const data = await response.json().catch(() => null) as { badge?: AdminBadge; message?: string } | null
      if (!response.ok || !data?.badge) throw new Error(data?.message || '保存失败')
      if (gifArtworkEnabled && !draft.id && newGif && !newGif.badgeId) {
        // A local file must never be sent to a guessed ID or a different editor.
        // Only the successful creation response can bind it to the new badge.
        if (typeof data.badge.id !== 'string' || !data.badge.id) throw new Error('勋章创建结果缺少编号，请返回列表确认，勿重复创建')
        const createdBadge = data.badge
        const createdDraft = toDraft(createdBadge)
        setDraftSeed(editableBadgeSnapshot(createdDraft))
        setDraft(createdDraft)
        setNewGif({ file: newGif.file, badgeId: createdBadge.id })
        setBadges(current => [createdBadge, ...current.filter(badge => badge.id !== createdBadge.id)])
        notify('勋章已创建，请在下方查看 GIF 上传及处理结果。')
      } else {
        leaveEditor(true)
        notify(draft.id ? '勋章已更新' : '勋章已创建')
        await reload()
      }
    } catch (saveError) {
      setFormSections({ basic: true, rules: true, display: true })
      fail(saveError instanceof Error ? saveError.message : '保存失败')
    } finally { setBusy(false) }
  }

  async function backfillBadge(badge: AdminBadge) {
    if (badge.grantType !== 'AUTO' || !badge.rule) return
    if (!badge.rule.isEnabled) return fail('自动规则当前未启用，不能补发')
    const backfillState = getBackfillUiState(badge)
    if (backfillState.disabled) return fail(backfillState.reason)
    const period = badge.availableFrom || badge.availableUntil ? `扫描限定期历史数据（${badge.availableFrom ? formatDate(badge.availableFrom) : '最早记录'} 至 ${badge.availableUntil ? formatDate(badge.availableUntil) : '现在'}）。` : ''
    if (!window.confirm(`将为${period}当前符合「${badge.name}」规则但尚未拥有的用户补发勋章。该操作不会撤销任何历史勋章。确认继续吗？`)) return
    setBusy(true)
    try {
      let cursor: string | undefined
      let granted = 0
      let scanned = 0
      let failedCount = 0
      let done = false
      do {
        const response = await fetch(`/api/admin/badges/${badge.id}/backfill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cursor, batchSize: 200 }),
        })
        const data = await response.json().catch(() => null) as { summary?: { granted: number; scanned: number; failed: number; nextCursor: string | null; done: boolean }; message?: string } | null
        if (!response.ok || !data?.summary) throw new Error(data?.message || '自动补发失败')
        granted += data.summary.granted
        scanned += data.summary.scanned
        failedCount += data.summary.failed
        cursor = data.summary.nextCursor || undefined
        done = data.summary.done
      } while (!done)
      if (failedCount > 0) fail(`「${badge.name}」扫描完成：扫描 ${scanned} 人，新增 ${granted} 枚，失败 ${failedCount} 人；请查看补发审计记录。`)
      else notify(`已完成「${badge.name}」自动补发：扫描 ${scanned} 人，新增 ${granted} 枚`)
      await reload()
    } catch (backfillError) { fail(backfillError instanceof Error ? backfillError.message : '自动补发失败') } finally { setBusy(false) }
  }

  async function previewBadgeRule(badge: AdminBadge) {
    setPreview(badge)
    setPreviewData(null)
    const response = await fetch(`/api/admin/badges/${badge.id}/preview`, { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { preview?: { eligibleCount: number; ownedCount: number; pendingCount: number; regrantableCount?: number; blockedByRevokeCount?: number; pendingUsers?: ZodiacPreviewCandidate[]; availability: string; historical?: { supported: boolean; mode: string; basis: string; from: string | null; until: string | null; message: string | null } }; message?: string } | null
    if (!response.ok || !data?.preview) return fail(data?.message || '规则预览失败')
    setPreviewData(data.preview)
  }

  async function loadRevokePreview(badge: AdminBadge, nextQuery: string, nextStatus: BadgeRevokePreviewStatus) {
    setRevokePreviewLoading(true)
    try {
      const params = new URLSearchParams({ status: nextStatus })
      if (nextQuery.trim()) params.set('q', nextQuery.trim())
      const response = await fetch(`/api/admin/badges/${badge.id}/revoke-preview?${params.toString()}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { preview?: BadgeRevokePreviewData; message?: string } | null
      if (!response.ok || !data?.preview) throw new Error(data?.message || '收回预览失败')
      setRevokePreviewData(data.preview)
    } catch (revokePreviewError) {
      fail(revokePreviewError instanceof Error ? revokePreviewError.message : '收回预览失败')
    } finally {
      setRevokePreviewLoading(false)
    }
  }

  function openRevokePreview(badge: AdminBadge) {
    setRevokePreview(badge)
    setRevokePreviewQuery('')
    setRevokePreviewFilter('PENDING_REVOKE')
    setRevokePreviewData(null)
    setRevokeExecution(null)
    void loadRevokePreview(badge, '', 'PENDING_REVOKE')
  }

  function refreshRevokePreview() {
    if (!revokePreview) return
    void loadRevokePreview(revokePreview, revokePreviewQuery, revokePreviewFilter)
  }

  function applyRevokePreviewFilter(nextStatus: BadgeRevokePreviewStatus) {
    setRevokePreviewFilter(nextStatus)
    if (revokePreview) void loadRevokePreview(revokePreview, revokePreviewQuery, nextStatus)
  }

  function searchRevokePreview() {
    if (revokePreview) void loadRevokePreview(revokePreview, revokePreviewQuery, revokePreviewFilter)
  }

  async function executeRevokePreview() {
    if (!revokePreview || !revokePreviewData) return
    const pendingRows = revokePreviewData.rows.filter((row) => row.status === 'PENDING_REVOKE')
    if (!pendingRows.length) return fail('当前筛选下没有待收回用户')
    const scope = revokePreviewQuery.trim() ? `当前搜索结果中的 ${pendingRows.length} 名用户` : `${pendingRows.length} 名用户`
    if (!window.confirm(`确认批量收回「${revokePreview.name}」吗？\n\n本次将处理${scope}。执行时会重新读取当前规则与保留策略，只有仍满足收回条件的来源才会被收回。不会发送通知，但会记录管理员操作日志。`)) return

    setBusy(true)
    try {
      const response = await fetch(`/api/admin/badges/${revokePreview.id}/revoke-preview/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, query: revokePreviewQuery.trim() }),
      })
      const data = await response.json().catch(() => null) as { summary?: BadgeRevokeExecutionSummary; message?: string } | null
      if (!response.ok || !data?.summary) throw new Error(data?.message || '批量收回失败')
      setRevokeExecution(data.summary)
      notify(`「${revokePreview.name}」收回完成：预览 ${data.summary.previewCount}，实际收回 ${data.summary.actualRevoked}，跳过 ${data.summary.skipped}，失败 ${data.summary.failed}`)
      await reload()
      await loadRevokePreview(revokePreview, revokePreviewQuery, revokePreviewFilter)
    } catch (revokeExecutionError) {
      fail(revokeExecutionError instanceof Error ? revokeExecutionError.message : '批量收回失败')
    } finally {
      setBusy(false)
    }
  }

  function previewSavedDraft() {
    if (!draft?.id) return fail('请先保存勋章，再预览已保存的自动规则')
    const savedBadge = badges.find((badge) => badge.id === draft.id)
    if (!savedBadge) return fail('勋章列表已更新，请关闭编辑后重新打开')
    void previewBadgeRule(savedBadge)
  }

  function backfillSavedDraft() {
    if (!draft?.id) return fail('请先保存勋章，再执行自动补发')
    const savedBadge = badges.find((badge) => badge.id === draft.id)
    if (!savedBadge) return fail('勋章列表已更新，请关闭编辑后重新打开')
    void backfillBadge(savedBadge)
  }

  async function uploadBadgeImage(file: File) {
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const response = await fetch('/api/admin/badges/upload', { method: 'POST', body: form })
      const data = await response.json().catch(() => null) as { url?: string; message?: string } | null
      if (!response.ok || !data?.url) throw new Error(data?.message || '图片上传失败')
      setDraft((current) => current ? { ...current, iconUrl: data.url || null, imageUrl: data.url || null } : current)
      notify('勋章图片已上传，保存后正式关联')
    } catch (uploadError) { fail(uploadError instanceof Error ? uploadError.message : '图片上传失败') } finally { setUploading(false) }
  }

  async function applyBadgeBatch(operation: 'enable' | 'disable' | 'series' | 'sort') {
    if (busy) return
    const selected = visibleBadges.filter((badge) => selectedBadges.includes(badge.id))
    const position = Number(firstSort)
    if (!selected.length) return
    if (operation === 'sort' && (!firstSort.trim() || !Number.isSafeInteger(position) || position < 0 || position + selected.length > 2147483647)) return fail('请输入有效的起始整数顺序')
    if (operation === 'series' && selected.some((badge) => badge.tierGroupCode || badge.rule?.ruleType === 'BADGE_SERIES_COMPLETE' || series.some((item) => item.completionRewardBadgeId === badge.id))) return fail('成长分级或系列完成奖励，请在单枚勋章的编辑页管理')
    const action = operation === 'enable' ? '启用' : operation === 'disable' ? '停用' : operation === 'series' ? '调整系列' : '调整顺序'
    const detail = operation === 'disable' ? '停用沿用现有行为，正在佩戴的用户会自动卸下，但已发放记录不会被收回。'
      : operation === 'series' ? '按现有系列规则计算完成度；不修改勋章本身的获得条件。'
        : operation === 'sort' ? `以当前列表次序写入顺序 ${position} 至 ${position + selected.length - 1}。` : '不会修改已有持有或获得规则。'
    if (!window.confirm(`${action} ${selected.length} 枚勋章？\n${detail}\n${selected.slice(0, 5).map((item) => item.name).join('、')}${selected.length > 5 ? '…' : ''}`)) return
    setBusy(true)
    const failed: string[] = []
    let succeeded = 0
    try {
      for (const [index, badge] of selected.entries()) {
        const changes = operation === 'series' ? { seriesId: batchSeriesId || null } : operation === 'sort' ? { sortOrder: position + index } : { isEnabled: operation === 'enable' }
        try {
          const response = await fetch(`/api/admin/badges/${badge.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) })
          const data = await response.json().catch(() => null) as { message?: string } | null
          if (!response.ok) throw new Error(data?.message || '更新失败')
          succeeded += 1
        } catch (problem) { failed.push(`${badge.name}：${problem instanceof Error ? problem.message : '网络异常'}`) }
      }
      setSelectedBadges([])
      if (failed.length) fail(`${action}成功 ${succeeded} 枚，失败 ${failed.length} 枚。${failed.slice(0, 5).join('；')}${failed.length > 5 ? '；其余失败项请刷新检查。' : ''}`)
      else notify(`${succeeded} 枚勋章已${action}`)
      await reload()
    } catch (problem) {
      fail(`已确认更新 ${succeeded} 枚，但没有刷新列表：${problem instanceof Error ? problem.message : '请求失败'}`)
    } finally { setBusy(false) }
  }

  async function toggleBadge(badge: AdminBadge) {
    if (listMutation.current || busy) return
    if (badge.isEnabled && !window.confirm(`停用「${badge.name}」？正在佩戴的用户会自动卸下，但已有勋章和历史记录不会收回。`)) return
    listMutation.current = true
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/badges/${badge.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isEnabled: !badge.isEnabled }) })
      const data = await response.json().catch(() => null) as { message?: string; badge?: Pick<AdminBadge, 'id' | 'isEnabled' | 'isActive'> } | null
      if (!response.ok) throw new Error(data?.message || '状态更新失败')
      if (data?.badge?.id === badge.id && typeof data.badge.isEnabled === 'boolean') {
        const isEnabled = data.badge.isEnabled && data.badge.isActive !== false
        setBadges((current) => current.map((entry) => entry.id === badge.id ? { ...entry, isEnabled } : entry))
      } else await reload()
      notify(badge.isEnabled ? '勋章已停用，当前佩戴已自动取消' : '勋章已启用')
    } catch (toggleError) {
      fail(toggleError instanceof Error ? toggleError.message : '状态更新失败')
    } finally {
      listMutation.current = false
      setBusy(false)
    }
  }

  async function deleteBadge(badge: AdminBadge) {
    if (listMutation.current || busy || !window.confirm(`确认删除「${badge.name}」吗？已有用户获得时会被阻止删除。`)) return
    listMutation.current = true
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/badges/${badge.id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => null) as { message?: string; ok?: boolean } | null
      if (!response.ok || data?.ok !== true) throw new Error(data?.message || '删除失败')
      setBadges((current) => current.filter((entry) => entry.id !== badge.id))
      setSelectedBadges((current) => current.filter((id) => id !== badge.id))
      notify('勋章已删除')
    } catch (deleteError) {
      fail(deleteError instanceof Error ? deleteError.message : '删除失败')
    } finally {
      listMutation.current = false
      setBusy(false)
    }
  }

  async function requestBadgeOwners(badge: AdminBadge, current: typeof ownerFilter, page: number) {
    ownerRequest.current?.abort()
    const controller = new AbortController()
    ownerRequest.current = controller
    setOwnerError('')
    setOwnerLoading(true)
    const params = new URLSearchParams({ page: String(page), q: current.query, from: current.from, through: current.through })
    try {
      const response = await fetch(`/api/admin/badges/${badge.id}/owners?${params}`, { cache: 'no-store', signal: controller.signal })
      const data = await response.json().catch(() => null) as { owners?: typeof owners; page?: number; pageSize?: number; total?: number; message?: string } | null
      if (!response.ok || !data?.owners || data.total === undefined || !data.pageSize || !data.page) throw new Error(data?.message || '获得记录加载失败')
      if (controller.signal.aborted) return
      setOwners(data.owners)
      setOwnerPage({ page: data.page, pageSize: data.pageSize, total: data.total })
      setOwnerApplied(current)
    } catch (error) {
      if (!controller.signal.aborted) setOwnerError(error instanceof Error ? error.message : '获得记录加载失败')
    } finally {
      if (!controller.signal.aborted) setOwnerLoading(false)
    }
  }

  function loadOwners(badge: AdminBadge) {
    const next = { query: '', from: '', through: '' }
    setOwnersBadge(badge)
    setOwners([])
    setOwnerPage({ page: 1, pageSize: 20, total: 0 })
    setOwnerFilter(next)
    setOwnerApplied(next)
    return requestBadgeOwners(badge, next, 1)
  }

  function closeOwners() {
    ownerRequest.current?.abort()
    setOwnerLoading(false)
    setOwnersBadge(null)
  }

  useEffect(() => () => ownerRequest.current?.abort(), [])

  function resetGrantCandidate() {
    grantLookupGeneration.current++
    setGrantUsers([])
    setGrantUserId('')
    setGrantUserStatus(null)
    setGrantConfirmed(false)
    setSpecifiedGrantSerial('')
  }

  async function searchGrantUsers() {
    const keyword = grantQuery.trim()
    resetGrantCandidate()
    const generation = grantLookupGeneration.current
    if (!keyword) return
    try {
      const response = await fetch(`/api/admin/badges/users?q=${encodeURIComponent(keyword)}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { users?: typeof grantUsers; message?: string } | null
      if (generation !== grantLookupGeneration.current) return
      if (!response.ok || !data?.users) return fail(data?.message || '用户搜索失败')
      setGrantUsers(data.users)
    } catch {
      if (generation === grantLookupGeneration.current) fail('用户搜索失败')
    }
  }

  async function selectGrantUser(user: { id: string; uid: number; displayName: string }) {
    const generation = ++grantLookupGeneration.current
    setGrantUserId(user.id)
    setGrantConfirmed(false)
    setGrantUserStatus(null)
    if (!grantBadgeTarget) return
    const response = await fetch(`/api/admin/badges/${grantBadgeTarget.id}/grant?userId=${encodeURIComponent(user.id)}`, { cache: 'no-store' })
    const data = await response.json().catch(() => null) as { user?: typeof user; badge?: { validityType: BadgeValidityType; validityDays: number | null; validityLabel: string; previewExpiresAt: string | null }; ownership?: { owned: boolean; obtainedAt: string | null; expiresAt: string | null; status: string | null }; currentMetric?: number | null; historicalMetric?: number | null; rule?: { threshold: number | null; historicalSupported: boolean; historicalBasis: string } | null; message?: string } | null
    if (generation !== grantLookupGeneration.current) return
    if (!response.ok || !data?.user || !data.ownership) return fail(data?.message || '用户勋章状态加载失败')
    setGrantUserStatus({ user: data.user, badge: data.badge || null, ownership: data.ownership, currentMetric: data.currentMetric ?? null, historicalMetric: data.historicalMetric ?? null, rule: data.rule ? { threshold: data.rule.threshold, historicalSupported: data.rule.historicalSupported, historicalBasis: data.rule.historicalBasis } : null })
  }

  async function grantSelected() {
    if (!grantBadgeTarget || !grantUserId) return fail('请选择目标用户')
    const limited = Boolean(grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil)
    if (limited && !grantReason.trim()) return fail('限定勋章手动补发必须填写补发原因')
    if (limited && !grantConfirmed) return fail('请先确认已核实该用户在限定时间内符合条件')
    if (specifiedGrantSerial && (!/^\d{1,12}$/.test(specifiedGrantSerial) || Number(specifiedGrantSerial) < 1 || Number(specifiedGrantSerial) > 0xffffffff)) return fail('请输入有效的指定收藏编号')
    if (specifiedGrantSerial && !window.confirm('确认给该用户发放指定收藏编号 '+specifiedGrantSerial+'？')) return
    if (limited && !window.confirm(`确定补发「${grantBadgeTarget.name}」给「${grantUserStatus?.user.displayName || grantUserId}」吗？\n\n限定期：${grantBadgeTarget.availableFrom ? formatDate(grantBadgeTarget.availableFrom) : '最早记录'} 至 ${grantBadgeTarget.availableUntil ? formatDate(grantBadgeTarget.availableUntil) : '现在'}\n补发原因：${grantReason.trim()}`)) return
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/badges/${grantBadgeTarget.id}/grant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: grantUserId, grantReason, sourceType: limited ? 'ADMIN_BACKFILL' : 'MANUAL', ...(specifiedGrantSerial ? { specifiedSerial:Number(specifiedGrantSerial) } : {}) }) })
      const data = await response.json().catch(() => null) as { created?: boolean; sourceAttached?: boolean; message?: string } | null
      if (!response.ok) throw new Error(data?.message || '发放失败')
      notify(data?.created ? '勋章已发放并记录管理员操作日志' : '已补充管理员授予来源并记录操作日志')
      setGrantBadgeTarget(null)
      setGrantUserStatus(null)
      await reload()
    } catch (grantError) { fail(grantError instanceof Error ? grantError.message : '发放失败') } finally { setBusy(false) }
  }

  async function revokeOwner(owner: (typeof owners)[number]) {
    if (!ownersBadge) return
    if (!window.confirm(`确认收回 ${owner.user.displayName} 的「${ownersBadge.name}」吗？`)) return
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/badges/${ownersBadge.id}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: owner.user.uid, reason: '管理员在勋章管理中收回' }),
      })
      const data = await response.json().catch(() => null) as { message?: string } | null
      if (!response.ok) throw new Error(data?.message || '收回失败')
      setOwners((current) => current.filter((item) => item.id !== owner.id))
      notify('勋章已收回，若正在佩戴也已同步取消')
      await reload()
    } catch (revokeError) { fail(revokeError instanceof Error ? revokeError.message : '收回失败') } finally { setBusy(false) }
  }

  const savedDraftBadge = draft?.id ? badges.find((badge) => badge.id === draft.id) || null : null
  const savedDraftBackfill = savedDraftBadge?.rule ? getBackfillUiState(savedDraftBadge) : null
  const nicknamePreviewBadge = draft ? {
    id: 'admin-nickname-preview',
    name: draft.name || '勋章预览',
    imageUrl: null,
    effectType: 'NONE' as const,
    nicknameEffect: draft.nicknameEffect,
    nicknameColor: draft.nicknameColor || BADGE_NICKNAME_SHINE_FALLBACK,
    nicknameGradientStart: null,
    nicknameGradientEnd: null,
  } : null
  const ownershipOptionById = new Map(ownershipOptions.map((option) => [option.id, option]))
  const selectedOwnershipOptions = draft
    ? draft.ownershipBadgeIds.map((id, index) => ownershipOptionById.get(id) || { id, name: draft.ownershipBadgeNames[index] || id, code: '', iconUrl: null, rarity: 'COMMON' as BadgeRarity })
    : []

  return (
    <div className="badge-workspace space-y-4" data-workspace-ready={workspaceRestored}>
      {message ? <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700">{message}</p> : null}
      {error ? <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-black text-red-700">{error}</p> : null}

      <div hidden={Boolean(draft)} className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label="勋章数据概览">
        {([
          ['勋章总数', overview.total, () => { selectSection('inventory'); setFilters({ ...EMPTY_BADGE_FILTERS }); setPageNumber(1) }],
          ['已启用', overview.enabled, () => { selectSection('inventory'); changeFilters({ ...EMPTY_BADGE_FILTERS, enabled: 'true' }) }],
          ['已停用', overview.disabled, () => { selectSection('inventory'); changeFilters({ ...EMPTY_BADGE_FILTERS, enabled: 'false' }) }],
          ['限定勋章', overview.limited, () => { selectSection('inventory'); changeFilters({ ...EMPTY_BADGE_FILTERS, availability: 'LIMITED' }) }],
          ['勋章系列', seriesLoaded ? series.length : null, () => selectSection('series')],
          ['累计获得记录', overview.recordedOwners, () => selectSection('history')],
        ] as const).map(([name, value, action]) => <button key={name} type="button" onClick={action} className="badge-workspace-metric"><span>{name}</span><strong>{value === null ? '—' : value.toLocaleString('zh-CN')}</strong></button>)}
      </div>
      <div className="badge-workspace-nav" aria-label="成就勋章管理分区">
        {([['inventory', '全部勋章'], ['series', '勋章系列'], ['rules', '获得规则'], ['history', '发放记录']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={section === value} onClick={() => selectSection(value)}>{label}</button>)}
        <button type="button" className="badge-workspace-primary sm:ml-auto" onClick={() => enterEditor({ ...emptyDraft })}>新建勋章</button>
      </div>
      {section === 'series' ? <section className="badge-workspace-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="mt-1 text-lg font-bold">勋章系列</h2><p className="mt-1 text-xs font-bold text-slate-500">系列内部标识由系统自动生成；停用不会删除勋章或历史荣誉。</p></div><button type="button" onClick={() => setSeriesDraft({ name: '', description: '', sortOrder: 0, isEnabled: true, completionRewardBadgeId: null })} className="rounded-xl bg-brand-950 px-3 py-2 text-xs font-black text-white">新建系列</button></div>
         {seriesDraft ? <form onSubmit={saveSeries} className="mt-4 grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:grid-cols-[1.2fr_1fr_100px_1.4fr_auto_auto] sm:items-end"><label className="text-[11px] font-black text-slate-500">系列名称<input required value={seriesDraft.name} onChange={(event) => setSeriesDraft({ ...seriesDraft, name: event.target.value })} className="admin-badge-input" /></label><label className="text-[11px] font-black text-slate-500">简介<input value={seriesDraft.description} onChange={(event) => setSeriesDraft({ ...seriesDraft, description: event.target.value })} className="admin-badge-input" /></label><label className="text-[11px] font-black text-slate-500">排序<input type="number" value={seriesDraft.sortOrder} onChange={(event) => setSeriesDraft({ ...seriesDraft, sortOrder: Number(event.target.value) })} className="admin-badge-input" /></label><label className="text-[11px] font-black text-slate-500">系列完成奖励<select value={seriesDraft.completionRewardBadgeId || ''} onChange={(event) => setSeriesDraft({ ...seriesDraft, completionRewardBadgeId: event.target.value || null })} className="admin-badge-input"><option value="">不设置奖励</option>{badges.filter((badge) => badge.isEnabled && badge.grantType === 'AUTO' && (badge.id === seriesDraft.completionRewardBadgeId || !seriesDraft.id || badge.seriesId !== seriesDraft.id || !badge.tierGroupCode)).map((badge) => <option key={badge.id} value={badge.id}>{badge.name}</option>)}</select><span className="mt-1 block text-[10px] font-bold text-slate-400">奖励必须是启用的自动勋章。</span></label><label className="flex items-center gap-2 pb-2 text-[11px] font-black text-brand-950"><input type="checkbox" checked={seriesDraft.isEnabled} onChange={(event) => setSeriesDraft({ ...seriesDraft, isEnabled: event.target.checked })} />启用</label><div className="flex gap-2"><button type="submit" disabled={busy} className="rounded-xl bg-brand-950 px-3 py-2 text-xs font-black text-white">保存</button><button type="button" onClick={() => setSeriesDraft(null)} className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-black text-slate-600">取消</button></div></form> : null}
        {series.length ? <div className="mt-3 flex flex-wrap gap-2">{series.map((item) => <div key={item.id} className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900 text-xs font-black text-brand-950"><span>{item.name}</span><span className="text-slate-400">{item._count?.Badges ?? '—'} 枚</span><span className={item.isEnabled ? 'text-emerald-600' : 'text-slate-400'}>{item.isEnabled ? '启用' : '停用'}</span>{item.completionRewardBadgeId ? <span className="text-amber-700">有完成奖励</span> : null}<button type="button" onClick={() => setSeriesDraft({ id: item.id, name: item.name, description: item.description || '', sortOrder: item.sortOrder, isEnabled: item.isEnabled, completionRewardBadgeId: item.completionRewardBadgeId })} className="text-brand-700">编辑</button><button type="button" onClick={() => void deleteSeries(item)} className="text-red-600">删除</button></div>)}</div> : <p className="mt-3 text-xs font-bold text-slate-500">还没有系列；历史勋章可以继续保持未分类。</p>}
      </section> : null}

      {section !== 'series' ? <section className="badge-workspace-panel p-3 sm:p-4" aria-label="筛选勋章">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 grow text-xs font-semibold text-slate-600 dark:text-slate-300">搜索勋章<input aria-label="搜索勋章" disabled={!workspaceRestored} value={filters.query} onChange={(event) => changeFilters({ query: event.target.value })} placeholder="勋章名称或编号" className="admin-badge-input" /></label>
          <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters((current) => !current)} className="admin-badge-list-button">{showFilters ? '收起筛选' : '更多筛选'}</button>
          <button type="button" onClick={() => {changeFilters(EMPTY_BADGE_FILTERS);setCdMusicFilter('')}} className="admin-badge-list-button">重置</button>
          <div className="badge-workspace-switch" aria-label="切换视图">
            <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>卡片</button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>表格</button>
          </div>
        </div>
        <div className={`${showFilters ? 'grid' : 'hidden'} mt-3 gap-2.5 border-t border-slate-200 pt-3 sm:grid-cols-3 xl:grid-cols-5 dark:border-slate-700`}>
          <label className="text-xs font-semibold">启用状态<select value={filters.enabled} onChange={(event) => changeFilters({ enabled: event.target.value })} className="admin-badge-input"><option value="">任何状态</option><option value="true">启用</option><option value="false">停用</option></select></label>
          <label className="text-xs font-semibold">所属系列<select value={filters.seriesId} onChange={(event) => changeFilters({ seriesId: event.target.value })} className="admin-badge-input"><option value="">全部系列</option>{series.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="text-xs font-semibold">发放方式<select value={filters.grantType} onChange={(event) => changeFilters({ grantType: event.target.value })} className="admin-badge-input"><option value="">所有方式</option>{Object.entries(BADGE_GRANT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-semibold">勋章类型<select aria-label="勋章类型" value={filters.availability} onChange={(event) => changeFilters({ availability: event.target.value })} className="admin-badge-input"><option value="">全部类型</option><option value="PERMANENT">无活动期限</option><option value="LIMITED">限定</option><option value="UPCOMING">即将开放</option><option value="AVAILABLE">开放中</option><option value="ENDED">已结束</option></select></label>
          <label className="text-xs font-semibold">唱片音乐<select value={cdMusicFilter} disabled={!cdMusicRows} onChange={e=>{setCdMusicFilter(e.target.value);setPageNumber(1)}} className="admin-badge-input"><option value="">全部状态</option><option value="bound">已绑定</option><option value="unbound">未绑定</option><option value="ready">片段已生成</option><option value="disabled">已禁用</option><option value="unavailable">暂无试听</option></select></label>
          <label className="text-xs font-semibold">排序<select value={filters.order} onChange={(event) => changeFilters({ order: event.target.value as BadgeWorkspaceFilters['order'] })} className="admin-badge-input"><option value="sortOrder">展示顺序</option><option value="ownerCount">获得人数</option><option value="rate">获得率</option><option value="createdAt">最近创建</option></select></label>
          <label className="text-xs font-semibold">可见性<select value={filters.visibility} onChange={(event) => changeFilters({ visibility: event.target.value })} className="admin-badge-input"><option value="">全部</option>{Object.entries(BADGE_VISIBILITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-semibold">稀有度<select value={filters.rarity} onChange={(event) => changeFilters({ rarity: event.target.value })} className="admin-badge-input"><option value="">全部</option>{Object.entries(BADGE_RARITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-semibold">创建起日<input type="date" value={filters.createdFrom} onChange={(event) => changeFilters({ createdFrom: event.target.value })} className="admin-badge-input" /></label>
          <label className="text-xs font-semibold">创建止日<input type="date" value={filters.createdThrough} onChange={(event) => changeFilters({ createdThrough: event.target.value })} className="admin-badge-input" /></label>
          <fieldset className="grid grid-cols-2 gap-2"><legend className="text-xs font-semibold">获得人数</legend><input min="0" type="number" aria-label="最少获得人数" placeholder="最少" value={filters.minOwners} onChange={(event) => changeFilters({ minOwners: event.target.value })} className="admin-badge-input" /><input min="0" type="number" aria-label="最多获得人数" placeholder="最多" value={filters.maxOwners} onChange={(event) => changeFilters({ maxOwners: event.target.value })} className="admin-badge-input" /></fieldset>
        </div>
      </section> : null}

      </div>
      {draft ? <form onSubmit={saveDraft} className="badge-workspace-panel badge-editor relative">
        <div className="badge-editor-actions">
          <div className="min-w-0"><p className="text-xs text-slate-500 dark:text-slate-400">勋章设置</p><h2 id="badge-editor-heading" className="break-words text-lg font-bold">{draft.id ? '编辑勋章' : '新建勋章'}</h2></div>
          <div className="flex items-center gap-2">
            {draftDirty ? <span className="hidden text-xs text-slate-500 sm:inline dark:text-slate-400">未保存</span> : null}
            <button type="button" className="admin-badge-list-button" disabled={busy || uploading || gifBusy} onClick={() => leaveEditor()}>返回列表</button>
            <button type="submit" disabled={busy || uploading || gifBusy || Boolean(getAutoRuleError(draft))} className="badge-workspace-primary min-h-10 rounded-lg text-sm font-semibold">{busy ? '保存中…' : '保存勋章'}</button>
          </div>
        </div>
        <div className="badge-editor-grid">
          <aside className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">素材与实时预览</h3><div className="badge-workspace-switch" aria-label="预览背景">{([['checker', '透明'], ['light', '浅色'], ['dark', '深色']] as const).map(([value, label]) => <button type="button" key={value} aria-label={value === 'light' ? '浅色页面预览' : value === 'dark' ? '深色页面预览' : '透明背景预览'} aria-pressed={previewSurface === value} onClick={() => setPreviewSurface(value)}>{label}</button>)}</div></div>
            {gifArtworkEnabled && !draft.id && <NewBadgeGifSelection file={newGif?.file ?? null} disabled={busy || uploading}
              onSelect={file => setNewGif(file ? { file, badgeId: null } : null)} />}
            {gifArtworkEnabled && draft.id && <BadgeGifArtworkAdmin key={draft.id} badgeId={draft.id}
              initialFile={newGif?.badgeId === draft.id ? newGif.file : undefined} onBusyChange={setGifBusy} onApplied={iconUrl => {
              setDraft(current => current && current.id === draft.id ? { ...current, iconUrl, imageUrl: iconUrl } : current)
              setBadges(current => current.map(badge => badge.id === draft.id ? { ...badge, iconUrl } : badge))
            }} />}
            <div className={`badge-editor-stage surface-${previewSurface}`}>{draft.imageUrl || draft.iconUrl ? <><img src={draft.imageUrl || draft.iconUrl || ''} alt={draft.name || '勋章原图'} className="h-36 w-full object-contain" /><div className="flex flex-wrap items-center justify-center gap-4 pt-4">{([{size:'inline', label:'行内'},{size:'wall', label:'勋章墙'},{size:'detail', label:'详情'}] as const).map(({size,label}) => <div key={size} className="flex flex-col items-center justify-end gap-2"><BadgeImage badge={{ name: draft.name || '勋章预览', imageUrl: draft.imageUrl || draft.iconUrl, effectType: draft.effectType }} size={size} /><span className="text-xs">{label}</span></div>)}</div></> : <span className="text-sm">上传素材后预览</span>}</div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="admin-badge-list-button cursor-pointer focus-within:outline focus-within:outline-2">
                {draft.imageUrl || draft.iconUrl ? '更换 PNG / WebP' : '上传 PNG / WebP'}
                <input type="file" disabled={uploading || busy} accept="image/png,image/webp,.png,.webp" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadBadgeImage(file); event.target.value = '' }} />
              </label>
              {draft.imageUrl || draft.iconUrl ? <button type="button" onClick={() => { setShowMaterial(false); setDraft({ ...draft, imageUrl: null, iconUrl: null }) }} className="admin-badge-list-button">移除素材</button> : null}
              <span role="status" className="text-xs text-slate-500 dark:text-slate-400">{uploading ? '上传中…' : '支持透明素材，最大 2MB'}</span>
            </div>
            {draft.imageUrl || draft.iconUrl ? <div><button type="button" aria-expanded={showMaterial} className="admin-badge-list-button" onClick={() => setShowMaterial((value) => !value)}>{showMaterial ? '关闭展览馆材质预览' : '预览展览馆烫金材质'}</button>{showMaterial ? <div className="badge-editor-material mt-3"><MuseumMaterialPreview key={(draft.id || '') + (draft.iconUrl || '')} motionBadgeId={gifArtworkEnabled ? draft.id || undefined : undefined} adminMotion name={draft.name || '勋章预览'} imageUrl={draft.imageUrl || draft.iconUrl || ''} /></div> : null}</div> : null}
            {nicknamePreviewBadge ? <div className="badge-workspace-panel p-3"><p className="mb-2 text-xs font-semibold">佩戴时的昵称效果</p><div className={`badge-editor-nickname surface-${previewSurface}`}><UserDisplayName name="E院院友" badges={[nicknamePreviewBadge]} showBadgeIcon={false} /></div></div> : null}
          </aside>
          <div className="min-w-0">
              <div className="badge-workspace-panel mb-3 p-3 text-sm" aria-label="获得方式摘要"><strong className="text-xs">获得方式摘要</strong><p className="mt-1 break-words leading-5">{draft.acquisitionDescription || defaultAcquisitionDescription(draft) || '未设置自动获得规则。'}</p></div>
        <details open={formSections.basic} onToggle={(event) => { const open = event.currentTarget.open; setFormSections((current) => current.basic === open ? current : { ...current, basic: open }) }} className="mt-4 rounded-2xl border border-sky-100 bg-sky-50/60 p-3"><summary className="cursor-pointer list-none text-sm font-black text-brand-950">基础信息与收藏设置</summary><p className="mt-1 text-[11px] font-bold text-slate-500">系列、成长等级、限定时间和获取说明决定这枚勋章如何被收藏与展示。</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-xs font-black text-slate-500">勋章名称<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className="admin-badge-input" /></label>
           <label className="text-xs font-black text-slate-500">排序<input type="number" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} className="admin-badge-input" /></label>
           <div className="rounded-xl border border-amber-100 bg-amber-50/70 p-3 md:col-span-2">
             <label className="text-xs font-black text-slate-500">有效期<select value={draft.validityType} onChange={(event) => { const validityType = event.target.value as BadgeValidityType; setDraft({ ...draft, validityType, validityDays: validityType === 'DAYS' ? draft.validityDays || 1 : null }) }} className="admin-badge-input"><option value="PERMANENT">{BADGE_VALIDITY_TYPE_LABELS.PERMANENT}</option><option value="DAYS">{BADGE_VALIDITY_TYPE_LABELS.DAYS}</option></select></label>
             {draft.validityType === 'DAYS' ? <label className="mt-2 block text-xs font-black text-slate-500">有效天数<input type="number" min="1" step="1" value={draft.validityDays ?? ''} onChange={(event) => setDraft({ ...draft, validityDays: event.target.value === '' ? null : Number(event.target.value) })} className="admin-badge-input" placeholder="例如 30" /><span className="mt-1 block text-[11px] font-bold text-amber-800">从每次获得时间起按 24 小时计算；修改此设置不会改变已经发放的勋章。</span></label> : <p className="mt-2 text-[11px] font-bold text-slate-500">永久勋章不会自动失效；现有勋章默认永久有效。</p>}
           </div>
          <label className="text-xs font-black text-slate-500">勋章类型<select value={draft.badgeType} onChange={(event) => { const badgeType = event.target.value as BadgeDraft['badgeType']; setDraft({ ...draft, badgeType, seriesId: badgeType === 'STANDARD' ? null : draft.seriesId, series: badgeType === 'STANDARD' ? null : draft.series, tierEnabled: badgeType === 'STANDARD' ? false : draft.tierEnabled, tierLevel: badgeType === 'STANDARD' ? null : draft.tierLevel, legacyTier: false }) }} className="admin-badge-input"><option value="STANDARD">普通勋章</option><option value="SERIES">系列勋章</option></select></label>
          <label className="text-xs font-black text-slate-500">所属系列<div className="flex gap-2"><select value={draft.seriesId || ''} onChange={(event) => { const seriesId = event.target.value || null; setDraft({ ...draft, badgeType: seriesId || draft.tierEnabled ? 'SERIES' : 'STANDARD', seriesId, series: null, legacyTier: false }) }} className="admin-badge-input"><option value="">不加入系列</option>{series.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isEnabled ? '' : '（停用）'}</option>)}</select><button type="button" onClick={() => setSeriesDraft({ name: '', description: '', sortOrder: series.length * 10, isEnabled: true, completionRewardBadgeId: null })} className="shrink-0 rounded-xl bg-violet-100 px-3 text-xs font-black text-violet-800">新建系列</button></div></label>
          <div className="rounded-2xl border border-violet-100 bg-violet-50/70 p-3 md:col-span-2"><label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.tierEnabled} onChange={(event) => setDraft({ ...draft, badgeType: event.target.checked || draft.seriesId ? 'SERIES' : 'STANDARD', tierEnabled: event.target.checked, tierLevel: event.target.checked ? (draft.tierLevel || 1) : null })} />这是成长型分级勋章</label>{draft.legacyTier && !draft.seriesId ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">这是旧版成长勋章，系统会保留原有配置；如需迁移，请选择成长系列。</p> : null}{draft.tierEnabled ? <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-black text-slate-500">成长系列<select required={!draft.legacyTier} value={draft.seriesId || ''} onChange={(event) => setDraft({ ...draft, badgeType: 'SERIES', seriesId: event.target.value || null, series: null, legacyTier: false })} className="admin-badge-input"><option value="">请选择成长系列</option>{series.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isEnabled ? '' : '（停用）'}</option>)}</select></label><label className="text-xs font-black text-slate-500">等级 / 阶段<select value={draft.tierLevel || 1} onChange={(event) => setDraft({ ...draft, tierLevel: Number(event.target.value) })} className="admin-badge-input">{Array.from({ length: 99 }, (_, index) => index + 1).map((level) => <option key={level} value={level}>{level}级</option>)}</select></label></div> : <p className="mt-2 text-xs font-bold text-slate-500">普通勋章不参与成长等级；系统会保存为空。</p>}</div>
          <label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.limitedEnabled} onChange={(event) => setDraft({ ...draft, limitedEnabled: event.target.checked, availableFrom: event.target.checked ? draft.availableFrom : null, availableUntil: event.target.checked ? draft.availableUntil : null })} />限定时间（上海时间）</label>
          {draft.limitedEnabled ? <><label className="text-xs font-black text-slate-500">限定开始（上海时间）<input type="datetime-local" value={formatDateTimeInput(draft.availableFrom)} onChange={(event) => setDraft({ ...draft, availableFrom: event.target.value || null })} className="admin-badge-input" /></label><label className="text-xs font-black text-slate-500">限定结束（上海时间）<input type="datetime-local" value={formatDateTimeInput(draft.availableUntil)} onChange={(event) => setDraft({ ...draft, availableFrom: draft.availableFrom, availableUntil: event.target.value || null })} className="admin-badge-input" /></label></> : null}
          <label className="text-xs font-black text-slate-500 md:col-span-2">勋章简介<textarea value={draft.description || ''} onChange={(event) => setDraft({ ...draft, description: event.target.value })} className="admin-badge-input min-h-20" /></label>
          <label className="text-xs font-black text-slate-500 md:col-span-2">获取方式说明<textarea value={draft.acquisitionDescription || ''} onChange={(event) => { const value = event.target.value; const generated = defaultAcquisitionDescription(draft); setDraft({ ...draft, acquisitionDescription: value, acquisitionDescriptionCustomized: draft.grantType === 'AUTO' && !draft.legacyAuto ? value.trim() !== generated : false }) }} className="admin-badge-input min-h-20" /><span className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-400"><span>{draft.legacyAuto ? '旧业务事件徽章沿用现有获取逻辑' : draft.grantType === 'AUTO' ? (draft.acquisitionDescriptionCustomized ? '当前为自定义文案，修改规则时保留' : '规则变化时自动跟随默认文案') : '仅用于前台展示，不参与自动授予判断'}</span>{draft.grantType === 'AUTO' && !draft.legacyAuto && draft.acquisitionDescriptionCustomized ? <button type="button" onClick={() => setDraft({ ...draft, acquisitionDescription: defaultAcquisitionDescription(draft), acquisitionDescriptionCustomized: false })} className="font-black text-brand-700">恢复默认文案</button> : null}</span><span className="mt-2 block whitespace-pre-line text-[11px] font-black text-emerald-700">当前最终获取方式：{draft.resolvedAcquisitionDescription || draft.acquisitionDescription || '暂无自动获取规则'}</span></label>
          <div className="rounded-2xl border border-amber-100 bg-amber-50/70 p-3 md:col-span-2"><p className="text-xs font-black text-amber-800">展示效果</p><label className="mt-2 block text-xs font-black text-slate-500">闪光效果<select value={draft.effectType} onChange={(event) => setDraft({ ...draft, effectType: event.target.value as BadgeEffectType })} className="admin-badge-input">{Object.entries(BADGE_EFFECT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><p className="mt-2 text-[11px] font-bold text-slate-400">仅改变勋章的视觉表现，不影响授予条件；减少动态模式下会自动停止动画。</p></div>
        </div></details>
        <details open={formSections.rules} onToggle={(event) => { const open = event.currentTarget.open; setFormSections((current) => current.rules === open ? current : { ...current, rules: open }) }} className="mt-4 rounded-2xl border border-violet-100 bg-violet-50/60 p-3"><summary className="cursor-pointer list-none text-sm font-black text-brand-950">获取规则</summary><p className="mt-1 text-[11px] font-bold text-slate-500">MANUAL 只保留说明；EVENT 由生日、演唱会等业务事件处理；AUTO 才会显示结构化规则。</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-xs font-black text-slate-500">可见性<select value={draft.visibility} onChange={(event) => setDraft({ ...draft, visibility: event.target.value as BadgeVisibility })} className="admin-badge-input">{Object.entries(BADGE_VISIBILITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-black text-slate-500">稀有度<select value={draft.rarity} onChange={(event) => setDraft({ ...draft, rarity: event.target.value as BadgeRarity })} className="admin-badge-input">{Object.entries(BADGE_RARITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-black text-slate-500">发放类型<select value={draft.grantType} onChange={(event) => { const grantType = event.target.value as BadgeGrantType; setDraft((current) => { if (!current) return current; const next = { ...current, grantType, legacyAuto: grantType === 'AUTO' ? current.legacyAuto : false }; return grantType === 'AUTO' && !next.legacyAuto ? { ...next, acquisitionDescription: next.acquisitionDescriptionCustomized ? next.acquisitionDescription : defaultAcquisitionDescription(next), acquisitionDescriptionCustomized: next.acquisitionDescriptionCustomized && current.grantType === 'AUTO' } : next }) }} className="admin-badge-input">{Object.entries(BADGE_GRANT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {draft.grantType === 'AUTO' && draft.legacyAuto ? <div className="rounded-2xl border border-amber-100 bg-amber-50/80 p-4 md:col-span-2"><p className="text-sm font-black text-amber-900">这是旧业务自动徽章，当前没有结构化规则，生日等现有事件服务仍会继续管理它。</p><p className="mt-1 text-xs font-bold text-amber-800">如需改成按统计条件自动授予，请显式启用结构化规则；这不会撤销历史 UserBadge。</p><button type="button" onClick={() => setDraft({ ...draft, legacyAuto: false, acquisitionDescription: draft.acquisitionDescriptionCustomized ? draft.acquisitionDescription : defaultAcquisitionDescription({ ...draft, legacyAuto: false }) })} className="mt-3 rounded-xl bg-amber-900 px-3 py-2 text-xs font-black text-white">启用结构化规则</button></div> : null}
          {draft.grantType === 'AUTO' && draft.seriesCompletionRule ? <div className="rounded-2xl border border-amber-100 bg-amber-50/80 p-4 md:col-span-2"><p className="text-sm font-black text-amber-900">这是系列完成奖励勋章，结构化条件由“勋章系列”管理。</p><p className="mt-1 text-xs font-bold text-amber-800">当前规则：{BADGE_RULE_TYPE_LABELS.BADGE_SERIES_COMPLETE}。如需更换或解除奖励，请在上方系列设置中操作；不会自动撤销历史 UserBadge。</p><label className="mt-3 flex items-center gap-2 text-xs font-black text-amber-900"><input type="checkbox" checked={draft.ruleEnabled} onChange={(event) => setDraft({ ...draft, ruleEnabled: event.target.checked })} />启用系列奖励规则</label></div> : null}
          {draft.grantType === 'AUTO' && !draft.legacyAuto && !draft.seriesCompletionRule ? (
            <div className="rounded-2xl border border-violet-100 bg-violet-50/70 p-4 md:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-black text-brand-950">自动获得条件</p><p className="mt-1 text-xs font-bold text-slate-500">选择条件并填写中文参数，系统会按真实业务数据判断。</p></div><label className="flex items-center gap-2 text-xs font-black text-brand-950"><input type="checkbox" checked={draft.ruleEnabled} onChange={(event) => setDraft({ ...draft, ruleEnabled: event.target.checked })} />启用规则</label></div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
           <label className="text-xs font-black text-slate-500">获得规则<select value={draft.ruleType} onChange={(event) => { const ruleType = event.target.value as SupportedBadgeRuleType; setDraft((current) => { if (!current) return current; const isAspirin = ruleType === 'CLINIC_CONSULTATION_STREAK'; const next = { ...current, ruleType, targetId: '', targetLabel: '', checkinOnDates: ruleType === 'CHECKIN_ON_DATE' ? current.checkinOnDates : [], threshold: isAspirin ? ASPIRIN_DAILY_CONSULTATIONS
                    : ((BADGE_RULE_REGISTRY[ruleType] as { defaultThreshold?: number }).defaultThreshold ?? current.threshold), secondaryThreshold: isAspirin ? ASPIRIN_INITIAL_STREAK_DAYS : null, sustainedQualification: isAspirin, inactiveAfterDays: isAspirin ? ASPIRIN_INACTIVE_AFTER_DAYS : null, revokeAfterDays: isAspirin ? ASPIRIN_REVOKE_AFTER_DAYS : null, aspirinMinLength: isAspirin ? ASPIRIN_MIN_LENGTH : current.aspirinMinLength }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input">{RULE_GROUPS.map((group) => <optgroup key={group} label={group}>{BADGE_ADMIN_RULE_TYPES.filter((value) => BADGE_RULE_REGISTRY[value].group === group).map((value) => <option key={value} value={value}>{BADGE_RULE_TYPE_LABELS[value]}</option>)}</optgroup>)}</select></label>
                 {!isTargetRule(draft.ruleType) && !isBirthdayRule(draft.ruleType) && draft.ruleType !== 'BADGE_OWNERSHIP' && draft.ruleType !== 'CHECKIN_ON_DATE' ? <label className="text-xs font-black text-slate-500">需要达到<div className="flex items-center gap-2"><input type="number" min="1" max="1000000000" value={draft.threshold} onChange={(event) => { const threshold = Number(event.target.value); setDraft((current) => { if (!current) return current; const next = { ...current, threshold: Number.isFinite(threshold) ? threshold : 1 }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input" /><span className="text-sm font-black text-brand-950">{getRuleUnit(draft.ruleType)}</span></div></label> : null}
                  {draft.ruleType === 'CLINIC_CONSULTATION_STREAK' ? <div className="rounded-2xl border border-rose-100 bg-rose-50/80 p-4 sm:col-span-2"><p className="text-sm font-black text-brand-950">阿士匹灵连续问诊</p><p className="mt-1 text-xs font-bold leading-5 text-rose-800">只统计阿士匹灵门诊部的有效问诊；按上海时区每日不同其他用户的病例发布者去重，同一用户发布的多个病例当天仅计 1 次；自己发布的病例不计入；每条至少 21 字；广场、沙龙和活动回复不会计入。</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-black text-slate-500">统计模块<input readOnly value={ASPIRIN_CLINIC_MODULE} className="admin-badge-input bg-slate-100" /></label><label className="text-xs font-black text-slate-500">每日不同问诊数<input type="number" min="1" max="1000000000" value={draft.threshold} onChange={(event) => { const threshold = Number(event.target.value); setDraft((current) => { if (!current) return current; const next = { ...current, threshold: Number.isFinite(threshold) ? threshold : ASPIRIN_DAILY_CONSULTATIONS }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input" /></label><label className="text-xs font-black text-slate-500">最低有效字数<input type="number" min="1" max="1000000000" value={draft.aspirinMinLength} onChange={(event) => { const aspirinMinLength = Number(event.target.value); setDraft((current) => { if (!current) return current; const next = { ...current, aspirinMinLength: Number.isFinite(aspirinMinLength) ? aspirinMinLength : ASPIRIN_MIN_LENGTH }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input" /></label><label className="text-xs font-black text-slate-500">首次连续完成天数<input type="number" min="1" max="1000000000" value={draft.secondaryThreshold ?? ASPIRIN_INITIAL_STREAK_DAYS} onChange={(event) => { const secondaryThreshold = Number(event.target.value); setDraft((current) => { if (!current) return current; const next = { ...current, secondaryThreshold: Number.isFinite(secondaryThreshold) ? secondaryThreshold : ASPIRIN_INITIAL_STREAK_DAYS }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input" /></label></div><p className="mt-3 text-xs font-black leading-5 text-rose-800">当前摘要：{defaultAcquisitionDescription(draft)}</p></div> : null}
                  {draft.ruleType === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? <div className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:col-span-2 dark:border-slate-700">
                    <label className="text-xs font-black text-slate-500">指定领取金额（挂号费）
                      <input className="admin-badge-input" type="number" min={1} max={2147483647} value={draft.prescriptionAmount} onChange={(event) => {
                        const prescriptionAmount = Number(event.target.value)
                        setDraft((current) => {
                          if (!current) return current
                          const next = { ...current, prescriptionAmount }
                          return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) }
                        })
                      }} />
                    </label>
                    <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={draft.prescriptionHistory} onChange={(event) => setDraft({ ...draft, prescriptionHistory: event.target.checked })} />计入历史领取记录</label>
                    <p className="text-xs text-slate-500">只计算实际到账且金额完全匹配的处方。不勾选时，从保存该配置起累计。保存后可预览达标人数并运行历史补发。</p>
                  </div> : null}
                  {draft.ruleType === 'CHECKIN_ON_DATE' ? <div className="rounded-2xl border border-emerald-100 bg-emerald-50/80 p-4 sm:col-span-2"><p className="text-sm font-black text-brand-950">指定日期挂号</p><p className="mt-1 text-xs font-bold leading-5 text-emerald-800">用户在任一指定日期当天完成正常挂号后自动获得勋章。免费补签、付费补签和管理员补签不计入；新增规则不会自动扫描历史用户。</p><div className="mt-3 space-y-2">{draft.checkinOnDates.map((date, index) => <div key={`${index}-${date}`} className="flex items-end gap-2"><label className="min-w-0 flex-1 text-xs font-black text-slate-500">指定日期<input type="date" value={date} onChange={(event) => setDraft((current) => { if (!current) return current; const dates = [...current.checkinOnDates]; dates[index] = event.target.value; const next = { ...current, checkinOnDates: dates }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } })} className="admin-badge-input" /></label><button type="button" onClick={() => setDraft((current) => { if (!current) return current; const next = { ...current, checkinOnDates: current.checkinOnDates.filter((_item, itemIndex) => itemIndex !== index) }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } })} className="mb-0.5 min-h-10 shrink-0 px-3 text-xs font-black text-rose-700">删除</button></div>)}</div><button type="button" onClick={() => setDraft((current) => { if (!current) return current; const next = { ...current, checkinOnDates: [...current.checkinOnDates, ''] }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } })} className="mt-3 min-h-10 border border-emerald-300 px-3 text-xs font-black text-emerald-800">+ 添加日期</button><p className="mt-3 text-xs font-black text-emerald-800">{draft.checkinOnDates.length ? formatCheckinOnDateRuleDescription(normalizeCheckinOnDateRuleConfig({ dates: draft.checkinOnDates })) : '请至少添加一个日期'}</p></div> : null}
                  {isZodiacRule(draft.ruleType) ? <div className="rounded-2xl border border-amber-100 bg-amber-50/80 p-4 sm:col-span-2"><label className="text-xs font-black text-slate-500">所属星座<select value={draft.zodiac} onChange={(event) => { const zodiac = event.target.value as ZodiacSign; setDraft((current) => { if (!current) return current; const next = { ...current, zodiac }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input">{ZODIAC_SIGNS.map((zodiac) => <option key={zodiac} value={zodiac}>{ZODIAC_LABELS[zodiac]}</option>)}</select></label><p className="mt-2 text-sm font-black text-brand-950">生日属于{ZODIAC_LABELS[draft.zodiac]}</p><p className="mt-1 text-xs font-bold text-slate-600">{formatZodiacDateRange(draft.zodiac)}</p><p className="mt-2 text-xs font-bold leading-5 text-amber-800">用户当前生日属于{ZODIAC_LABELS[draft.zodiac]}时自动获得。数据口径：用户当前生日月日解析出的所属星座，与当前日期无关。</p></div> : null}
                  {isBirthdayTodayRule(draft.ruleType) ? <div className="rounded-2xl border border-rose-100 bg-rose-50/80 p-4 sm:col-span-2"><p className="text-sm font-black text-brand-950">生日当天自动获得</p><p className="mt-1 text-xs font-bold leading-5 text-rose-800">用户仅在自己的生日当天自动获得，不需要选择星座；2 月 29 日生日在非闰年不顺延到 2 月 28 日或 3 月 1 日。</p></div> : null}
                  {draft.ruleType === 'BADGE_OWNERSHIP' ? <div className="rounded-2xl border border-sky-100 bg-sky-50/70 p-4 sm:col-span-2">
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="min-w-52 flex-1 text-xs font-black text-slate-500">指定勋章（搜索名称或 badge code）<div className="mt-1 flex gap-2"><input value={ownershipSearch} onChange={(event) => setOwnershipSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void searchOwnershipBadges() } }} placeholder="搜索勋章名称或 code" className="admin-badge-input" /><button type="button" onClick={() => void searchOwnershipBadges()} disabled={ownershipLoading} className="shrink-0 rounded-xl bg-brand-950 px-4 text-xs font-black text-white disabled:opacity-50">{ownershipLoading ? '搜索中…' : '搜索'}</button></div></label>
                      <label className="min-w-44 text-xs font-black text-slate-500">满足条件<select value={draft.ownershipMatchMode} onChange={(event) => { const ownershipMatchMode = event.target.value as BadgeOwnershipMatchMode; setDraft((current) => { if (!current) return current; const next = { ...current, ownershipMatchMode }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input"><option value="ALL">全部拥有</option><option value="ANY">任意拥有</option><option value="AT_LEAST">至少拥有 N 个</option></select></label>
                      {draft.ownershipMatchMode === 'AT_LEAST' ? <label className="w-36 text-xs font-black text-slate-500">数量 N<input type="number" min="1" max={Math.max(1, draft.ownershipBadgeIds.length)} step="1" value={draft.ownershipMinimumCount} onChange={(event) => { const ownershipMinimumCount = Number(event.target.value); setDraft((current) => { if (!current) return current; const next = { ...current, ownershipMinimumCount: Number.isFinite(ownershipMinimumCount) ? ownershipMinimumCount : 1 }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } }) }} className="admin-badge-input" /></label> : null}
                    </div>
                    <div className="mt-3 max-h-52 space-y-1 overflow-auto">{ownershipOptions.filter((option) => option.id !== draft.id && (!ownershipSearch.trim() || option.name.toLowerCase().includes(ownershipSearch.trim().toLowerCase()) || option.code.toLowerCase().includes(ownershipSearch.trim().toLowerCase()))).map((option) => { const selected = draft.ownershipBadgeIds.includes(option.id); return <button type="button" key={option.id} onClick={() => setDraft((current) => { if (!current || option.id === current.id) return current; const ownershipBadgeIds = selected ? current.ownershipBadgeIds.filter((id) => id !== option.id) : [...current.ownershipBadgeIds, option.id]; const ownershipBadgeNames = selected ? current.ownershipBadgeNames.filter((_name, index) => current.ownershipBadgeIds[index] !== option.id) : [...current.ownershipBadgeNames, option.name]; const next = { ...current, ownershipBadgeIds, ownershipBadgeNames }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } })} className={`flex w-full items-center gap-2 border px-3 py-2 text-left text-xs font-bold ${selected ? 'border-brand-950 bg-brand-950 text-white' : 'border-sky-100 bg-white text-brand-950'}`}><span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden bg-slate-50">{option.iconUrl ? <img src={option.iconUrl} alt="" className="h-full w-full object-contain" /> : '🏅'}</span><span className="min-w-0 flex-1"><strong className="block truncate">{option.name}</strong><code className={`block truncate text-[10px] ${selected ? 'text-sky-100' : 'text-slate-400'}`}>{option.code}</code><span className={`block text-[10px] ${selected ? 'text-sky-100' : 'text-amber-700'}`}>{BADGE_RARITY_LABELS[option.rarity]}</span></span><span>{selected ? '✓ 已选择' : '选择'}</span></button> })}</div>
                    {selectedOwnershipOptions.length ? <div className="mt-3 space-y-1"><p className="text-xs font-black text-brand-950">已选择（{selectedOwnershipOptions.length}）</p>{selectedOwnershipOptions.map((option) => <div key={option.id} className="flex items-center gap-2 border border-emerald-100 bg-white px-3 py-2 text-xs"><span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden bg-slate-50">{option.iconUrl ? <img src={option.iconUrl} alt="" className="h-full w-full object-contain" /> : '🏅'}</span><span className="min-w-0 flex-1"><strong className="block truncate text-brand-950">{option.name}</strong><code className="block truncate text-[10px] text-slate-400">{option.code || option.id}</code><span className="text-[10px] font-black text-amber-700">{BADGE_RARITY_LABELS[option.rarity]}</span></span><button type="button" onClick={() => setDraft((current) => { if (!current) return current; const index = current.ownershipBadgeIds.indexOf(option.id); const next = { ...current, ownershipBadgeIds: current.ownershipBadgeIds.filter((id) => id !== option.id), ownershipBadgeNames: current.ownershipBadgeNames.filter((_name, nameIndex) => nameIndex !== index) }; return next.acquisitionDescriptionCustomized ? next : { ...next, acquisitionDescription: defaultAcquisitionDescription(next) } })} className="font-black text-red-600">移除</button></div>)}</div> : <p className="mt-3 text-xs font-black text-red-600">请至少选择一枚前置勋章；当前正在编辑的勋章不可选择。</p>}
                    <p className="mt-2 text-xs font-bold text-violet-700">全部拥有：全部前置勋章有效时获得；任意拥有：其中一枚有效时获得；至少拥有 N 个：按当前有效拥有数量判断。已过期或已收回的勋章不计入。</p>
                  </div> : null}
                  {draft.ruleType === 'CONCERT_SHOW_ATTENDED' ? <div className="sm:col-span-2"><label className="text-xs font-black text-slate-500">选择演唱会<div className="mt-1 flex gap-2"><input value={concertSearch} onChange={(event) => setConcertSearch(event.target.value)} placeholder="搜索巡演、城市、场次或日期" className="admin-badge-input" /><button type="button" onClick={() => void searchConcertOptions()} className="shrink-0 rounded-xl bg-brand-950 px-4 text-xs font-black text-white">搜索</button></div></label><div className="mt-2 max-h-48 space-y-1 overflow-auto">{concertOptions.map((concert) => { const label = `${concert.MusicTour.name} · ${concert.city} · ${new Date(concert.concertDate).toLocaleDateString('zh-CN')}`; return <button key={concert.id} type="button" onClick={() => setDraft((current) => current ? { ...current, targetId: concert.id, targetLabel: label, acquisitionDescription: current.acquisitionDescriptionCustomized ? current.acquisitionDescription : `观看「${label}」后获得` } : current)} className={`block w-full rounded-xl px-3 py-2 text-left text-xs font-bold ${draft.targetId === concert.id ? 'bg-brand-950 text-white' : 'bg-white text-brand-950'}`}>{label}</button> })}</div>{draft.targetId ? <p className="mt-2 text-xs font-black text-emerald-700">已选择：{draft.targetLabel || '当前已保存演唱会'}</p> : null}</div> : null}
                {draft.ruleType === 'CONCERT_TOUR_ATTENDED' ? <label className="text-xs font-black text-slate-500 sm:col-span-2">选择巡演<select required value={draft.targetId} onChange={(event) => { const selected = tourOptions.find((tour) => tour.id === event.target.value); setDraft((current) => current ? { ...current, targetId: event.target.value, targetLabel: selected?.name || '', acquisitionDescription: current.acquisitionDescriptionCustomized ? current.acquisitionDescription : selected ? `观看「${selected.name}」巡演任意一场后获得` : '' } : current) }} className="admin-badge-input"><option value="">请选择巡演</option>{tourOptions.map((tour) => <option key={tour.id} value={tour.id}>{tour.name}</option>)}</select></label> : null}
                {draft.ruleType === 'ACTIVITY_PARTICIPATION' ? <label className="text-xs font-black text-slate-500 sm:col-span-2">选择活动<select required value={draft.targetId} onChange={(event) => { const selected = activityOptions.find((activity) => activity.id === event.target.value); setDraft((current) => current ? { ...current, targetId: event.target.value, targetLabel: selected?.title || '', acquisitionDescription: current.acquisitionDescriptionCustomized ? current.acquisitionDescription : selected ? `参加「${selected.title}」后获得` : '' } : current) }} className="admin-badge-input"><option value="">请选择活动</option>{activityOptions.map((activity) => <option key={activity.id} value={activity.id}>{activity.title} · {activity.status === 'PUBLISHED' ? '已发布' : activity.status === 'DRAFT' ? '草稿' : '已取消'} · {activity.startsAt ? new Date(activity.startsAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未设置开始时间'}</option>)}</select>{draft.targetId ? <span className="mt-1 block text-[11px] font-black text-emerald-700">已选择：{draft.targetLabel || '当前已保存活动'}；无核销要求的活动在结束后由有效报名计入；人工 / 二维码活动仅真实现场核销计入，活动结束自动核销不计入。</span> : null}</label> : null}
              </div>
              <p className="mt-2 text-xs font-bold text-violet-700">数据口径：{BADGE_RULE_TYPE_DESCRIPTIONS[draft.ruleType]}</p>
              <label className="sm:col-span-2"><span className="text-xs font-black text-slate-500">资格保持方式</span><select value={draft.retentionPolicy ?? ''} onChange={(event) => setDraft({ ...draft, retentionPolicy: (event.target.value || null) as BadgeRetentionPolicyValue | null })} className="admin-badge-input"><option value="">默认（{BADGE_RETENTION_POLICY_LABELS[getDefaultBadgeRetentionPolicy(draft.ruleType)]}）</option><option value="PERMANENT_AFTER_GRANT">达成后永久保留</option><option value="RETAIN_WHILE_ELIGIBLE" disabled={!supportsBadgeRetentionPolicy(draft.ruleType)}>持续满足条件才保留（条件失效自动回收，重新满足自动恢复）</option></select><span className="mt-1 block text-[10px] font-bold leading-4 text-slate-400">{supportsBadgeRetentionPolicy(draft.ruleType) ? BADGE_RETENTION_POLICY_DESCRIPTIONS.RETAIN_WHILE_ELIGIBLE + '回收只针对自动获取来源；管理员发放、活动奖励等其他来源仍保留勋章，不会全量删除。' : '该规则类型无法从现有业务数据重算资格，不能选择“持续满足条件才保留”；其余规则类型默认达成后永久保留，行为与旧版一致。'}</span></label>
              <div className="rounded-2xl border border-amber-100 bg-amber-50/80 p-4 sm:col-span-2"><label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.sustainedQualification} onChange={(event) => setDraft({ ...draft, sustainedQualification: event.target.checked, inactiveAfterDays: event.target.checked ? draft.inactiveAfterDays || ASPIRIN_INACTIVE_AFTER_DAYS : null, revokeAfterDays: event.target.checked ? draft.revokeAfterDays || ASPIRIN_REVOKE_AFTER_DAYS : null })} />获得后需要持续满足条件</label><p className="mt-1 text-xs font-bold leading-5 text-amber-800">开启后，勋章会在持续条件失效时先暂时失效并灰化，超过自动收回天数后正式收回；默认关闭不会改变其他勋章行为。</p>{draft.sustainedQualification ? <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-black text-slate-500">未完成超过（天）→ 暂时失效<input type="number" min="1" step="1" value={draft.inactiveAfterDays ?? ''} onChange={(event) => setDraft({ ...draft, inactiveAfterDays: event.target.value === '' ? null : Number(event.target.value) })} className="admin-badge-input" /></label><label className="text-xs font-black text-slate-500">未完成超过（天）→ 自动收回<input type="number" min="1" step="1" value={draft.revokeAfterDays ?? ''} onChange={(event) => setDraft({ ...draft, revokeAfterDays: event.target.value === '' ? null : Number(event.target.value) })} className="admin-badge-input" /></label></div> : null}</div>
            </div>
          ) : null}
          <div className="md:col-span-2"><BadgeSerialConfig key={draft.id || 'new'} badgeId={draft.id} /></div>
          <div className="md:col-span-2"><BadgeCdMusicConfig key={draft.id || 'new'} badgeId={draft.id} /></div>
          {draft.grantType === 'AUTO' && !draft.legacyAuto ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-100 bg-white p-3 md:col-span-2"><div><p className="text-xs font-black text-violet-800">规则操作</p><p className="mt-1 text-[11px] font-bold text-slate-500">预览只读；补发只处理符合条件且尚未拥有的用户，且需要先保存。限定勋章只按可证明的限定期数据扫描。</p>{getAutoRuleError(draft) ? <p className="mt-1 text-xs font-black text-red-600">{getAutoRuleError(draft)}</p> : null}{savedDraftBackfill ? <p className="mt-1 text-[11px] font-bold text-slate-500">{savedDraftBackfill.reason}</p> : null}</div><div className="flex flex-wrap gap-2"><button type="button" aria-label="预览已保存规则" title="预览已保存规则" disabled={busy || !draft.id || Boolean(getAutoRuleError(draft))} onClick={previewSavedDraft} className="admin-badge-list-button disabled:opacity-50">{draft.id ? '预览达标用户' : '保存后预览'}</button><button type="button" disabled={busy || !draft.id || !draft.ruleEnabled || Boolean(getAutoRuleError(draft)) || !savedDraftBackfill || savedDraftBackfill.disabled} onClick={backfillSavedDraft} className="admin-badge-list-button disabled:opacity-50">{draft.id ? savedDraftBackfill?.label || '暂不可扫描' : '保存后扫描'}</button></div></div> : null}
        </div></details>
        <details open={formSections.display} onToggle={(event) => { const open = event.currentTarget.open; setFormSections((current) => current.display === open ? current : { ...current, display: open }) }} className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3"><summary className="cursor-pointer list-none text-sm font-black text-brand-950">展示设置与状态</summary><p className="mt-1 text-[11px] font-bold text-slate-500">勋章动画、昵称闪光、PNG、可佩戴和启用状态只影响展示与可用性，不改变历史获得记录。</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-amber-100 bg-white/75 p-3 md:col-span-2"><label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.nicknameEffect !== 'NONE'} onChange={(event) => setDraft({ ...draft, nicknameEffect: event.target.checked ? 'COLOR' : 'NONE', nicknameColor: event.target.checked ? draft.nicknameColor || BADGE_NICKNAME_SHINE_FALLBACK : '' })} />昵称闪光</label><p className="mt-1 text-[11px] font-bold text-slate-500">仅在闪光带经过时显示，不会改变昵称原本颜色。</p></div>
          {draft.nicknameEffect !== 'NONE' ? <label className="text-xs font-black text-slate-500">昵称闪光颜色<input type="color" value={draft.nicknameColor || BADGE_NICKNAME_SHINE_FALLBACK} onChange={(event) => setDraft({ ...draft, nicknameColor: event.target.value })} className="mt-1 h-10 w-full rounded-xl border border-sky-200 p-1" /></label> : null}
          <label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.isWearable} onChange={(event) => setDraft({ ...draft, isWearable: event.target.checked })} />允许用户佩戴</label>
          <label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.isEnabled} onChange={(event) => setDraft({ ...draft, isEnabled: event.target.checked })} />启用勋章</label>
          <label className="flex items-center gap-2 text-sm font-black text-brand-950 md:col-span-2"><input type="checkbox" checked={draft.salonAssignable} onChange={(event) => setDraft({ ...draft, salonAssignable: event.target.checked })} />允许在沙龙派发</label>
          <label className="flex items-center gap-2 text-sm font-black text-brand-950"><input type="checkbox" checked={draft.countsTowardSeriesCompletion} onChange={(event) => setDraft({ ...draft, countsTowardSeriesCompletion: event.target.checked })} />计入系列完成度</label>
          <label className="flex items-center gap-2 text-sm font-black text-brand-950 md:col-span-2"><input type="checkbox" checked={draft.announceOnGrant} onChange={(event) => setDraft({ ...draft, announceOnGrant: event.target.checked })} />获得时发布好友动态 <span className="text-xs font-bold text-slate-400">SECRET 不会自动广播</span></label>
        </div></details>
        </div></div>
      </form> : null}

      {!draft && section === 'rules' ? ruleTools : null}
      {!draft && section !== 'series' ? <section aria-label={section === 'history' ? '发放记录勋章列表' : '勋章列表'} className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1"><h2 className="text-base font-bold">{section === 'rules' ? '自动获得规则' : section === 'history' ? '按勋章查看发放记录' : '勋章列表'}</h2><span className="text-sm text-slate-500 dark:text-slate-400">{visibleBadges.length} 枚</span></div>

        {view === 'table' && section === 'inventory' ? <div className="badge-workspace-panel flex flex-wrap items-end gap-2 p-3" aria-label="批量管理">
          <label className="flex min-h-9 items-center gap-2 text-xs"><input type="checkbox" checked={rows.length > 0 && rows.every((badge) => selectedBadges.includes(badge.id))} disabled={busy || !rows.length} onChange={(event) => { const checked = event.target.checked; setSelectedBadges((previous) => checked ? [...new Set([...previous, ...rows.map((badge) => badge.id)])] : previous.filter((id) => !rows.some((badge) => badge.id === id))) }} />本页全选</label>
          <span className="px-1 pb-2 text-xs tabular-nums">已选 {selectedBadges.length} 枚</span>
          <button type="button" disabled={busy || !selectedBadges.length} onClick={() => void applyBadgeBatch('enable')} className="admin-badge-list-button">批量启用</button>
          <button type="button" disabled={busy || !selectedBadges.length} onClick={() => void applyBadgeBatch('disable')} className="admin-badge-list-button">批量停用</button>
          <label className="text-xs">目标系列<select disabled={busy} value={batchSeriesId} onChange={(event) => setBatchSeriesId(event.target.value)} className="admin-badge-input"><option value="">无系列</option>{series.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <button type="button" disabled={busy || !selectedBadges.length} onClick={() => void applyBadgeBatch('series')} className="admin-badge-list-button">调整系列</button>
          <label className="text-xs">起始顺序<input disabled={busy} className="admin-badge-input w-24" type="number" step="1" min="0" value={firstSort} onChange={(event) => setFirstSort(event.target.value)} /></label>
          <button type="button" disabled={busy || !selectedBadges.length} onClick={() => void applyBadgeBatch('sort')} className="admin-badge-list-button">应用排序</button>
        </div> : null}
        <div className="badge-compact-grid-wrap">
        {rows.length ? <div className={view === 'cards' ? 'badge-compact-grid' : 'badge-workspace-panel divide-y divide-slate-200 dark:divide-slate-700'} role={view === 'table' ? 'table' : undefined}>
          {view === 'table' ? <div role="row" className="badge-workspace-table-row badge-workspace-table-head"><span role="columnheader">勋章 / 编号</span><span role="columnheader">系列 / 类型 / 发放</span><span role="columnheader">获得条件</span><span role="columnheader">获得人数</span><span role="columnheader">状态 / 顺序</span><span role="columnheader">操作</span></div> : null}
          {rows.map((badge) => {
            const backfill = getBackfillUiState(badge)
            const condition = badge.resolvedAcquisitionDescription || badge.acquisitionDescription || (badge.rule ? formatRuleSummary(badge.rule) : '未设置获得说明')
            const isTable = view === 'table'
            const cell = isTable ? 'cell' : undefined
            const status = <span className={`badge-workspace-status ${badge.isEnabled ? 'is-active' : ''}`}>{badge.isEnabled ? '启用' : '停用'}</span>
            const owners = <button type="button" onClick={() => void loadOwners(badge)} className="badge-owner-count rounded py-1 text-xs font-semibold tabular-nums text-blue-700 hover:underline dark:text-blue-300" aria-label={`查看 ${badge.name} 的获得记录，${badge.ownerCount} 人`}>获得 {badge.ownerCount.toLocaleString('zh-CN')} 人</button>
            return <article key={badge.id} role={isTable ? 'row' : undefined} className={isTable ? 'badge-workspace-table-row' : 'badge-workspace-panel badge-compact-card'}>
              <div className="flex min-w-0 items-center gap-3" role={cell}>
                {isTable && section === 'inventory' ? <input type="checkbox" disabled={busy} aria-label={`选择 ${badge.name}`} checked={selectedBadges.includes(badge.id)} onChange={(event) => { const checked = event.target.checked; setSelectedBadges((previous) => checked ? [...previous, badge.id] : previous.filter((id) => id !== badge.id)) }} /> : null}
                <div className="badge-workspace-art">{badge.iconUrl ? <img src={badge.iconUrl} alt="" loading="lazy" decoding="async" className="h-12 w-12 object-contain" /> : <span aria-hidden="true">—</span>}</div>
                <div className="min-w-0"><h3 className="break-words text-sm font-bold">{badge.name}</h3>{cdMusicRows?.[badge.id]&&<p className="truncate text-xs text-slate-500" title={cdMusicRows[badge.id].title}>{cdMusicRows[badge.id].title} · {({ready:'片段已生成',disabled:'试听已禁用',unavailable:'暂无试听'} as Record<string,string>)[cdMusicRows[badge.id].status]}</p>}{isTable ? <p className="break-all text-xs text-slate-500 dark:text-slate-400">{badge.code}</p> : owners}</div>{isTable ? null : status}
              </div>
              {isTable ? <>
              <div className="min-w-0 text-xs text-slate-600 dark:text-slate-300" role={cell}><p>{badge.series?.name || '未分系列'}</p><p>{isLimitedBadge(badge) ? '限定勋章' : '普通勋章'} · {BADGE_GRANT_TYPE_LABELS[badge.grantType]}</p></div>
              <p role={cell} aria-label={`获得方式：${condition}`} title={condition} className="line-clamp-2 min-w-0 break-words text-xs leading-5 text-slate-600 dark:text-slate-300">{condition}</p>
              <div role={cell}>{owners}</div>
              <div role={cell} className="flex flex-wrap items-center gap-2 text-xs">{status}<span className="text-slate-500 dark:text-slate-400">顺序 {badge.sortOrder}</span></div>
              </> : null}
              <div className="badge-compact-actions" role={cell}>
                <button type="button" disabled={busy} onClick={() => { if (section === 'history') { void loadOwners(badge); return }; enterEditor(toDraft(badge)) }} className="admin-badge-list-button">{section === 'history' ? '查看记录' : '编辑'}</button>
                  <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => { void toggleBadge(badge) }}>{badge.isEnabled ? '停用' : '启用'}</button>
                  {badge.grantType === 'AUTO' && badge.rule ? <><button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => { void previewBadgeRule(badge) }}>预览达标</button><button type="button" className="admin-badge-list-button" disabled={busy || !badge.rule.isEnabled || backfill.disabled} title={backfill.reason} onClick={() => { void backfillBadge(badge) }}>{backfill.label}</button></> : null}
                  {isRevokePreviewBadge(badge) ? <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => { openRevokePreview(badge) }}>收回预览</button> : null}
                  <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => { resetGrantCandidate(); setGrantBadgeTarget(badge); setGrantUserId(''); setGrantReason(''); setGrantConfirmed(false); setGrantUserStatus(null) }}>{badge.availableFrom || badge.availableUntil ? '手动补发' : '发放'}</button>
                  <button type="button" className="admin-badge-list-button" onClick={() => { void loadOwners(badge) }}>获得用户</button>
                  <button type="button" className="admin-badge-list-button danger" disabled={busy} onClick={() => { void deleteBadge(badge) }}>删除</button>
              </div>
            </article>
          })}
        </div> : <div className="badge-workspace-panel p-9 text-center text-sm text-slate-500 dark:text-slate-400"><p>没有符合条件的勋章。</p><button type="button" onClick={() => {changeFilters(EMPTY_BADGE_FILTERS);setCdMusicFilter('')}} className="mt-2 text-blue-700 dark:text-blue-300">清除筛选</button></div>}
        </div>
        <nav className="badge-compact-pagination" aria-label="勋章分页">
          <span className="text-sm tabular-nums">共 {visibleBadges.length} 枚{rows.length ? ` · 当前 ${first}–${last} 枚` : ''}</span>
          <label className="badge-page-size flex items-center gap-2 text-sm">每页
            <select value={pageSize} className="admin-badge-input" onChange={(event) => {
              const size = parseBadgeWorkspacePageSize(event.target.value)
              setPageSize(size)
              setPageNumber(1)
              try { localStorage.setItem(pageSizeKey, String(size)) } catch { /* Optional preference only. */ }
            }}>
              <option value={50}>50 枚</option><option value={60}>60 枚</option><option value={120}>120 枚</option><option value="all">全部</option>
            </select>
          </label>
          {pageSize !== 'all' && pageCount > 1 ? <div className="badge-compact-actions">
            <button type="button" disabled={page <= 1} onClick={() => setPageNumber(page - 1)} className="admin-badge-list-button">上一页</button>
            {pageLinks.map((number, index) => <span key={number} className="flex items-center gap-1">
              {index > 0 && number > pageLinks[index - 1] + 1 ? <span aria-hidden="true">…</span> : null}
              <button type="button" aria-label={`第 ${number} 页`} aria-current={number === page ? 'page' : undefined} onClick={() => setPageNumber(number)} className="admin-badge-list-button">{number}</button>
            </span>)}
            <button type="button" disabled={page >= pageCount} onClick={() => setPageNumber(page + 1)} className="admin-badge-list-button">下一页</button>
          </div> : null}
        </nav>
      </section> : null}

      {preview ? <div className="badge-detail-backdrop" role="presentation" onMouseDown={() => setPreview(null)}><section className="badge-admin-dialog max-w-md" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}><button type="button" onClick={() => setPreview(null)} className="float-right text-2xl text-slate-500" aria-label="关闭">×</button><h2 className="text-xl font-black text-brand-950">「{preview.name}」达标预览</h2><p className="mt-2 text-xs font-bold leading-5 text-slate-500">只读计算，不会授予勋章。规则修改也不会撤销已经获得的历史荣誉。</p>{preview.rule ? <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs font-black leading-5 text-amber-900">规则：{formatRuleSummary(preview.rule, preview.rule.ruleType === 'BIRTHDAY_ZODIAC' ? 'ADMIN_BACKFILL' : 'AUTO')}。</p> : null}{preview.rule?.ruleType === 'BIRTHDAY_ZODIAC' ? <p className="mt-2 rounded-xl bg-violet-50 p-3 text-xs font-bold leading-5 text-violet-800">自动发放预览要求：生日属于指定星座，且当前处于该星座周期；已合法获得的永久勋章按保留策略处理。</p> : null}{previewData ? <div className="mt-4 grid grid-cols-3 gap-2 text-center"><div className="rounded-xl bg-violet-50 p-3"><strong className="block text-xl font-black text-violet-800">{previewData.eligibleCount}</strong><span className="text-[11px] font-bold text-slate-500">符合条件</span></div><div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-xl font-black text-emerald-800">{previewData.ownedCount}</strong><span className="text-[11px] font-bold text-slate-500">已获得</span></div><div className="rounded-xl bg-amber-50 p-3"><strong className="block text-xl font-black text-amber-800">{previewData.pendingCount}</strong><span className="text-[11px] font-bold text-slate-500">待补发</span></div></div> : <p className="mt-5 text-sm font-bold text-slate-500">正在聚合统计…</p>}{previewData ? <><p className="mt-3 text-center text-xs font-black text-slate-500">当前状态：{previewData.availability === 'PERMANENT' ? '永久可获得' : previewData.availability === 'AVAILABLE' ? '限定开放中' : previewData.availability === 'UPCOMING' ? '尚未开放' : '已绝版'}</p>{previewData.historical?.message ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs font-bold leading-5 text-amber-800">{previewData.historical.message}；如需补发，请使用“手动补发”并填写原因。</p> : previewData.historical?.mode === 'HISTORICAL_WINDOW' ? <p className="mt-2 rounded-xl bg-violet-50 p-3 text-xs font-bold leading-5 text-violet-800">本次预览按限定期历史数据计算：{previewData.historical.basis}。</p> : null}</> : null}{previewData && preview.rule?.ruleType === 'BIRTHDAY_ZODIAC' ? <div className="mt-4 space-y-2"><p className="text-xs font-black text-slate-600">候选状态：可补发 {previewData.regrantableCount || 0} 人；正常撤回/未知原因跳过 {previewData.blockedByRevokeCount || 0} 人</p>{previewData.pendingUsers?.length ? <div className="max-h-48 space-y-1 overflow-auto rounded-xl border border-violet-100 bg-violet-50/50 p-2">{previewData.pendingUsers.map((candidate) => <div key={candidate.userId} className="flex items-center justify-between gap-2 rounded-lg bg-white px-2 py-1.5 text-xs"><span className="min-w-0 truncate font-black text-brand-950">{candidate.displayName} · UID {candidate.uid}<span className="ml-1 font-bold text-slate-500">{candidate.birthday || '生日未设置'} · {candidate.zodiac ? (ZODIAC_LABELS[candidate.zodiac] || candidate.zodiac) : '星座未知'}</span></span><span className={`shrink-0 font-black ${candidate.status === 'INCIDENT_REGRANT' ? 'text-rose-700' : 'text-emerald-700'}`}>{candidate.status === 'INCIDENT_REGRANT' ? `事故撤回 · ${BADGE_REVOKE_REASON_LABELS.INCIDENT_INVALID_ZODIAC_PERIOD_GRANT}` : '可补发'}</span></div>)}</div> : <p className="rounded-xl bg-slate-50 p-3 text-xs font-bold text-slate-500">当前没有可补发候选。</p>}</div> : null}</section></div> : null}
      {revokePreview ? (
        <div className="badge-detail-backdrop" role="presentation" onMouseDown={() => { setRevokePreview(null); setRevokePreviewData(null); setRevokeExecution(null) }}>
          <section className="badge-admin-dialog max-w-5xl" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => { setRevokePreview(null); setRevokePreviewData(null); setRevokeExecution(null) }} className="float-right text-2xl text-slate-500" aria-label="关闭">×</button>
            <div className="flex items-center gap-3">
              {revokePreview.iconUrl ? <BadgeImage badge={{ name: revokePreview.name, imageUrl: revokePreview.iconUrl, effectType: revokePreview.effectType }} size="inline" /> : <span className="text-3xl">🏅</span>}
              <div>
                <h2 className="text-xl font-black text-brand-950">「{revokePreview.name}」收回预览</h2>
                <p className="mt-1 text-xs font-bold text-slate-500">只读计算，不会收回勋章、发送通知或写入审计；确认执行后仍会按当前数据再次校验。</p>
              </div>
            </div>
            {revokePreviewData ? <>
              <p className="mt-3 rounded-xl bg-violet-50 p-3 text-xs font-black leading-5 text-violet-900">当前规则：{revokePreviewData.rule.description || formatRuleSummary(revokePreview.rule)} · 保留策略：{retentionPolicyLabel(revokePreviewData.rule.retentionPolicy)}</p>
              <div className="mt-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                <div className="rounded-xl bg-sky-50 p-3"><strong className="block text-xl font-black text-sky-800">{revokePreviewData.currentOwnersCount}</strong><span className="text-[11px] font-bold text-slate-500">当前有效持有</span></div>
                <div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-xl font-black text-emerald-800">{revokePreviewData.stillEligibleCount}</strong><span className="text-[11px] font-bold text-slate-500">仍符合规则</span></div>
                <div className="rounded-xl bg-rose-50 p-3"><strong className="block text-xl font-black text-rose-800">{revokePreviewData.pendingRevokeCount}</strong><span className="text-[11px] font-bold text-slate-500">待收回</span></div>
                <div className="rounded-xl bg-amber-50 p-3"><strong className="block text-xl font-black text-amber-800">{revokePreviewData.retainedIneligibleCount}</strong><span className="text-[11px] font-bold text-slate-500">资格失效但保留</span></div>
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-2">
                <label className="min-w-48 flex-1 text-xs font-black text-slate-500">搜索用户<input value={revokePreviewQuery} onChange={(event) => setRevokePreviewQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); searchRevokePreview() } }} placeholder="昵称 / UID / 用户 ID / 生日" className="mt-1 min-h-10 w-full rounded-xl border border-sky-200 px-3 text-sm font-bold text-brand-950" /></label>
                <label className="text-xs font-black text-slate-500">筛选<select value={revokePreviewFilter} onChange={(event) => applyRevokePreviewFilter(event.target.value as BadgeRevokePreviewStatus)} className="mt-1 min-h-10 rounded-xl border border-sky-200 px-3 text-sm font-bold text-brand-950">{(['ALL', 'PENDING_REVOKE', 'STILL_ELIGIBLE', 'RETAINED_INELIGIBLE'] as BadgeRevokePreviewStatus[]).map((status) => <option key={status} value={status}>{revokePreviewStatusLabel(status)}</option>)}</select></label>
                <button type="button" onClick={searchRevokePreview} disabled={revokePreviewLoading} className="admin-badge-list-button disabled:opacity-50">搜索</button>
                <button type="button" onClick={refreshRevokePreview} disabled={revokePreviewLoading} className="admin-badge-list-button disabled:opacity-50">刷新</button>
              </div>
              <p className="mt-2 text-[11px] font-bold text-slate-400">当前显示：{revokePreviewStatusLabel(revokePreviewFilter)}；列表中的规则匹配、来源和保留策略均按预览生成时的实时数据计算。</p>
              {revokePreviewLoading ? <p className="mt-5 text-center text-sm font-bold text-slate-500">正在重新计算…</p> : revokePreviewData.rows.length ? <div className="mt-4 max-h-[42vh] space-y-2 overflow-auto pr-1">{revokePreviewData.rows.map((row) => <div key={`${row.user.id}-${row.recordId}`} className="rounded-2xl border border-sky-100 bg-sky-50/60 p-3"><div className="flex items-start gap-3"><SafeAvatar src={row.user.avatarUrl} name={row.user.displayName} uid={row.user.uid} className="size-10 shrink-0 rounded-full" textClassName="text-xs" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="font-black text-brand-950">{row.user.displayName}</strong><span className="text-xs font-bold text-slate-500">@{row.user.username} · UID {row.user.uid}</span><span className={`rounded-full px-2 py-1 text-[10px] font-black ${row.status === 'PENDING_REVOKE' ? 'bg-rose-100 text-rose-700' : row.status === 'STILL_ELIGIBLE' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{revokePreviewStatusLabel(row.status)}</span></div><p className="mt-1 text-xs font-bold text-slate-600">用户 ID：{row.user.id}{row.currentBirthday ? ` · 当前生日：${String(row.currentBirthday.month).padStart(2, '0')}-${String(row.currentBirthday.day).padStart(2, '0')}` : ' · 当前生日：未设置'}</p><p className="mt-1 text-xs font-black text-violet-800">持有勋章：{row.badge.name} · 规则：{BADGE_RULE_TYPE_LABELS[row.rule.ruleType] || row.rule.ruleType}{row.ruleMatches ? ' · 当前符合' : ' · 当前不符合'}</p><p className="mt-1 text-xs font-bold leading-5 text-slate-600">原因：{row.reason}</p><p className="mt-1 text-[11px] font-bold text-slate-500">获得时间：{formatDateTime(row.obtainedAt)}{row.awardedAt !== row.obtainedAt ? ` · 授予时间：${formatDateTime(row.awardedAt)}` : ''}{row.expiresAt ? ` · 有效至：${formatDateTime(row.expiresAt)}` : ''} · 保留策略：{retentionPolicyLabel(row.retentionPolicy)}</p></div></div></div>)}</div> : <p className="mt-5 rounded-xl bg-slate-50 p-5 text-center text-sm font-bold text-slate-500">无符合当前筛选的记录</p>}
              {revokeExecution ? <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-xs font-bold leading-5 text-emerald-900"><p className="font-black">最近一次执行：预览 {revokeExecution.previewCount}，实际收回 {revokeExecution.actualRevoked}，跳过 {revokeExecution.skipped}，失败 {revokeExecution.failed}</p>{revokeExecution.skippedReasons.length ? <p className="mt-1">跳过原因：{revokeExecution.skippedReasons.map((item) => `${item.reason}（${item.count}）`).join('；')}</p> : null}{revokeExecution.failures.length ? <p className="mt-1 text-red-700">失败摘要：{revokeExecution.failures.map((item) => `${item.userId}：${item.message}`).join('；')}</p> : null}</div> : null}
              <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => { setRevokePreview(null); setRevokePreviewData(null); setRevokeExecution(null) }} className="admin-badge-list-button">关闭</button><button type="button" onClick={() => void executeRevokePreview()} disabled={busy || revokePreviewLoading || !revokePreviewData.rows.some((row) => row.status === 'PENDING_REVOKE')} className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">{busy ? '执行中…' : '确认执行收回'}</button></div>
            </> : <p className="mt-5 text-center text-sm font-bold text-slate-500">正在计算当前持有与规则资格…</p>}
          </section>
        </div>
      ) : null}

      {ownersBadge ? <div className="badge-detail-backdrop" role="presentation" onMouseDown={closeOwners}>
        <section className="badge-admin-dialog badge-workspace-panel badge-history-dialog" role="dialog" aria-modal="true" aria-labelledby="badge-history-title" onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape') closeOwners() }}>
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 id="badge-history-title" className="break-words text-lg font-bold">{ownersBadge.name} · 发放记录</h2><p className="text-xs text-slate-500 dark:text-slate-400">保留有效、已过期及已收回记录；日期按北京时间。</p></div><button type="button" onClick={closeOwners} className="admin-badge-list-button">关闭</button></div>
          <form className="mt-4 grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void requestBadgeOwners(ownersBadge, ownerFilter, 1) }}>
            <label className="text-xs">昵称 / UID<input autoFocus value={ownerFilter.query} onChange={(event) => setOwnerFilter({ ...ownerFilter, query: event.target.value })} className="admin-badge-input" /></label>
            <label className="text-xs">获得起日<input type="date" value={ownerFilter.from} onChange={(event) => setOwnerFilter({ ...ownerFilter, from: event.target.value })} className="admin-badge-input" /></label>
            <label className="text-xs">获得止日<input type="date" value={ownerFilter.through} onChange={(event) => setOwnerFilter({ ...ownerFilter, through: event.target.value })} className="admin-badge-input" /></label>
            <button type="submit" disabled={ownerLoading} className="admin-badge-list-button">查找</button>
          </form>
          {ownerError ? <p className="mt-3 text-sm text-red-700 dark:text-red-300" role="alert">{ownerError} <button type="button" className="underline" onClick={() => void requestBadgeOwners(ownersBadge, ownerFilter, 1)}>重试</button></p> : null}
          <div className="mt-3 max-h-[42dvh] divide-y divide-slate-200 overflow-auto dark:divide-slate-700" aria-live="polite" aria-busy={ownerLoading}>
            {ownerLoading ? <div className="space-y-2 py-3"><p className="text-sm">正在读取记录…</p><div className="h-10 rounded bg-slate-100 dark:bg-slate-800" /><div className="h-10 rounded bg-slate-100 dark:bg-slate-800" /></div>
              : owners.length ? owners.map((owner) => <div key={owner.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-3 text-sm">
                <div className="min-w-0 break-words"><strong>{owner.user.displayName}</strong><p className="text-xs text-slate-500 dark:text-slate-400">UID {owner.user.uid} · 获得：{formatDateTime(owner.obtainedAt)}</p>{owner.expiresAt ? <p className="text-xs">有效至：{formatDateTime(owner.expiresAt)}</p> : null}{owner.revokeReason ? <p className="text-xs">{BADGE_REVOKE_REASON_LABELS[owner.revokeReason]}</p> : null}{owner.grantReason ? <p className="text-xs">{owner.grantReason}</p> : null}</div>
                <div className="flex items-center gap-2 text-xs"><span className={`badge-workspace-status ${owner.status === 'ACTIVE' ? 'is-active' : ''}`}>{owner.status === 'ACTIVE' ? '有效' : owner.status === 'GRAYED' ? '暂时失效' : owner.status === 'EXPIRED' ? '已过期' : '已收回'}</span>{owner.status === 'ACTIVE' || owner.status === 'GRAYED' ? <button type="button" disabled={busy} onClick={() => void revokeOwner(owner)} className="admin-badge-list-button danger">收回</button> : null}</div>
              </div>) : !ownerError ? <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">没有符合条件的发放记录。</p> : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><span className="text-sm">共 {ownerPage.total.toLocaleString('zh-CN')} 条记录</span><nav className="flex items-center gap-2" aria-label="发放记录分页"><button type="button" disabled={ownerLoading || ownerPage.page <= 1} className="admin-badge-list-button" onClick={() => void requestBadgeOwners(ownersBadge, ownerApplied, ownerPage.page - 1)}>上一页</button><span className="text-sm tabular-nums">{ownerPage.page} / {Math.max(1, Math.ceil(ownerPage.total / ownerPage.pageSize))}</span><button type="button" disabled={ownerLoading || ownerPage.page * ownerPage.pageSize >= ownerPage.total} className="admin-badge-list-button" onClick={() => void requestBadgeOwners(ownersBadge, ownerApplied, ownerPage.page + 1)}>下一页</button></nav></div>
        </section>
      </div> : null}
      {grantBadgeTarget ? <div className="badge-detail-backdrop" role="presentation" onMouseDown={() => { resetGrantCandidate(); setGrantBadgeTarget(null) }}><section className="badge-admin-dialog" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}><button type="button" onClick={() => { resetGrantCandidate(); setGrantBadgeTarget(null) }} className="float-right text-2xl text-slate-500" aria-label="关闭">×</button><h2 className="text-xl font-black text-brand-950">{grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? '手动补发' : '发放'}「{grantBadgeTarget.name}」</h2><p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">有效期：{grantBadgeTarget.validityType === 'DAYS' && grantBadgeTarget.validityDays ? `获得后 ${grantBadgeTarget.validityDays} 天有效` : BADGE_VALIDITY_TYPE_LABELS.PERMANENT}</p>{grantBadgeTarget.availabilityStatus === 'UPCOMING' ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs font-bold leading-5 text-amber-800">该勋章限定期尚未开始；本次仅是管理员人工发放，不代表历史资格补发。</p> : null}<div className="mt-4 flex gap-2"><input value={grantQuery} onChange={(event) => { resetGrantCandidate(); setGrantQuery(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void searchGrantUsers() } }} placeholder="昵称 / UID / 登录账号" className="admin-badge-input" /><button type="button" onClick={() => void searchGrantUsers()} className="admin-badge-list-button">搜索</button></div><div className="mt-2 space-y-1">{grantUsers.map((user) => <button type="button" key={user.id} onClick={() => void selectGrantUser(user)} className={`block w-full rounded-xl px-3 py-2 text-left text-sm font-black ${grantUserId === user.id ? 'bg-brand-950 text-white' : 'bg-sky-50 text-brand-950'}`}>{user.displayName} · UID {user.uid}{user.searchMatch ? <span className="ml-2 text-xs font-semibold opacity-75">匹配：{adminUserMatchLabels[user.searchMatch.field]}</span> : null}</button>)}</div>{grantUserStatus ? <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50 p-3 text-xs font-bold text-slate-600"><p className="font-black text-brand-950">{grantUserStatus.user.displayName} · E院ID {grantUserStatus.user.uid}</p><p className="mt-1">{grantUserStatus.ownership.owned ? '当前已拥有，可追加管理员授予来源' : '尚未获得'}</p>{grantUserStatus.badge ? <p className="mt-1 text-amber-800">{grantUserStatus.badge.validityLabel}{grantUserStatus.badge.previewExpiresAt ? `；预计失效：${formatDateTime(grantUserStatus.badge.previewExpiresAt)}` : ''}</p> : null}{grantUserStatus.rule && grantUserStatus.rule.threshold !== null && (grantUserStatus.historicalMetric !== null || grantUserStatus.currentMetric !== null) ? <p className="mt-1">{grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? '限定期历史进度' : '当前规则进度'}：{grantUserStatus.historicalMetric ?? grantUserStatus.currentMetric} / {grantUserStatus.rule.threshold}</p> : null}{grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? <p className="mt-1 text-amber-800">{grantUserStatus.rule?.historicalSupported ? `历史依据：${grantUserStatus.rule.historicalBasis}` : '系统无法可靠证明限定期历史达标时间，请以人工核实为准。'}</p> : null}</div> : null}{grantUserStatus && !grantUserStatus.ownership.owned ? <label className="mt-3 block text-xs font-bold">指定收藏编号（仅启用了编号的勋章，可留空）<input className="admin-badge-input" inputMode="numeric" value={specifiedGrantSerial} onChange={event=>setSpecifiedGrantSerial(event.target.value)} /></label> : null}<textarea value={grantReason} onChange={(event) => setGrantReason(event.target.value)} placeholder={grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? '限定勋章补发原因（必填）' : '发放原因（可选）'} className="admin-badge-input mt-3 min-h-20" />{grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? <label className="mt-3 flex items-start gap-2 text-xs font-bold text-slate-600"><input type="checkbox" checked={grantConfirmed} onChange={(event) => setGrantConfirmed(event.target.checked)} className="mt-0.5" />我已核实该用户在限定时间内符合条件</label> : null}<button type="button" onClick={() => void grantSelected()} disabled={busy || !grantUserId || !grantUserStatus || Boolean((grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil) && (!grantReason.trim() || !grantConfirmed))} className="mt-3 min-h-10 rounded-xl bg-brand-950 px-4 py-2 text-sm font-black text-white disabled:opacity-50">{busy ? '处理中…' : grantUserStatus?.ownership.owned ? '追加管理员来源' : grantBadgeTarget.availableFrom || grantBadgeTarget.availableUntil ? '确认手动补发' : '确认发放'}</button></section></div> : null}
    </div>
  )
}
