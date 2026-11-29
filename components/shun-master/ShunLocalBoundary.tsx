'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = {
  /** 出现在诊断里的边界名称，便于区分结果弹窗/记录列表等来源。 */
  label: string
  /** 新一次业务操作时用于重置边界，避免上一次错误一直占位。 */
  resetKey?: string
  fallback: ReactNode
  children: ReactNode
}

type State = { failed: boolean; resetKey?: string }

/**
 * 顺大师局部错误边界：结果弹窗、记录列表等非核心子组件渲染异常时只降级
 * 该区域，绝不把已经确认成功的顺取带回 app/error.tsx 的全局兜底页。
 */
export class ShunLocalBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) {
      return { failed: false, resetKey: props.resetKey }
    }
    return null
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    try {
      // 受控诊断：只记录错误类型与边界名，原始堆栈由调用方按需写入诊断环。
      console.error('[shun-local-boundary]', this.props.label, error?.name || 'Error', info?.componentStack || '')
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('ecfc-shun-boundary-error', {
          detail: { label: this.props.label, name: error?.name || 'Error', stack: error?.stack || '' },
        }))
      }
    } catch {
      /* 诊断失败不影响降级渲染 */
    }
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
