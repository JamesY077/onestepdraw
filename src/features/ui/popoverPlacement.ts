/**
 * 弹出面板的视口收边。
 *
 * 剪辑台右侧对话面板很窄，Agent 菜单按左对齐会顶出窗口右边界，被页面 overflow 裁掉，
 * 看起来就是“菜单显示不全”。这里只做纯计算，组件负责测量并传入尺寸。
 */

export interface PopoverPlacementInput {
  /** 触发按钮相对视口的矩形。 */
  button: { top: number; right: number; bottom: number; left: number }
  /** 菜单锚点（按钮外层容器）相对视口的左边界。 */
  anchorLeft: number
  /** 菜单实际宽度（未收边前）。 */
  menuWidth: number
  /** 菜单实际高度；0 表示还没测量到，按最小高度处理。 */
  menuHeight: number
  viewportWidth: number
  viewportHeight: number
  /** 贴在按钮左边还是右边。 */
  align: 'left' | 'right'
  margin?: number
  gap?: number
}

export interface PopoverPlacement {
  left: string
  right: string
  top: string
  bottom: string
  maxHeight: string
  maxWidth: string
}

const DEFAULT_MARGIN = 12
const DEFAULT_GAP = 8
const MIN_MENU_HEIGHT = 180

export function placePopover(input: PopoverPlacementInput): PopoverPlacement | null {
  const margin = input.margin ?? DEFAULT_MARGIN
  const gap = input.gap ?? DEFAULT_GAP
  const availableWidth = Math.max(160, input.viewportWidth - margin * 2)
  const width = Math.min(input.menuWidth || 0, availableWidth)
  if (!width) return null
  const height = Math.max(0, input.menuHeight || 0)

  const desired = input.align === 'right'
    ? input.button.right - input.anchorLeft - width
    : input.button.left - input.anchorLeft
  const minLeft = margin - input.anchorLeft
  const maxLeft = input.viewportWidth - margin - width - input.anchorLeft
  const left = Math.max(minLeft, Math.min(maxLeft, desired))

  const spaceAbove = input.button.top - margin - gap
  const spaceBelow = input.viewportHeight - input.button.bottom - margin - gap
  // 上方够放（或上方更宽裕）就向上展开，否则翻到下方，避免贴顶被裁。
  const openAbove = spaceAbove >= Math.min(height, 240) || spaceAbove >= spaceBelow
  const room = Math.max(
    MIN_MENU_HEIGHT,
    Math.min(openAbove ? spaceAbove : spaceBelow, Math.round(input.viewportHeight * 0.58)),
  )

  return {
    left: `${Math.round(left)}px`,
    right: 'auto',
    top: openAbove ? 'auto' : `calc(100% + ${gap}px)`,
    bottom: openAbove ? `calc(100% + ${gap}px)` : 'auto',
    maxHeight: `${Math.round(room)}px`,
    maxWidth: `${Math.round(availableWidth)}px`,
  }
}
