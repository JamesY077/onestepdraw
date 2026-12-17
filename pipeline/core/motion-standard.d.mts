export const MOTION_STANDARD_ID: string
export const MOTION_SHOT_BRIEF_REQUIREMENTS: string
export const MOTION_CRAFT_CONTRACT: string
export const MOTION_CRAFT_SELF_CHECK: string
export const ANIMATION_PIPELINE_SOP: string
export const MOTION_EDIT_RULES: string
export const FRAME_FIX_HINT: Record<string, string>
export const MOTION_FRAME_BLOCK_CODES: Set<string>

export interface MotionFindingLike {
  code?: string
  message?: string
  severity?: string
}

export interface MotionRootComposition {
  tag: string
  id: string
  width: number
  height: number
  duration: number
}

export function isMotionRuntimeUnavailableMessage(value: unknown): boolean
export function isMotionRuntimeUnavailableFinding(finding: { message?: unknown; code?: unknown }): boolean
export function motionFrameFixPrompt(
  shotId: string,
  findings: { code: string; message: string }[],
): string
export function motionRenderBlockMessage(findings: { code: string; message: string }[]): string
export function motionRootComposition(source: string): MotionRootComposition | undefined
export function motionTimingProblems(source: string, requiredSeconds: number): string[]
