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
  return (
    <div
      style={{
        position: 'absolute',
        left: '10%',
        right: '10%',
        bottom: '9%',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 0,
        fontSize: 46,
        lineHeight: 1.32,
        fontWeight: 650,
        letterSpacing: '0.01em',
        color: theme.foreground,
        textAlign: 'center',
        textShadow: '0 2px 18px rgba(0,0,0,0.55), 0 1px 2px rgba(0,0,0,0.7)',
      }}
    >
      {words.map((word, index) => {
        const spoken = index <= active
        const current = index === active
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
              opacity: spoken ? 1 : 0.62,
              transform: current ? 'translateY(-1px)' : 'none',
            }}
          >
            {word.text}
          </span>
        )
      })}
    </div>
  )
}

function IntroCard({ spec, frame, fps }: { spec: FilmSpec; frame: number; fps: number }) {
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 130, mass: 0.7 } })
  const leave = interpolate(frame, [fps * 2.1, fps * 2.7], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.cubic),
  })
  // 成片规范：第 0 帧就要有可读主标题，不能从全透明淡入。
  const opacity = clamp(Math.min(0.94 + enter * 0.06, leave))
  if (opacity <= 0.01) return null
  const rise = interpolate(enter, [0, 1], [10, 0])
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: 'flex-start',
        padding: '0 9% 15%',
        opacity,
        background:
          'linear-gradient(0deg, rgba(5,7,10,0.72) 0%, rgba(5,7,10,0.18) 46%, rgba(5,7,10,0) 72%)',
      }}
    >
      <div
        style={{
          transform: `translateY(${rise}px)`,
          color: spec.theme.foreground,
          fontFamily: spec.theme.fontFamily,
        }}
      >
        <div
          style={{
            width: 58,
            height: 5,
            marginBottom: 22,
            borderRadius: 99,
            background: spec.theme.accent,
          }}
        />
        <div style={{ fontSize: 92, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.04 }}>
          {spec.title}
        </div>
        {spec.subtitle ? (
          <div style={{ marginTop: 18, fontSize: 34, fontWeight: 500, opacity: 0.82 }}>
            {spec.subtitle}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  )
}

function ShotLabel({ shot, frame, fps, theme }: { shot: FilmShot; frame: number; fps: number; theme: FilmSpec['theme'] }) {
  const local = frame - shot.start * fps
  if (local < 0 || local > fps * 1.35) return null
  const enter = spring({ frame: local, fps, config: { damping: 20, stiffness: 160 } })
  const exit = interpolate(local, [fps * 0.95, fps * 1.35], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  return (
    <div
      style={{
        position: 'absolute',
        left: '5.5%',
        top: '7%',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        opacity: clamp(enter) * exit,
        transform: `translateX(${interpolate(enter, [0, 1], [-18, 0])}px)`,
        fontFamily: theme.fontFamily,
      }}
    >
      <span
        style={{
          fontSize: 20,
          fontWeight: 700,
          letterSpacing: '0.12em',
          color: theme.background,
          background: theme.accent,
          padding: '5px 9px',
          borderRadius: 5,
        }}
      >
        {shot.id}
      </span>
      {shot.label ? (
        <span style={{ fontSize: 22, color: theme.foreground, opacity: 0.82, fontWeight: 550 }}>
          {shot.label}
        </span>
      ) : null}
    </div>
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
      {shot ? <ShotLabel shot={shot} frame={frame} fps={fps} theme={spec.theme} /> : null}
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
