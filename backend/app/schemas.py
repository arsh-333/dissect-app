from typing import Literal

from pydantic import BaseModel


class AnalyzeRequest(BaseModel):
    videoId: str


class ClaimResult(BaseModel):
    id: str
    text: str
    agree: float
    disagree: float
    neutral: float


class AnalysisData(BaseModel):
    videoId: str
    claims: list[ClaimResult]
    consensusGap: str
    alignmentScore: float
    qualityScore: float


class AnalyzeCachedResponse(BaseModel):
    status: Literal["cached"]
    data: AnalysisData


class AnalyzeQueuedResponse(BaseModel):
    status: Literal["queued"]
    jobId: str


class JobStatusResponse(BaseModel):
    status: Literal["queued", "active", "complete", "failed", "missing"]
    jobId: str
