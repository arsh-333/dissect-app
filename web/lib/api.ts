export type Claim = {
  id: string;
  text: string;
  agree: number;
  disagree: number;
  neutral: number;
};

export type AnalysisData = {
  videoId: string;
  claims: Claim[];
  consensusGap: string;
  alignmentScore: number;
  qualityScore: number;
};

export type AnalyzeResponse =
  | { status: "cached"; data: AnalysisData }
  | { status: "queued"; jobId: string };

export type JobStatus = {
  status: "queued" | "active" | "complete" | "failed" | "missing";
  jobId: string;
};

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export async function requestAnalysis(videoId: string): Promise<AnalyzeResponse> {
  const response = await fetch(`${API_BASE_URL}/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ videoId }),
  });

  if (!response.ok) {
    throw new Error("Failed to request analysis");
  }

  return response.json();
}

export async function fetchJobStatus(jobId: string): Promise<JobStatus> {
  const response = await fetch(`${API_BASE_URL}/status/${jobId}`);
  if (!response.ok) {
    throw new Error("Failed to fetch job status");
  }
  return response.json();
}

export async function fetchAnalysis(videoId: string): Promise<AnalysisData> {
  const response = await fetch(`${API_BASE_URL}/analysis/${videoId}`);
  if (!response.ok) {
    throw new Error("Failed to fetch analysis");
  }
  return response.json();
}
