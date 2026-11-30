'use client'

import { Component, type ReactNode } from 'react'

type Props = { children: ReactNode; label?: string }
type State = { failed: boolean }

/**
 * Local failure boundary for one works sub-section. A malformed music row or a
 * single render bug must not replace the whole profile with the route-level
 * "个人主页暂时无法加载" page.
 */
export class ProfilePanelBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    console.error('[profile-panel-boundary]', {
      label: this.props.label || 'panel',
      message: error.message,
      stack: error.stack,
    })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="profile-v2-more">
        <span>{this.props.label || '该分类'}暂时无法加载</span>
        <button type="button" onClick={() => this.setState({ failed: false })}>重试此分类</button>
      </div>
    )
  }
}
