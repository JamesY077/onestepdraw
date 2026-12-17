/**
 * 动画成片规范（Stepframe Motion Standard v1）的唯一来源。
 *
 * 规范正文与共享纯逻辑位于 pipeline/core/motion-standard.mjs：内置 Agent、
 * 本机 CLI Agent 提示词、写回校验与渲染门禁共用同一份实现，避免两套标准漂移。
 * 完整说明、判定阈值与接入清单见 docs/motion-standard.md。
 */

export {
  MOTION_STANDARD_ID,
  MOTION_SHOT_BRIEF_REQUIREMENTS,
  MOTION_CRAFT_CONTRACT,
  MOTION_CRAFT_SELF_CHECK,
  ANIMATION_PIPELINE_SOP,
  MOTION_EDIT_RULES,
  FRAME_FIX_HINT,
  MOTION_FRAME_BLOCK_CODES,
  isMotionRuntimeUnavailableMessage,
  isMotionRuntimeUnavailableFinding,
  motionFrameFixPrompt,
  motionRenderBlockMessage,
  motionRootComposition,
  motionTimingProblems,
} from '../../../pipeline/core/motion-standard.mjs'
