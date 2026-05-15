export default function HomePage() {
  return (
    <main>
      <section className="hero">
        <span className="eyebrow">Dissect</span>
        <h1 className="headline">Does the audience actually buy what the creator is saying?</h1>
        <p className="subcopy">
          Load the Chrome extension, open a YouTube video, click the Dissect button, and land on a
          shareable analysis page for that video.
        </p>
      </section>

      <section className="panel stack">
        <h2>Current setup</h2>
        <p className="muted">
          The first loop is intentionally mock-first: the web app requests an analysis, the backend
          either serves cached data or enqueues a background job, and the worker writes a mock result.
        </p>
        <p className="muted">Try opening `/video/dQw4w9WgXcQ` once the backend and worker are running.</p>
      </section>
    </main>
  );
}
