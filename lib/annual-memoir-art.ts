import type { MemoirBadge } from '@/lib/annual-memoir-badges'
import { SHUN_MEMOIR_CHAPTER, type MemoirShunPeer, type ShunMemoirStats } from '@/lib/annual-memoir-shun'

// 顺大师篇章插在成长/互动数据之后、年度总结之前（第 9 页 / 共 11 页）。
export const memoirChapters = ['初次见面', '日子有功', '有话好说', '最佳损友', '念念不忘', '游戏人间', '闪闪发光', '我们万岁', SHUN_MEMOIR_CHAPTER, '年度身份', '明年今日'] as const
export const SHUN_MEMOIR_PAGE = memoirChapters.indexOf(SHUN_MEMOIR_CHAPTER)

export type MemoirAlbum = {
  nickname: string; uid: number; registered: string
  communityMemory?: { kind: 'POST' | 'REPLY'; excerpt: string; date: string } | null
  firstPost?: { excerpt: string; date: string } | null
  topPeer?: { nickname: string; wall: number; comments: number } | null
  bestGame?: { score: number; mode: string } | null
  monthlyFirsts?: number | null; weeklyFirsts?: number | null
  activeDays?: number; checkIns?: number; checkInExperience?: number; posts?: number; replies?: number
  likesGiven?: number; likesReceived?: number; friends?: number; games?: number; bestScore?: number | null
  badges?: number; badgeCollage?: MemoirBadge[]; longestCheckInRun?: number
  topics?: number; offlineMeetups?: number; title: string; message: string
  /** 新增字段：旧快照没有时为 undefined，读取时按快照区间惰性补齐。 */
  shunMaster?: ShunMemoirStats | null
}

const W = 1080
const H = 1920
const sans = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'
const serif = '"Songti SC","Noto Serif CJK SC",SimSun,"Microsoft YaHei",serif'
const tones = [
  ['#faefd9','#cfa49d','#421e37'], ['#432c4e','#8d4f64','#fff4dc'],
  ['#f4dece','#cda39f','#462035'], ['#3d293e','#744349','#fff0df'],
  ['#f2e3c8','#b88f99','#4e253b'], ['#382941','#805169','#fff3e1'],
  ['#e9d7bb','#b79492','#452137'], ['#f6e6cf','#bc8993','#4f283d'],
  ['#f3e2c6','#c39a90','#4a2439'],
  ['#48283d','#905667','#fff2dd'], ['#382137','#7a3d54','#fff1dc'],
]
const reflections = [
  '故事从这里开始。', '那些普通的日子，也有自己的重量。', '每一次开口，都给这一年留下了回声。',
  '有些相遇，慢慢走成了同行。', '回头看时，那一刻还在那里。', '在熟悉的旋律里，听见自己的节奏。',
  '把闪过的光，郑重收藏。', '有些时刻，是我们一起抵达的。', '顺手一牵，也是缘分。',
  '用一个词，把这一年的自己留住。', '',
]
const number = (value?: number | null) => Number.isFinite(value) ? new Intl.NumberFormat('zh-CN').format(value!) : '—'
const memoryLabel = (kind: 'POST' | 'REPLY') => kind === 'POST' ? '你写下的一篇帖子' : '你留下的一条评论'
const memoryEmpty = '有些想说的话，正等着被写下来。'
const bestGame = (r: MemoirAlbum) => r.bestGame === undefined && typeof r.bestScore === 'number'
  ? { score: r.bestScore, mode: '听听' }
  : r.bestGame
const date = (value?: string | null) => {
  const parts = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return parts ? parts[1] + ' 年 ' + Number(parts[2]) + ' 月 ' + Number(parts[3]) + ' 日' : value || '暂无日期记录'
}

export function describeMemoirPage(r: MemoirAlbum, i: number): string {
  return [
    [r.nickname, 'UID ' + r.uid, date(r.registered) + '加入私家E院'],
    ['活跃 ' + number(r.activeDays) + ' 天', '挂号 ' + number(r.checkIns) + ' 天', number(r.checkInExperience) + ' 挂号经验', r.longestCheckInRun !== undefined ? '最长连续挂号 ' + number(r.longestCheckInRun) + ' 天' : ''],
    [number(r.posts) + ' 篇公开帖子', number(r.replies) + ' 条公开评论', '送出 ' + number(r.likesGiven) + ' 赞', '收到 ' + number(r.likesReceived) + ' 赞'],
    [number(r.friends) + ' 段新友谊'],
    r.firstPost !== undefined ? [
      r.firstPost ? ['来到 E院写下的第一篇帖子', r.firstPost.excerpt, date(r.firstPost.date)].join('。') : memoryEmpty,
      '这一年，与你互动最多的 EF',
      r.topPeer ? r.topPeer.nickname + ' · 留言 ' + r.topPeer.wall + ' 次 · 评论 ' + r.topPeer.comments + ' 次' : '下一段故事，等着与你相遇的人。',
    ] : [r.communityMemory ? [memoryLabel(r.communityMemory.kind), r.communityMemory.excerpt, date(r.communityMemory.date)].join('。') : memoryEmpty],
    ['最高单局分数 ' + number(bestGame(r)?.score), bestGame(r)?.mode, '月度第一 ' + number(r.monthlyFirsts), '周度第一 ' + number(r.weeklyFirsts)],
    [number(r.badges) + ' 枚获得的勋章', ...(r.badgeCollage ?? []).map(({ name }) => name)],
    ['参与过的话题活动 ' + number(r.topics) + ' 场', '和大家线下见面 ' + number(r.offlineMeetups) + ' 次'],
    !r.shunMaster ? ['顺大师的数据还没有准备好']
      : r.shunMaster.unavailable ? ['顺大师的数据暂时无法加载']
        : ['你一共顺走了 ' + number(r.shunMaster.taken) + ' 挂号费',
          '你一共被顺走了 ' + number(r.shunMaster.received) + ' 挂号费',
          r.shunMaster.mostStolenFrom ? '被你顺得最多的院友 ' + r.shunMaster.mostStolenFrom.nickname + ' · ' + r.shunMaster.mostStolenFrom.count + ' 次' : '',
          r.shunMaster.mostStolenBy ? '顺你最多次的院友 ' + r.shunMaster.mostStolenBy.nickname + ' · ' + r.shunMaster.mostStolenBy.count + ' 次' : ''],
    [r.title, number(r.activeDays) + ' 个活跃日'],
    [r.nickname, r.title, r.message],
  ][i].concat(reflections[i]).filter(Boolean).join('。')
}

export function drawMemoirPage(canvas: HTMLCanvasElement, r: MemoirAlbum, year: number, page: number,
  badgeImages?: ReadonlyMap<string, HTMLImageElement>, shunAvatars?: ReadonlyMap<string, HTMLImageElement>) {
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')
  if (!c) throw new Error('CANVAS_UNAVAILABLE')
  const [base, shade, ink] = tones[page]
  const dark = [1,3,5,9,10].includes(page)
  const gold = dark ? '#e5bd8c' : '#8b5b55'
  const x0 = 105
  const text = (value: string, x: number, y: number, size: number, max = 870, display = false, color = ink) => {
    c.fillStyle = color
    c.textAlign = 'left'
    c.font = (display ? '600 ' : '400 ') + size + 'px ' + (display ? serif : sans)
    const width = c.measureText(value).width
    if (width > max) c.font = (display ? '600 ' : '400 ') + Math.floor(size * max / width) + 'px ' + (display ? serif : sans)
    c.fillText(value, x, y, max)
  }
  const lines = (value: string, x: number, y: number, size: number, max: number, limit: number, display = false) => {
    c.font = (display ? '600 ' : '400 ') + size + 'px ' + (display ? serif : sans)
    if (display && c.measureText(value).width > max * limit * 0.95) {
      size = Math.max(34, Math.floor(size * max * limit * 0.95 / c.measureText(value).width))
      c.font = '600 ' + size + 'px ' + serif
    }
    const rows: string[] = []
    let row = ''
    for (const char of Array.from(value)) {
      if (row && c.measureText(row + char).width > max) { rows.push(row); row = '' }
      row += char
    }
    if (row) rows.push(row)
    if (rows.length > limit) {
      rows.length = limit
      rows[limit - 1] = Array.from(rows[limit - 1]).slice(0, -1).join('') + '…'
    }
    rows.forEach((line, i) => text(line, x, y + i * size * 1.28, size, max, display))
  }
  const rect = (x: number, y: number, w: number, h: number, color: string | CanvasGradient, radius = 0) => {
    c.fillStyle = color
    if (radius === 0) {
      c.fillRect(x, y, w, h)
      return
    }
    c.beginPath()
    if (typeof c.roundRect === 'function') {
      c.roundRect(x, y, w, h, radius)
    } else {
      // Older mobile WebViews can render a canvas but do not implement roundRect.
      const corner = Math.min(radius, w / 2, h / 2)
      const right = x + w
      const bottom = y + h
      c.moveTo(x + corner, y)
      c.arcTo(right, y, right, bottom, corner)
      c.arcTo(right, bottom, x, bottom, corner)
      c.arcTo(x, bottom, x, y, corner)
      c.arcTo(x, y, right, y, corner)
      c.closePath()
    }
    c.fill()
  }
  const line = (x: number, y: number, x2: number, y2: number, color = gold) => {
    c.strokeStyle = color; c.lineWidth = 2; c.beginPath(); c.moveTo(x,y); c.lineTo(x2,y2); c.stroke()
  }
  const ellipse = (x: number,y: number,rx: number,ry: number,color: string | CanvasGradient,outline = false) => {
    c.beginPath(); c.ellipse(x,y,rx,ry,0,0,Math.PI*2)
    if (outline) { c.strokeStyle=color; c.lineWidth=2; c.stroke() }
    else { c.fillStyle=color; c.fill() }
  }
  const mist = (x: number,y: number,radius: number,color: string) => {
    const g=c.createRadialGradient(x,y,0,x,y,radius); g.addColorStop(0,color); g.addColorStop(1,'transparent')
    rect(0,0,W,H,g)
  }
  const backdrop = c.createLinearGradient(100,0,950,H)
  backdrop.addColorStop(0,base); backdrop.addColorStop(.71,shade); backdrop.addColorStop(1,base)
  c.fillStyle=backdrop; c.fillRect(0,0,W,H)
  mist(page % 2 ? 780 : 180, 345, 700, dark ? '#c6898f60' : '#fff9e9df')
  mist(page % 2 ? 170 : 930, 1260, 810, dark ? '#26213cab' : '#7d496738')
  c.strokeStyle=gold+'75'; c.lineWidth=2; c.strokeRect(52,56,976,1808)
  const panel = dark ? '#271a3090' : '#fff4dfbd'
  const title = (x = x0, y = 370, size = 105) => text(memoirChapters[page],x,y,size,920-x,true)
  const stat = (value: number | null | undefined, label: string, x: number, y: number, size = 150, width = 760) => {
    text(number(value),x,y,size,width,true); text(label,x,y+76,43,width)
  }
  const ticketStat = (value: number | undefined, unit: string, label: string, y: number) => {
    const digits = number(value)
    c.font = '600 157px ' + serif
    const measured = c.measureText(digits).width
    const size = measured > 630 ? Math.floor(157 * 630 / measured) : 157
    c.font = '600 ' + size + 'px ' + serif
    const width = c.measureText(digits).width
    text(digits,156,y,size,630,true)
    if (value !== undefined) text(unit,156+width+22,y,57,70,true)
    text(label,156,y+78,43,742)
  }
  const vine = (x: number,y: number,scale: number) => {
    c.save(); c.translate(x,y); c.scale(scale,scale)
    c.strokeStyle=gold+'72'; c.lineWidth=3
    c.beginPath(); c.moveTo(-210,230); c.bezierCurveTo(90,210,-180,-140,115,-290); c.bezierCurveTo(310,-420,365,-110,170,-130); c.stroke()
    for (const [a,b,s] of [[-90,-65,75],[40,-30,99],[145,35,80],[-42,90,89],[60,125,77],[10,220,60]]) {
      const g=c.createRadialGradient(a-s*.25,b-s*.35,0,a,b,s); g.addColorStop(0,gold+'85'); g.addColorStop(1,shade+'25')
      ellipse(a,b,s,s,g)
      ellipse(a,b,s,s,gold+'65',true)
    }
    c.restore()
  }
  text('私家E院  /  ' + year + ' 年度回忆录',x0,145,35,870,false,gold)
  line(x0,184,975,184,gold+'75')
  switch (page) {
    case 0:
      vine(764,768,1.68)
      title(x0,386,114)
      text('相遇这一页',x0,478,48)
      rect(89,1002,893,502,panel,12)
      lines(r.nickname || '私家E院的朋友',132,1127,75,812,2,true)
      line(132,1260,921,1260)
      text('UID ' + r.uid,132,1340,51)
      text(date(r.registered) + '加入私家E院',132,1431,43,790)
      break
    case 1:
      title(x0,348)
      for(let i=0;i<4;i++) ellipse(770,789,135+i*55,225+i*44,gold+'42',true)
      line(132,485,132,1470,gold+'94')
      for(const y of [590,1085,1370]) ellipse(132,y,10,10,gold)
      stat(r.activeDays,'留下社区记录的天数',190,754,235,770)
      stat(r.checkIns,'挂号天数',190,1142,130,345)
      stat(r.checkInExperience,'挂号经验',560,1335,130,390)
      if (r.longestCheckInRun !== undefined) text('最长连续挂号 '+number(r.longestCheckInRun)+' 天',190,1560,42,740)
      break
    case 2:
      title(122,355)
      c.save(); c.translate(110,490); c.rotate(-.075); rect(0,0,845,498,panel,20); c.restore()
      rect(138,562,790,425,'#fff3e5aa',14)
      line(195,650,858,650,gold+'65'); stat(r.posts,'公开帖子',195,848,150,660)
      rect(258,1050,708,465,'#70394bdb',15)
      text(number(r.replies),302,1223,125,580,true,'#fff4df')
      text('公开评论',302,1290,44,540,false,'#fff4df')
      text('送出 '+number(r.likesGiven)+' 赞  ·  收到 '+number(r.likesReceived)+' 赞',302,1421,40,615,false,'#fff4df')
      break
    case 3:
      title(162,390)
      ellipse(406,840,278,288,gold+'60',true)
      ellipse(675,1050,273,288,gold+'78',true)
      ellipse(430,862,200,200,'#a568884c')
      ellipse(667,1035,185,185,'#e2a38d36')
      line(197,1220,884,716,gold+'65')
      rect(176,1110,742,380,panel,18)
      stat(r.friends,'这一年结下的新友谊',230,1340,160,630)
      break
    case 4: {
      const memory = r.communityMemory
      title(140,359)
      if (r.firstPost !== undefined) {
        rect(126,514,828,474,'#fff4dc',8)
        text('来到 E院写下的第一篇帖子',180,612,45,718,true)
        line(180,652,900,652,gold)
        lines(r.firstPost?.excerpt ?? memoryEmpty,180,740,44,718,3,true)
        if (r.firstPost) text(date(r.firstPost.date),180,938,33,718)
        rect(126,1042,828,407,'#f8e6d2',8)
        text('这一年，与你互动最多的 EF',180,1140,45,718,true)
        line(180,1180,900,1180,gold)
        if (r.topPeer) {
          text(r.topPeer.nickname,180,1302,78,718,true)
          text('留言 ' + r.topPeer.wall + ' 次  ·  评论 ' + r.topPeer.comments + ' 次',183,1390,40,718)
        } else {
          lines('下一段故事，等着与你相遇的人。',180,1310,45,718,2,true)
        }
        break
      }
      c.save(); c.translate(132,533); c.rotate(-.047)
      rect(0,0,834,922,'#fff4dc',6)
      rect(29,31,776,848,'#f5e4d1',4)
      line(88,204,720,204,gold)
      text(memory ? memoryLabel(memory.kind) : '留给未来的一页',88,153,43,658,true)
      lines(memory ? memory.excerpt : memoryEmpty,88,350,48,658,8,true)
      if (memory) text(date(memory.date),88,796,38,655)
      c.restore()
      break
    }
    case 5: {
      const game = bestGame(r)
      title(x0,345)
      rect(125,513,830,522,panel,16)
      stat(game?.score,'最高单局分数',182,799,185,710)
      text(game?.mode ?? '暂无有效成绩',182,965,40,710)
      rect(125,1110,396,346,panel,14)
      rect(555,1110,400,346,panel,14)
      line(163,1160,480,1160,gold)
      line(593,1160,916,1160,gold)
      stat(r.monthlyFirsts,'月度第一',163,1330,110,320)
      stat(r.weeklyFirsts,'周度第一',593,1330,110,320)
      break
    }
    case 6: {
      title(148,351)
      rect(130,496,820,830,panel,16)
      c.strokeStyle = gold + '74'; c.strokeRect(148,514,784,794)
      const badges = r.badgeCollage ?? []
      if (!badges.length) {
        ellipse(540,852,214,214,gold+'52',true)
        ellipse(540,852,179,179,gold+'52',true)
        vine(542,863,.48)
        text(r.badges ? '把这一年的光留在这里' : '下一束光，留待相逢',300,1150,45,490,true)
      }
      for (const badge of badges) {
        const image = badgeImages?.get(badge.imageUrl)
        c.save()
        c.translate(badge.x, badge.y)
        c.rotate(badge.angle * Math.PI / 180)
        if (image) {
          const scale = badge.size / Math.max(image.naturalWidth, image.naturalHeight)
          const width = image.naturalWidth * scale
          const height = image.naturalHeight * scale
          c.shadowColor = '#54304040'; c.shadowBlur = 18; c.shadowOffsetY = 9
          c.drawImage(image, -width / 2, -height / 2, width, height)
        } else {
          rect(-badge.size / 2,-42,badge.size,84,'#f9ead2',8)
          text(badge.name, -badge.size / 2 + 18, 12, 31, badge.size - 36,true)
        }
        c.restore()
      }
      stat(r.badges,'这一年获得的勋章',207,1518,143,635)
      break
    }
    case 7:
      title(x0,345)
      rect(94,510,891,981,panel,28)
      rect(112,529,854,940,'#fff6e4b8',20)
      for(let x=150;x<930;x+=38) line(x,1010,x+18,1010,gold)
      ellipse(102,1010,21,21,shade); ellipse(979,1010,21,21,shade)
      ticketStat(r.topics,'场','参与过的话题活动',790)
      ticketStat(r.offlineMeetups,'次','和大家线下见面',1270)
      break
    case 8: {
      const shun = r.shunMaster
      const face = (x: number, y: number, radius: number, url?: string | null) => {
        const image = url ? shunAvatars?.get(url) : undefined
        c.save()
        c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.clip()
        if (image) c.drawImage(image, x - radius, y - radius, radius * 2, radius * 2)
        else {
          rect(x - radius, y - radius, radius * 2, radius * 2, gold + '30')
          c.fillStyle = ink; c.textAlign = 'center'; c.font = '600 36px ' + serif
          c.fillText('院', x, y + 13)
        }
        c.restore()
        c.strokeStyle = gold + 'a0'; c.lineWidth = 2
        c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.stroke()
      }
      const peer = (x0: number, label: string, person: MemoirShunPeer | null, sentence: (count: number) => string, empty: string) => {
        lines(label, x0, 1082, 31, 380, 2)
        if (!person) { lines(empty, x0, 1166, 29, 380, 3); return }
        face(x0 + 40, 1178, 38, person.avatarUrl)
        text(person.nickname, x0 + 94, 1174, 40, 286, true)
        text(sentence(person.count), x0 + 94, 1220, 27, 286)
        if (person.anonymous) text('已注销或不可展示', x0 + 94, 1258, 22, 286)
      }
      title(118, 330, 106)
      text('SHUN MASTER', 122, 378, 31, 700, false, gold)
      text('这一年，顺手一牵，缘分随天。', 122, 434, 36, 840)
      rect(96, 474, 888, 1070, panel, 26)
      rect(114, 492, 852, 1034, '#fff6e4b0', 18)
      if (!shun || shun.unavailable) {
        lines('顺大师这一页，暂时没能翻开。', 180, 820, 56, 720, 2, true)
        lines('稍后再来看看，说不定缘分已经在路上。', 180, 952, 38, 720, 2)
        break
      }
      text('2026 年，你一共顺走了', 176, 578, 39, 700)
      text(number(shun.taken) + ' 挂号费', 172, 700, 104, 740, true)
      line(176, 748, 920, 748)
      text('2026 年，你一共被顺走了', 176, 830, 39, 700)
      text(number(shun.received) + ' 挂号费', 172, 952, 104, 740, true)
      line(176, 1000, 920, 1000)
      if (!shun.mostStolenFrom && !shun.mostStolenBy) {
        lines('这一年，你与顺大师擦肩而过。', 176, 1094, 42, 720, 2, true)
        lines('愿新的一年，顺顺利利。', 176, 1170, 32, 720, 2)
      } else {
        peer(158, '被你顺得最多的院友', shun.mostStolenFrom, (count) => `这一年，你顺了 TA ${count} 次。`, '你还没有顺走过谁的挂号费。')
        peer(558, '顺你最多次的院友', shun.mostStolenBy, (count) => `这一年，TA 顺了你 ${count} 次。`, '这一年，你倒是守住了自己的挂号费。')
      }
      lines('有来有往，皆是缘分。', 176, 1372, 33, 720, 2)
      lines('愿往后的日子，顺顺利利，事事顺意。', 176, 1428, 33, 720, 2)
      ellipse(176, 1494, 13, 13, gold + '55')
      ellipse(904, 1494, 13, 13, gold + '55')
      break
    }
    case 9:
      title(142,390)
      rect(134,529,811,954,panel,32)
      c.strokeStyle=gold+'ac'; c.lineWidth=2; c.strokeRect(159,554,761,902)
      vine(786,787,.87)
      text('年度关键词',190,720,41,650,false,gold)
      lines(r.title || '故事刚刚开始',190,1108,92,684,2,true)
      line(191,1280,885,1280)
      text(number(r.activeDays)+' 个活跃日',192,1390,47,680)
      break
    case 10:
      vine(722,735,2.02)
      title(117,394,124)
      rect(102,1025,876,660,panel,18)
      lines(r.nickname || '私家E院的朋友',144,1143,69,780,2,true)
      text(r.title || '故事刚刚开始',144,1315,48,780,false,gold)
      line(145,1370,932,1370,gold+'85')
      lines(r.message || '等到葡萄成熟时，才发现这一年，原来已经这么甜。',144,1470,55,780,3,true)
      break
  }
  if (reflections[page]) lines(reflections[page],x0,1710,47,880,2,true)
  line(x0,1782,975,1782,gold+'80')
  text(page === SHUN_MEMOIR_PAGE ? '葡萄成熟时 · ' + year : '葡萄成熟时',x0,1823,31,870,false,gold)
}
