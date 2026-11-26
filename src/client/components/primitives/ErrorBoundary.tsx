import { Component, type ComponentChildren } from "preact";

interface ErrorBoundaryProps {
  children: ComponentChildren;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * 兜底捕获渲染异常，避免单组件崩溃导致整页白屏。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error("放映室界面异常：", error);
  }

  handleReset = (): void => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main class="search-page">
        <section class="card error-boundary-card" role="alert">
          <span class="card-sticker" aria-hidden="true">SANCTUARY</span>
          <h2>放映室出了点小状况</h2>
          <p class="error-boundary-detail">
            {this.state.error.message || "页面渲染遇到意外错误，可以尝试恢复或刷新页面。"}
          </p>
          <div class="error-boundary-actions">
            <button
              type="button"
              class="btn btn-primary"
              onClick={this.handleReset}
            >
              重试恢复
            </button>
            <button
              type="button"
              class="btn btn-ghost"
              onClick={() => window.location?.reload?.()}
            >
              刷新页面
            </button>
          </div>
        </section>
      </main>
    );
  }
}
