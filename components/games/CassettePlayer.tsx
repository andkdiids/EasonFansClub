import { useId } from 'react'
import styles from './CassettePlayer.module.css'

const wave = [3, 7, 4, 11, 16, 9, 5, 12, 18, 12, 8, 15, 21, 16, 9, 5, 13, 17, 9, 14, 19, 10, 4, 8, 14, 18, 11, 6, 16, 10, 6, 12, 8, 4]

function formatTime(seconds: number) {
  const count = Math.max(0, Math.floor(seconds))
  return String(Math.floor(count / 60)).padStart(2, '0') + ':' + String(count % 60).padStart(2, '0')
}

function reelState(progress: number, seconds: number, side: 'left' | 'right') {
  const full = 36, empty = 24
  const transfer = full * full - empty * empty
  const radius = Math.sqrt(side === 'left' ? full * full - transfer * progress : empty * empty + transfer * progress)
  const length = 0.14 * seconds
  const rotation = side === 'left'
    ? 360 * length * (full - radius) / Math.PI
    : 360 * length * (radius - empty) / Math.PI
  return { radius, rotation }
}

export function CassettePlayer({
  playing, loading, buffering, progress, elapsedSeconds, durationSeconds, remainingPlayCount, disabled, onToggle,
}: Readonly<{
  playing: boolean
  loading: boolean
  buffering?: boolean
  progress: number
  elapsedSeconds: number
  durationSeconds: number
  remainingPlayCount: number
  disabled: boolean
  onToggle: () => void
}>) {
  const id = useId()
  const tape = (name: string) => 'url(#' + id + name + ')'
  const unit = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress / 100 : 0))
  const left = reelState(unit, durationSeconds, 'left')
  const right = reelState(unit, durationSeconds, 'right')
  const label = buffering ? '缓冲中' : loading ? '正在准备音频' : playing ? '正在播放' : unit === 1 ? '试听结束' : '等待播放'
  return (
    <section className={styles.stage + (playing ? ' is-playing' : '')} data-testid="cassette-player" data-phase={buffering ? 'buffering' : loading ? 'loading' : playing ? 'playing' : 'idle'}>
      <div className={styles.shell}>
        <div className={styles.label}><span>ECFC AUDIO LAB</span><span><i aria-hidden="true" /> TYPE I · NORMAL</span></div>
        <svg className={styles.mechanism} viewBox="0 0 420 132" aria-hidden="true">
          <defs>
            <linearGradient id={id + 'glass'} x2="0.2" y2="1">
              <stop stopColor="#5a6360" stopOpacity=".45" />
              <stop offset=".38" stopColor="#262c2c" />
              <stop offset="1" stopColor="#0f1415" />
            </linearGradient>
            <radialGradient id={id + 'oxide'}>
              <stop stopColor="#382b26" /><stop offset=".8" stopColor="#251b18" /><stop offset="1" stopColor="#493127" />
            </radialGradient>
          </defs>
          <rect x="1" y="1" width="418" height="130" rx="14" fill={tape('glass')} stroke="#808984" strokeOpacity=".38" />
          <path d="M36 20H384M19 108H401" stroke="#9da39d" strokeOpacity=".22" />
          <path d={'M118 ' + (68 + left.radius) + ' Q168 108 196 108 H224 Q252 108 302 ' + (68 + right.radius)}
            stroke="#7a5541" strokeWidth="2.4" fill="none" />
          {([[118, 'left', left], [302, 'right', right]] as const).map(([x, side, model]) => (
            <g key={side} transform={'translate(' + x + ' 68)'}>
              <circle r="42" fill="#101618" stroke="#89918c" strokeOpacity=".42" />
              <circle data-reel-tape={side} r={model.radius} fill={tape('oxide')} stroke="#8d5c43" strokeOpacity=".46" />
              <circle r={Math.max(18, model.radius - 3)} fill="none" stroke="#a57963" strokeOpacity=".15" />
              <g className={styles.rotor} data-reel-rotor={side} style={{ transform: 'rotate(' + model.rotation.toFixed(2) + 'deg)' }}>
                <circle r="17" fill="#a4a6a0" stroke="#c2c0b5" strokeWidth="1.8" />
                <circle r="11" fill="#222827" />
                {Array.from({ length: 6 }, (_, index) => <rect key={index} x="-2.1" y="-11" width="4.2" height="5.2" rx=".7" fill="#d1cec2" transform={'rotate(' + index * 60 + ')'} />)}
                <circle r="3.1" fill="#242728" stroke="#747c76" />
              </g>
            </g>
          ))}
          <rect x="165" y="36" width="90" height="60" rx="8" fill="#252d29" stroke="#535c56" />
          <path d="M14 11l119 0L25 29H14z" fill="#f5f3e8" opacity=".07" />
        </svg>
        {['tl','tr','bl','br'].map(corner => <i key={corner} className={styles.screw} data-corner={corner} aria-hidden="true" />)}
        <button className={styles.toggle} type="button" onClick={onToggle} disabled={disabled} aria-label={playing ? '暂停音频' : '播放音频'}>
          {loading ? <span className={styles.loader} /> : <span className={playing ? styles.pause : styles.play} />}
        </button>
        <span className={styles.status} aria-live="polite">{label}</span>
      </div>
      <div className={styles.transport}>
        <span className={styles.time}>{formatTime(elapsedSeconds)}</span>
        <div className={styles.wave} role="progressbar" aria-label="音频播放进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(unit * 100)}>
          {wave.map((height, index) => <i key={index} data-played={index < unit * wave.length ? '1' : undefined} style={{ height }} />)}
        </div>
        <span className={styles.time}>{formatTime(durationSeconds)}</span>
        <b className={styles.plays}>{remainingPlayCount} PLAY{remainingPlayCount === 1 ? '' : 'S'}</b>
      </div>
    </section>
  )
}
