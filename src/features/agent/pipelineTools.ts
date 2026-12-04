/**
 * 动画成片流水线工具：一次提交，宿主按 1→6 执行，返回成片、自检与视觉审查报告。
 */

import { getPipelineJob, pipelineFileUrl, startAnimationPipeline, type AnimationPipelineInput, type PipelineJob } from '@/api/pipeline'
import { useEditProjectStore } from '@/stores/editProjectStore'
import type { AgentToolCall } from './tools'
import type { AgentConversation } from '@/types/agent'

const POLL_MS = 2000
/** 长片渲染可能超过半小时；超时后保留任务 id，用户可以继续查。 */
const MAX_WAIT_MS = 45 * 60 * 1000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function stageSummary(job: PipelineJob) {
  return job.stages.map((stage) => ({
    id: stage.id,
    name: stage.name,
    status: stage.status,
    detail: stage.detail,
  }))
}

function normalizeShots(value: unknown) {
  const list = Array.isArray(value) ? value : []
  return list.slice(0, 32).map((raw: any, index: number) => ({
    id: String(raw?.id || `S${String(index + 1).padStart(2, '0')}`).slice(0, 24),
    duration: Math.max(1, Math.min(60, Number(raw?.duration) || 4)),
    source: raw?.source ? String(raw.source) : undefined,
    sourceStart: Number.isFinite(Number(raw?.sourceStart)) ? Number(raw.sourceStart) : undefined,
    sourceKind: ['video', 'image', 'motion'].includes(raw?.sourceKind) ? raw.sourceKind : undefined,
    caption: raw?.caption ? String(raw.caption).slice(0, 200) : undefined,
    label: raw?.label ? String(raw.label).slice(0, 40) : undefined,
    transition: ['flash', 'wipe', 'none'].includes(raw?.transition) ? raw.transition : undefined,
    prompt: raw?.prompt ? String(raw.prompt).slice(0, 1200) : undefined,
    motionId: /^motion_[a-z0-9]+$/i.test(String(raw?.motionId || '')) ? String(raw.motionId) : undefined,
    narration: raw?.narration ? String(raw.narration).slice(0, 400) : undefined,
    voiceStart: Number.isFinite(Number(raw?.voiceStart)) ? Math.max(0, Number(raw.voiceStart)) : undefined,
  }))
}

export function pipelineInputFromArgs(args: Record<string, unknown>): AnimationPipelineInput {
  const shots = normalizeShots(args.shots)
  if (!shots.length) throw new Error('run_animation_pipeline 需要至少 1 个镜头（shots）。')
  // 逐镜旁白：显式 shotNarration 优先，其次 shots[i].narration。
  const explicitNarration = (args.shotNarration || args.shot_narration) as Record<string, unknown> | undefined
  const shotNarration: Record<string, string> = {}
  for (const shot of shots) {
    const fromMap = explicitNarration?.[shot.id]
    const text = String(fromMap ?? shot.narration ?? '').trim()
    if (text) shotNarration[shot.id] = text
  }
  const polish = args.polish && typeof args.polish === 'object' ? (args.polish as any) : undefined
  const review = args.review && typeof args.review === 'object' ? (args.review as any) : undefined
  return {
    title: String(args.title || '未命名动画').slice(0, 80),
    subtitle: args.subtitle ? String(args.subtitle).slice(0, 160) : undefined,
    shots,
    audio: args.audio ? String(args.audio) : undefined,
    narration: args.narration ? String(args.narration).slice(0, 600) : undefined,
    shotNarration: Object.keys(shotNarration).length ? shotNarration : undefined,
    language: args.language ? String(args.language) : undefined,
    grade: ['auto', 'subtle', 'neutral_punch', 'warm_cinematic', 'none'].includes(String(args.grade))
      ? (args.grade as AnimationPipelineInput['grade'])
      : 'auto',
    aspect_ratio: ['16:9', '9:16', '1:1'].includes(String(args.aspect_ratio))
      ? (args.aspect_ratio as AnimationPipelineInput['aspect_ratio'])
      : '16:9',
    resolution: ['768P', '1080P', '2K', '4K'].includes(String(args.resolution).toUpperCase())
      ? (String(args.resolution).toUpperCase() as AnimationPipelineInput['resolution'])
      : '2K',
    fps: Number(args.fps) || 30,
    asr: args.asr !== false,
    captions: args.captions !== false,
    intro: args.intro !== false,
    review: {
      autoFix: review?.autoFix !== false,
      samples: Number.isFinite(Number(review?.samples)) ? Number(review.samples) : undefined,
    },
    polish: polish
      ? {
          recipes: Array.isArray(polish.recipes) ? polish.recipes.map(String).slice(0, 12) : undefined,
          grain: Number.isFinite(Number(polish.grain)) ? Number(polish.grain) : undefined,
          vignette: Number.isFinite(Number(polish.vignette)) ? Number(polish.vignette) : undefined,
          camera: Number.isFinite(Number(polish.camera)) ? Number(polish.camera) : undefined,
          lightSweep: typeof polish.lightSweep === 'boolean' ? polish.lightSweep : undefined,
          flashCuts: typeof polish.flashCuts === 'boolean' ? polish.flashCuts : undefined,
        }
      : undefined,
  }
}

export async function executePipelineTool(
  call: AgentToolCall,
  conversation: AgentConversation,
): Promise<unknown> {
  if (call.name !== 'run_animation_pipeline') throw new Error(`未知的流水线工具：${call.name}`)
  const input = pipelineInputFromArgs(call.args)
  // 模型漏传 audio 时沿用会话里刚生成的旁白，避免「生成了旁白但成片静音」。
  if (!input.audio && conversation.voiceover?.path) input.audio = conversation.voiceover.path
  if (!input.audio && conversation.voiceover?.url) input.audio = conversation.voiceover.url
  // 旧会话没有 voiceover 字段时，从当前项目音频轨里找最近一条旁白。
  if (!input.audio && conversation.projectId) {
    const project = useEditProjectStore().getProject(conversation.projectId)
    const voiceover = project?.assets
      .filter(
        (asset) =>
          asset.kind === 'audio' &&
          !!asset.url &&
          (asset.name.startsWith('旁白') || /voiceover/i.test(asset.url)),
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    if (voiceover) input.audio = voiceover.path || voiceover.url
  }
  const started = await startAnimationPipeline(input)
  let job = started.job
  const deadline = Date.now() + MAX_WAIT_MS
  while ((job.status === 'queued' || job.status === 'running') && Date.now() < deadline) {
    await sleep(POLL_MS)
    job = await getPipelineJob(started.id)
  }

  if (job.status === 'queued' || job.status === 'running') {
    return {
      ok: false,
      pending: true,
      id: started.id,
      stages: stageSummary(job),
      message: `流水线仍在执行（当前：${job.stage || '排队'}）。用 /local/pipeline/status?id=${started.id} 继续查询，不要重新起一条任务。`,
    }
  }
  if (job.status === 'failed') {
    const failed = job.stages.find((stage) => stage.status === 'failed')
    throw new Error(
      `流水线失败于「${failed?.name || job.stage || '未知阶段'}」：${failed?.detail || job.error || '未知错误'}`,
    )
  }

  const finalFile = job.outputs.final || job.outputs.remotion || job.outputs.rough || ''
  const finalUrl = finalFile ? pipelineFileUrl(started.id, finalFile) : ''
  let attached = false
  if (call.args.attach !== false && finalUrl && conversation.projectId) {
    const projects = useEditProjectStore()
    // 时间轴上已经有这条流水线的分镜片段时，不再叠一条整片：两者范围完全重合，
    // 播放会同时出声（成片自带旁白 + 独立旁白轨），预览也看不出是哪一层在响。
    const project = projects.getProject(conversation.projectId)
    const shotClips = project?.tracks
      .flatMap((track) => track.clips)
      .filter((clip) => clip.kind === 'motion' || (clip.kind === 'video' && /^S\d+/.test(clip.name.trim())))
    if ((shotClips?.length || 0) >= 2) {
      attached = false
    } else {
      const clip = projects.appendAsset(conversation.projectId, {
        name: `${input.title} · 成片`.slice(0, 40),
        kind: 'video',
        url: finalUrl,
        duration: job.report?.duration || undefined,
        source: 'chat',
      }, { duration: job.report?.duration || undefined })
      attached = !!clip
    }
  }

  const degraded = job.stages.filter((stage) => stage.status === 'degraded' || stage.status === 'skipped')
  return {
    ok: true,
    id: started.id,
    status: job.status,
    finalUrl,
    attached,
    files: job.outputs,
    stages: stageSummary(job),
    report: job.report,
    warnings: job.warnings,
    message: [
      `成片已生成：${finalUrl || '（没有可交付文件）'}`,
      job.report
        ? `自检：${job.report.duration}s · ${job.report.width}×${job.report.height} · 字幕 ${job.report.cueCount} 条 · ${
            job.report.motion.static ? '画面偏静止' : `帧差 ${job.report.motion.maxDelta}`
          }${job.report.audioLevel ? ` · 音频峰值 ${job.report.audioLevel.max}dB` : ''}`
        : '',
      job.report?.visual
        ? `视觉审查：${job.report.visual.score} 分（${job.report.visual.status === 'pass' ? '通过' : job.report.visual.status === 'warn' ? '有提醒' : '未通过'}）· ${job.report.visual.checks
            .map((check) => `${check.name}${check.status === 'pass' ? '✓' : check.status === 'warn' ? '!' : '×'}`)
            .join(' ')}${job.report.autoFix ? ` · 已自动修正：${job.report.autoFix}` : ''}`
        : '',
      degraded.length
        ? `注意：${degraded.map((stage) => `${stage.name}=${stage.status}（${stage.detail}）`).join('；')}`
        : '',
      job.report?.issues?.length ? `未达标：${job.report.issues.join('；')}` : '',
      job.report?.notes?.length ? `可后补：${job.report.notes.join('；')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  }
}
