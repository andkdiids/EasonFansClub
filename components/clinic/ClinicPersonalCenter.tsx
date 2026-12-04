'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { getClinicMe } from '@/lib/clinic-service'
import { clinicCategoryOptions } from '@/lib/clinic-config'
import { ClinicTime } from './ClinicTime'
import { clinicReadingBody, clinicReadingTitle } from './clinicReadingTitle'

type PersonalData = Awaited<ReturnType<typeof getClinicMe>>
const views = [['records', '我的病历'], ['consultations', '我的会诊'], ['replies', '我的回复']] as const
const states = [['ACTIVE', '当前展示'], ['HIDDEN', '暂未公开'], ['DELETED', '已删除'], ['REMOVED', '已移除']] as const

export function ClinicPersonalCenter({ data }: Readonly<{ data: PersonalData }>) {
  const [view, setView] = useState<(typeof views)[number][0]>('records')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const term = query.trim().toLocaleLowerCase('zh-CN')
  const source = view === 'records' ? data.records : data.consultations.filter((row) => view === 'replies' ? Boolean(row.parentId) : !row.parentId)
  const items = source.filter((row) => (!category || row.category === category) && (!status || row.status === status) &&
    (!term || [row.content, row.categoryLabel, 'recordPreview' in row ? row.recordPreview : ''].some((value) => value.toLocaleLowerCase('zh-CN').includes(term))))
  const label = views.find(([name]) => name === view)?.[1]
  return (
    <section className="clinic-me-section clinic-studio-personal" aria-labelledby="clinic-personal-heading">
      <div className="clinic-personal-tabs" role="group" aria-label="我的门诊分类">
        {views.map(([value, name]) => <button type="button" key={value} className="clinic-secondary-button" aria-pressed={view === value} onClick={() => setView(value)}>{name}</button>)}
      </div>
      <div className="clinic-personal-filters">
        <label>关键词<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索正文或分类" /></label>
        <label>病例分类<select aria-label="病例分类" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">全部分类</option>{clinicCategoryOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>状态<select aria-label="状态" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">全部状态</option>{states.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
      </div>
      <h2 id="clinic-personal-heading">{label}</h2>
      {items.length ? <div className="clinic-me-list" aria-live="polite">{items.map((row) => {
        const isResponse = 'recordPreview' in row
        const state = states.find(([value]) => value === row.status)?.[1]
        return (
          <article key={row.id} className="clinic-me-row">
            <div>
              <div className="clinic-personal-meta"><span className="clinic-category-label">{row.categoryLabel}</span>{state ? <span className="clinic-personal-state" data-status={row.status}>{state}</span> : null}<ClinicTime value={row.createdAt} /></div>
              {!isResponse && row.status === 'ACTIVE' ? <h3 className="clinic-reading-title">{clinicReadingTitle(row.content, row.categoryLabel)}</h3> : null}
              <p>{!isResponse && row.status === 'ACTIVE' ? clinicReadingBody(row.content) : row.content}</p>{isResponse ? <small>{row.recordPreview}</small> : null}
            </div>
            {(!isResponse || (row.recordIsPublic && !row.isDeleted)) ? <Link href={isResponse ? `/clinic/${row.recordId}?focus=${encodeURIComponent(row.id)}#clinic-consultation-${encodeURIComponent(row.id)}` : `/clinic/${row.id}`}>查看 →</Link> : null}
          </article>
        )
      })}</div> : <p className="clinic-empty-consultation" role="status">{query.trim() || category || status ? '没有符合筛选条件的记录。' : '这里还没有记录。'}</p>}
    </section>
  )
}
