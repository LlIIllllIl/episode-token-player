import { Component, type ComponentChildren } from "preact";
import { CircleAlert } from "lucide-preact";
import { Button } from "./Button";

interface ErrorBoundaryProps {
  children: ComponentChildren;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error("放映室界面异常：", error);
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main class="app-main">
        <div class="view-container">
          <section class="empty-state" role="alert">
            <span class="empty-icon" aria-hidden="true">
              <CircleAlert size={26} strokeWidth={1.5} />
            </span>
            <div class="type-title-md">放映室出了点小状况</div>
            <p class="type-caption">
              {this.state.error.message || "页面渲染遇到意外错误，可以尝试恢复或刷新页面。"}
            </p>
            <div class="chip-row">
              <Button variant="primary" onClick={this.handleReset}>重试恢复</Button>
              <Button
                variant="ghost"
                onClick={() => globalThis.location?.reload?.()}
              >
                刷新页面
              </Button>
            </div>
          </section>
        </div>
      </main>
    );
  }
}
