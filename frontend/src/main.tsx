import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// If anything throws while rendering, show a readable message instead of a blank page.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ maxWidth: 520, margin: "80px auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
        <h2>🥔 Oops, the party tripped over something</h2>
        <p>{this.state.error.message}</p>
        <a href={location.pathname}>Start over</a>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
