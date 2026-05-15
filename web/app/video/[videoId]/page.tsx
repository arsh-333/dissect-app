"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { AnalysisData, fetchAnalysis, fetchJobStatus, requestAnalysis } from "@/lib/api";

type ViewState =
  | { type: "loading"; detail: string }
  | { type: "error"; detail: string }
  | { type: "ready"; analysis: AnalysisData };

export default function VideoAnalysisPage() {
  const params = useParams<{ videoId: string }>();
  const videoId = params.videoId;
  const [state, setState] = useState<ViewState>({ type: "loading", detail: "Starting analysis" });

  useEffect(() => {
    let cancelled = false;
    let intervalId: number | undefined;

    async function load() {
      try {
        const initial = await requestAnalysis(videoId);
        if (cancelled) {
          return;
        }

        if (initial.status === "cached") {
          setState({ type: "ready", analysis: initial.data });
          return;
        }

        setState({ type: "loading", detail: "Queued job. Waiting for worker" });

        intervalId = window.setInterval(async () => {
          try {
            const status = await fetchJobStatus(initial.jobId);
            if (cancelled) {
              if (intervalId) {
                window.clearInterval(intervalId);
              }
              return;
            }

            if (status.status === "active") {
              setState({ type: "loading", detail: "Analyzing comments and generating output" });
            }

            if (status.status === "complete") {
              if (intervalId) {
                window.clearInterval(intervalId);
              }
              const analysis = await fetchAnalysis(videoId);
              if (!cancelled) {
                setState({ type: "ready", analysis });
              }
            }

            if (status.status === "failed" || status.status === "missing") {
              if (intervalId) {
                window.clearInterval(intervalId);
              }
              if (!cancelled) {
                setState({ type: "error", detail: "The analysis job did not finish successfully." });
              }
            }
          } catch (error) {
            if (intervalId) {
              window.clearInterval(intervalId);
            }
            if (!cancelled) {
              setState({
                type: "error",
                detail: error instanceof Error ? error.message : "Unexpected polling error",
              });
            }
          }
        }, 2000);
      } catch (error) {
        if (!cancelled) {
          setState({
            type: "error",
            detail: error instanceof Error ? error.message : "Unexpected request error",
          });
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
      if (intervalId) {
        window.clearInterval(intervalId);
      }
    };
  }, [videoId]);

  return (
    <main>
      <section className="hero">
        <span className="eyebrow">Video Analysis</span>
        <h1 className="headline">{videoId}</h1>
        <p className="subcopy">
          This page is the first usable product surface: open from the extension, hit the backend,
          and either show a cached analysis or wait for a queued job to complete.
        </p>
      </section>

      <div className="stack">
        <Link href="/" className="muted">
          Back to project overview
        </Link>

        {state.type === "loading" ? (
          <section className="panel stack">
            <span className="status">In progress</span>
            <h2>Preparing the analysis</h2>
            <p className="muted">{state.detail}</p>
          </section>
        ) : null}

        {state.type === "error" ? (
          <section className="panel stack">
            <h2>Analysis unavailable</h2>
            <p className="muted">{state.detail}</p>
          </section>
        ) : null}

        {state.type === "ready" ? (
          <>
            <section className="metrics">
              <article className="metric">
                <span className="muted">Alignment score</span>
                <strong>{Math.round(state.analysis.alignmentScore * 100)}%</strong>
              </article>
              <article className="metric">
                <span className="muted">Comment quality</span>
                <strong>{Math.round(state.analysis.qualityScore * 100)}%</strong>
              </article>
            </section>

            <section className="panel stack">
              <h2>Consensus gap</h2>
              <p className="subcopy">{state.analysis.consensusGap}</p>
            </section>

            <section className="panel stack">
              <h2>Claims</h2>
              <div className="claims">
                {state.analysis.claims.map((claim) => (
                  <article className="claim" key={claim.id}>
                    <strong>{claim.text}</strong>
                    <div className="bar-row">
                      <div className="bar-track">
                        <div className="agree" style={{ width: `${claim.agree * 100}%` }} />
                        <div className="disagree" style={{ width: `${claim.disagree * 100}%` }} />
                        <div className="neutral" style={{ width: `${claim.neutral * 100}%` }} />
                      </div>
                      <span className="muted">
                        Agree {Math.round(claim.agree * 100)}% | Disagree {Math.round(claim.disagree * 100)}% | Neutral {Math.round(claim.neutral * 100)}%
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
