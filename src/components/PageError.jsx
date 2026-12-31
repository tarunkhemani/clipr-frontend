import { Component } from "react";
import { isStale, reloadOnce } from "../staleFiles.js";

// Without this, one failed page file or one unexpected value leaves an empty black page.
export class PageError extends Component {
  state = { error: null, reloading: false };

  static getDerivedStateFromError(error) {
    return { error, reloading: isStale(error) };
  }

  async componentDidCatch(error) {
    if (isStale(error) && !await reloadOnce()) this.setState({ reloading: false });
  }

  componentDidUpdate(previous) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null, reloading: false });
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    if (reloading) return <p className="project-notice page-error" role="status">Loading the newest version of Clipr…</p>;
    return <section className="project-notice page-error" role="alert">
      <h1>{isStale(error) ? "This page needs a reload" : "This page stopped working"}</h1>
      <p>{isStale(error) ? "Clipr was updated or the connection dropped while this tab was open."
        : "Something on this page went wrong."} Your saved projects and running jobs are not affected.</p>
      <div className="job-actions">
        <button type="button" className="project-button" onClick={() => location.reload()}>Reload page</button>
        <a className="project-back" href="/">Go to projects</a>
      </div>
    </section>;
  }
}
