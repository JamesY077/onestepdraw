import React from 'react'
import { Composition, type CalculateMetadataFunction } from 'remotion'
import { Film } from './Film'
import fallbackSpec from './generated/film'
import type { FilmSpec } from './types'

/** 成片时长/画幅全部由 --props 里的 FilmSpec 决定，一次渲染一套参数。 */
const calculateMetadata: CalculateMetadataFunction<FilmSpec> = ({ props }) => ({
  durationInFrames: Math.max(1, Math.round(props.duration * props.fps)),
  fps: props.fps,
  width: props.width,
  height: props.height,
})

export const Root: React.FC = () => {
  return (
    <Composition
      id="Film"
      component={Film}
      defaultProps={fallbackSpec}
      durationInFrames={Math.max(1, Math.round(fallbackSpec.duration * fallbackSpec.fps))}
      fps={fallbackSpec.fps}
      width={fallbackSpec.width}
      height={fallbackSpec.height}
      calculateMetadata={calculateMetadata}
    />
  )
}
