import { Component, type ReactNode } from "react"

/** An analytics failure must never unmount the player or processing controls. */
export class AnalyticsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <div className="analytics-unavailable" role="alert">
      <p>Analytics could not be displayed.</p>
      <button onClick={() => this.setState({ failed: false })}>Try again</button>
    </div> : this.props.children
  }
}
