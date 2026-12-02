import React from 'react'
import {
  AbsoluteFill,
  Easing,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import fallbackSpec from './defaultFilm'
import type { FilmCue, FilmShot, FilmSpec } from './types'

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value))

/** 相对亮度：片头压暗层的方向要跟着主题走，浅色主题压深会像一块脏抹布。 */
function isLightColor(hex: string): boolean {
  const text = String(hex || '').replace('#', '')
  const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text.slice(0, 6)
  const value = Number.parseInt(full || '0d0f12', 16)
  if (!Number.isFinite(value)) return false
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6
}

function activeShot(shots: FilmShot[], time: number): FilmShot | null {
  return shots.find((shot) => time >= shot.start && time < shot.end) || shots[shots.length - 1] || null
}

function activeCue(cues: FilmCue[], time: number): FilmCue | null {
  return cues.find((cue) => time >= cue.start - 0.12 && time <= cue.end + 0.28) || null
}

/** 镜头内的缓慢推拉：不同镜头交替方向，避免整片像一张静止图。 */
function cameraStyle(shot: FilmShot | null, local: number, strength: number): React.CSSProperties {
  if (!shot) return {}
  const eased = Easing.inOut(Easing.ease)(clamp(local))
  const direction = Number(shot.id.replace(/\D/g, '')) % 2 === 0 ? -1 : 1
  const scale = 1 + strength * (0.02 + eased * 0.9)
  const x = direction * strength * 620 * eased
  const y = strength * 190 * (1 - eased)
  return { transform: `scale(${scale.toFixed(4)}) translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)` }
}

/** 逐字字幕：当前词用强调色，其余词保持可读；两行以内，底部安全区。 */
function Caption({ cue, time, theme }: { cue: FilmCue; time: number; theme: FilmSpec['theme'] }) {
  const words = cue.words?.length
    ? cue.words
    : cue.text
        .split(/(\s+|(?<=[，。！？；：、]))/)
        .filter((part) => part.trim())
        .map((text, index, list) => ({
          start: cue.start + ((cue.end - cue.start) * index) / list.length,
          end: cue.start + ((cue.end - cue.start) * (index + 1)) / list.length,
          text,
        }))
  const active = words.findIndex((word) => time >= word.start && time < word.end)
  // 一屏字数多的时候自动降字号，避免折成三行顶到画面中部。
  const chars = words.reduce((total, word) => total + word.text.length, 0)
  const fontSize = chars > 26 ? 38 : chars > 16 ? 42 : 46
  return (
    <div
      style={{
        position: 'absolute',
        left: '8%',
        right: '8%',
        bottom: '5%',
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
      }}
    >
      {/* 字幕底片用主题色做成的胶囊块：浅色画面上不会出现「一条灰带」，
          深色画面上又能把白字从背景里托出来。 */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 0,
          maxWidth: '100%',
          padding: '0.18em 0.7em 0.22em',
          borderRadius: 16,
          background: `color-mix(in srgb, ${theme.background} 84%, transparent)`,
          boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
          fontSize,
          lineHeight: 1.34,
          fontWeight: 650,
          letterSpacing: '0.01em',
          color: theme.foreground,
          textAlign: 'center',
          textShadow: '0 1px 3px rgba(0,0,0,0.55)',
        }}
      >
        {words.map((word, index) => {
          const spoken = index <= active
          // 标点单独高亮会变成一块几乎没有字的色块，看起来像渲染坏了：标点跟随正文颜色。
          const punctuation = /^[，。！？；：、,.!?;:'"“”‘’（）()《》—…-]+$/.test(word.text)
          const current = index === active && !punctuation
          // 中文逐字之间不能加空格，否则整句会被拆散；拉丁词才需要词间距。
          const cjk = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(word.text)
          return (
            <span
              key={`${word.start}-${index}`}
              style={{
                display: 'inline-block',
                marginRight: cjk ? 0 : '0.28em',
                padding: current ? '0 0.08em' : 0,
                borderRadius: 6,
                color: current ? theme.background : theme.foreground,
                background: current ? theme.accent : 'transparent',
                opacity: spoken ? 1 : 0.78,
              }}
            >
              {word.text}
            </span>
          )
        })}
      </div>
    </div>
  )
}

function IntroCard({ spec, frame, fps }: { spec: FilmSpec; frame: number; fps: number }) {
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 130, mass: 0.7 } })
  // 片头只在开场 1.5 秒左右露出，随后整块淡出，不能和第一镜自带标题长期叠在一起。
  const leave = interpolate(frame, [fps * 1.3, fps * 1.7], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.cubic),
  })
  // 成片规范：第 0 帧就要有可读主标题，不能从全透明淡入。
  // 退场用「整条标题带向上滑走」，不要淡出：淡出会让第一镜自带的标题
  // 从底下透出来，和片头标题叠成两层文字。
  const slide = -(1 - leave) * 100
  if (leave <= 0.01) return null
  const rise = interpolate(enter, [0, 1], [8, 0])
  const light = isLightColor(spec.theme.background)
  // 片头标题经常比 8 个字长，固定 92px 会顶到画幅外，按字数收字号。
  const titleChars = [...String(spec.title || '')].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 1 : 0.55), 0)
  const titleSize = titleChars > 22 ? 54 : titleChars > 16 ? 64 : titleChars > 10 ? 76 : 88
  return (
    <AbsoluteFill style={{ transform: `translateY(${slide}%)` }}>
      {/* 片头做成一条不透明的标题带，压住第一镜自带的顶部标题，
          而不是半透明地铺在画面上——两层文字叠在一起才是「字体错位」的根源。 */}
      <div
        style={{
          width: '100%',
          minHeight: '28%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 8%',
          background: spec.theme.background,
          borderBottom: `8px solid ${spec.theme.accent}`,
          boxShadow: light ? '0 18px 40px rgba(60,40,30,0.18)' : '0 18px 40px rgba(0,0,0,0.45)',
        }}
      >
        <div
          style={{
            transform: `translateY(${rise}px)`,
            maxWidth: '100%',
            color: spec.theme.foreground,
            fontFamily: spec.theme.fontFamily,
          }}
        >
          <div style={{ fontSize: titleSize, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.14 }}>
            {spec.title}
          </div>
          {spec.subtitle ? (
            <div style={{ marginTop: 12, maxWidth: '86%', fontSize: 30, fontWeight: 500, lineHeight: 1.45, opacity: 0.8 }}>
              {spec.subtitle}
            </div>
          ) : null}
        </div>
      </div>
    </AbsoluteFill>
  )
}

function TransitionSweep({ shot, frame, fps, spec }: { shot: FilmShot; frame: number; fps: number; spec: FilmSpec }) {
  // 全片第 0 帧必须直接成立，不能拿白闪盖住开场。
  if (shot.start <= 0.001) return null
  if (!spec.polish.flashCuts || shot.transition === 'none') return null
  const local = frame - shot.start * fps
  const duration = shot.transition === 'wipe' ? 12 : 7
  if (local < 0 || local > duration) return null
  const progress = clamp(local / duration)
  if (shot.transition === 'wipe') {
    return (
      <AbsoluteFill
        style={{
          background: `linear-gradient(100deg, transparent ${(progress * 120 - 30).toFixed(1)}%, ${spec.theme.accent} ${(progress * 120 - 8).toFixed(1)}%, transparent ${(progress * 120 + 14).toFixed(1)}%)`,
          opacity: (1 - progress) * 0.34,
          mixBlendMode: 'screen',
        }}
      />
    )
  }
  return (
    <AbsoluteFill
      style={{
        background: spec.theme.foreground,
        opacity: Math.max(0, 0.5 * (1 - progress)),
        mixBlendMode: 'screen',
      }}
    />
  )
}

/** 一条低频扫光 + 暗角 + 颗粒，来自 video-shotcraft 的成片质感层。 */
function GradeLayer({ frame, fps, spec }: { frame: number; fps: number; spec: FilmSpec }) {
  const { polish, theme } = spec
  const cycle = (frame % (fps * 6)) / (fps * 6)
  const sweep = polish.lightSweep ? clamp(1 - Math.abs(cycle - 0.5) * 3) : 0
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {sweep > 0.01 ? (
        <AbsoluteFill
          style={{
            background: `linear-gradient(105deg, transparent 34%, rgba(255,255,255,0.16) 48%, transparent 62%)`,
            transform: `translateX(${interpolate(cycle, [0, 1], [-55, 55])}%)`,
            opacity: sweep * 0.55,
            mixBlendMode: 'screen',
          }}
        />
      ) : null}
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse at center, transparent 52%, rgba(0,0,0,${polish.vignette}) 100%)`,
        }}
      />
      {polish.grain > 0.001 ? (
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, opacity: polish.grain }}>
          <filter id="stepframe-grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame % 9} />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#stepframe-grain)" />
        </svg>
      ) : null}
      <div
        style={{
          position: 'absolute',
          right: '5.5%',
          bottom: '5.5%',
          fontSize: 18,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          color: theme.foreground,
          opacity: 0.42,
          fontFamily: theme.fontFamily,
        }}
      >
        Stepframe
      </div>
    </AbsoluteFill>
  )
}

export const Film: React.FC<FilmSpec> = (props) => {
  // 渲染时由 `--props` 注入；Studio 预览用仓库里的默认片。
  const spec: FilmSpec = { ...fallbackSpec, ...props }
  const frame = useCurrentFrame()
  const { fps, durationInFrames } = useVideoConfig()
  const time = frame / fps
  const shot = activeShot(spec.shots, time)
  const shotLocal = shot ? clamp((time - shot.start) / Math.max(0.001, shot.end - shot.start)) : 0
  const cue = activeCue(spec.cues, time)
  const progress = clamp(frame / Math.max(1, durationInFrames - 1))

  return (
    <AbsoluteFill style={{ background: spec.theme.background, fontFamily: spec.theme.fontFamily }}>
      <AbsoluteFill style={cameraStyle(shot, shotLocal, spec.polish.camera)}>
        {spec.video ? (
          <OffthreadVideo
            src={/^(?:https?:|file:|data:)/i.test(spec.video) ? spec.video : staticFile(spec.video)}
            muted={false}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <AbsoluteFill
            style={{
              background: `radial-gradient(circle at 28% 32%, ${spec.theme.accent}33 0%, transparent 55%), linear-gradient(135deg, #14171c 0%, #07090c 100%)`,
            }}
          />
        )}
      </AbsoluteFill>

      <IntroCard spec={spec} frame={frame} fps={fps} />
      {shot ? <TransitionSweep shot={shot} frame={frame} fps={fps} spec={spec} /> : null}
      {cue ? <Caption cue={cue} time={time} theme={spec.theme} /> : null}

      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          height: 3,
          width: `${progress * 100}%`,
          background: spec.theme.accent,
          opacity: 0.8,
        }}
      />
      <GradeLayer frame={frame} fps={fps} spec={spec} />
    </AbsoluteFill>
  )
}
