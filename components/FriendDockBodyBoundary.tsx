'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { recordFriendDockDiag } from '@/lib/friend-dock-diagnostics'

type Props = {
  children: ReactNode
  onRetry?: () => void
}

type State = { failed: boolean }

/**
 * 活跃症主体局部错误边界：好友列表 / 通知相关子组件渲染异常时只降级主体，
 * 顶部操作栏、关闭按钮和未读数量继续可用，避免整个 E 院页面被拖入全局错误页。
 */
export class FriendDockBodyBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordFriendDockDiag('render-error', {
      boundary: 'friend-dock-body',
      errorName: error?.name || 'Error',
      errorStack: info?.componentStack || error?.stack || '',
    })
  }

  private retry = () => {
    this.setState({ failed: false })
    this.props.onRetry?.()
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div className="friend-dock-body friend-dock-body-fallback" role="alert">
        <div className="friend-dock-state is-error">
          <strong>活跃症内容暂时无法显示</strong>
          <p>可以重试；顶部操作栏和关闭按钮仍然可用。</p>
          <button type="button" onClick={this.retry}>重新加载</button>
        </div>
      </div>
    )
  }
}
