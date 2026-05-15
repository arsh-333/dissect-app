# Dissect — Build Plan

## What is this?

A tool that analyzes YouTube comment sections against a creator's claims. User clicks a "Dissect" button injected on YouTube → redirects to dissect.app/video/[videoId] → analysis runs in background → results rendered on that page.

If analysis already exists for a video, it's served from cache instantly. If not, pipeline runs (~20-30 seconds) and user waits on the results page.

---

## Product in one sentence

"Does the audience actually believe what this creator is saying?" — broken down by claim, emotion, unanswered questions, and blind spots.

---

## Stack decision

**Frontend:** Next.js (web app only)  
**Backend + Pipeline:** Python with FastAPI  
**Queue:** BullMQ on Node OR Python's `arq` (Redis-backed) — prefer `arq` to stay in Python  
**Cache:** Redis  
**Database:** PostgreSQL + Prisma (or SQLAlchemy if staying Python)  
**LLM:** Anthropic Claude (claude-sonnet for claims/insights, claude-haiku for bulk classification)  
**Transcript:** `youtube-transcript-api` Python library (more reliable than JS alternatives)  
**Comments:** YouTube Data API v3 (free, needs Google Cloud API key)

Why Python for backend: better `youtube-transcript-api`, `instructor` library for structured LLM outputs, FastAPI is excellent, and the heavy lifting (LLM calls, data processing) is where Python shines. Next.js handles only the UI.

---

## Folder structure

```
dissect/
  extension/          ← Chrome extension (3 files)
    manifest.json
    content.js
    icon.png

  web/                ← Next.js frontend
    app/
      video/[videoId]/
        page.tsx      ← analysis results page

  backend/            ← FastAPI + worker
    main.py           ← FastAPI routes
    worker.py         ← pipeline worker
    pipeline/
      transcript.py
      comments.py
      claims.py
      classify.py
      aggregate.py
      insights.py
      store.py
    models.py         ← Postgres models
    cache.py          ← Redis helpers
```

---

## Part 1: Chrome Extension

### How YouTube video IDs work
YouTube video IDs are permanent 11-character strings. `youtube.com/watch?v=dQw4w9WgXcQ` → videoId is `dQw4w9WgXcQ`. Never changes. This is your cache key everywhere.

### manifest.json
```json
{
  "manifest_version": 3,
  "name": "Dissect",
  "version": "1.0",
  "permissions": ["activeTab"],
  "content_scripts": [{
    "matches": ["*://www.youtube.com/watch*"],
    "js": ["content.js"]
  }]
}
```

`matches` limits the script to YouTube video pages only (not homepage, search, etc).

### content.js
```js
function injectButton() {
  if (document.getElementById('dissect-btn')) return  // don't inject twice

  const videoId = new URLSearchParams(window.location.search).get('v')
  if (!videoId) return

  const btn = document.createElement('button')
  btn.id = 'dissect-btn'
  btn.innerText = 'Dissect'
  btn.onclick = () => window.open(`https://dissect.app/video/${videoId}`, '_blank')

  // YouTube's action bar (like/share buttons row)
  const target = document.querySelector('#top-level-buttons-computed')
  if (target) target.appendChild(btn)
}

// YouTube is a SPA — DOM mutates on navigation without a page reload
// MutationObserver re-runs injectButton every time DOM changes
const observer = new MutationObserver(() => injectButton())
observer.observe(document.body, { childList: true, subtree: true })

injectButton()
```

Key gotcha: YouTube doesn't reload the page when you navigate between videos. Without `MutationObserver`, the button disappears after first navigation and never comes back.

### Loading the extension locally (for dev)
1. Go to `chrome://extensions`
2. Enable "Developer mode" top right
3. Click "Load unpacked" → select your `extension/` folder
4. Visit any YouTube video — button should appear

---

## Part 2: Web App — Next.js

### Page: `/video/[videoId]`

On load, this page does one thing: call the backend and either show cached results or wait for the pipeline.

```
page loads with videoId
  → POST /api/analyze { videoId }
  → response: { status: 'cached', data: {...} }   → render immediately
           OR { status: 'queued', jobId: '...' }   → start polling
  → if queued: poll GET /api/status/[jobId] every 2 seconds
  → when status = 'complete': GET /api/analysis/[videoId] → render
```

Polling every 2s is fine for v1. SSE/websockets are an optimization for later.

---

## Part 3: Backend — FastAPI

### Routes

**POST /analyze**
- Receives `{ videoId }`
- Checks Redis for cached result
- Cache hit → return `{ status: 'cached', data }`
- Cache miss → push job to queue → return `{ status: 'queued', jobId }`

**GET /status/{jobId}**
- Returns current job state: `waiting | active | complete | failed | no_transcript`

**GET /analysis/{videoId}**
- Checks Redis first → falls back to Postgres
- Returns full analysis JSON

### main.py skeleton
```python
from fastapi import FastAPI
from redis import Redis
import arq  # or bullmq via Node subprocess

app = FastAPI()
redis = Redis()

@app.post("/analyze")
async def analyze(body: dict):
    video_id = body["videoId"]
    cached = redis.get(f"analysis:{video_id}")
    if cached:
        return {"status": "cached", "data": json.loads(cached)}
    job_id = await enqueue_job(video_id)
    return {"status": "queued", "jobId": job_id}

@app.get("/status/{job_id}")
async def status(job_id: str):
    # query queue for job state
    ...

@app.get("/analysis/{video_id}")
async def analysis(video_id: str):
    # Redis first, then Postgres
    ...
```

---

## Part 4: The Pipeline — Worker

Runs as a separate process. Picks jobs off the queue and runs all 8 steps sequentially.

### Step 1 — Fetch transcript
```python
from youtube_transcript_api import YouTubeTranscriptApi

def fetch_transcript(video_id):
    try:
        transcript = YouTubeTranscriptApi.get_transcript(video_id)
        return " ".join([t['text'] for t in transcript])
    except Exception:
        return None  # mark as no_transcript, continue with comments only
```

### Step 2 — Fetch comments
Needs a YouTube Data API v3 key. Get one free from Google Cloud Console → enable YouTube Data API v3 → create API key.

```python
import httpx

async def fetch_comments(video_id, api_key, max_comments=1000):
    comments = []
    page_token = None
    
    for _ in range(10):  # 10 pages × 100 = 1000 comments
        params = {
            "part": "snippet",
            "videoId": video_id,
            "order": "relevance",
            "maxResults": 100,
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
            
        async with httpx.AsyncClient() as client:
            res = await client.get(
                "https://www.googleapis.com/youtube/v3/commentThreads",
                params=params
            )
        data = res.json()
        
        for item in data.get("items", []):
            s = item["snippet"]["topLevelComment"]["snippet"]
            comments.append({
                "id": item["id"],
                "text": s["textDisplay"],
                "likeCount": s["likeCount"],
                "publishedAt": s["publishedAt"]
            })
        
        page_token = data.get("nextPageToken")
        if not page_token:
            break
    
    return comments
```

Quota cost: ~30 units for 1000 comments. Daily free quota is 10,000 units. Roughly 333 full analyses per day on free tier.

### Step 3 — Extract claims (LLM call)
Use `instructor` library for structured outputs — it forces Claude to return valid JSON matching your schema.

```python
import anthropic
import instructor
from pydantic import BaseModel

class Claim(BaseModel):
    id: str
    text: str
    type: str  # "factual" | "opinion" | "prediction"

class ClaimsOutput(BaseModel):
    claims: list[Claim]

client = instructor.from_anthropic(anthropic.Anthropic())

def extract_claims(transcript: str) -> list[Claim]:
    result = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=1000,
        messages=[{
            "role": "user",
            "content": f"""Extract the 3-5 core claims from this transcript.
            
Transcript:
{transcript[:8000]}  # truncate to avoid token limits"""
        }],
        response_model=ClaimsOutput
    )
    return result.claims
```

Check DB first — if claims already exist for this videoId, skip the LLM call entirely.

### Step 4 — Classify comments (batched LLM calls)
Most expensive step. 1000 comments / 40 per batch = 25 calls to claude-haiku.

```python
async def classify_batch(claims: list, comments: list) -> list:
    prompt = f"""
Claims:
{json.dumps([c.dict() for c in claims])}

Comments to classify (40):
{json.dumps(comments)}

For each comment return:
{{ "id": comment_id, "claimIds": [ids it references], "stance": "agree|disagree|neutral", "emotion": "outrage|skepticism|support|confusion|humor|apathy", "quality": "substantive|low_effort|spam" }}
"""
    result = client.messages.create(
        model="claude-haiku-4-5-20251001",  # cheap + fast for bulk
        max_tokens=2000,
        messages=[{"role": "user", "content": prompt}],
        response_model=ClassifiedBatch
    )
    return result.classifications

# Run all batches — limit concurrency to avoid rate limits
import asyncio
semaphore = asyncio.Semaphore(5)  # max 5 parallel calls

async def classify_all_comments(claims, comments):
    batches = [comments[i:i+40] for i in range(0, len(comments), 40)]
    
    async def classify_with_limit(batch):
        async with semaphore:
            return await classify_batch(claims, batch)
    
    results = await asyncio.gather(*[classify_with_limit(b) for b in batches])
    return [item for batch in results for item in batch]
```

### Step 5 — Aggregate (pure logic, no LLM)
```python
def aggregate(claims, classified_comments):
    results = {}
    
    for claim in claims:
        matching = [c for c in classified_comments if claim.id in c['claimIds']]
        total = len(matching) or 1
        
        results[claim.id] = {
            "agree_pct": len([c for c in matching if c['stance'] == 'agree']) / total,
            "disagree_pct": len([c for c in matching if c['stance'] == 'disagree']) / total,
            "neutral_pct": len([c for c in matching if c['stance'] == 'neutral']) / total,
        }
    
    all_emotions = [c['emotion'] for c in classified_comments]
    emotion_dist = {e: all_emotions.count(e) / len(all_emotions) for e in set(all_emotions)}
    
    quality_score = len([c for c in classified_comments if c['quality'] == 'substantive']) / len(classified_comments)
    
    unanswered = [c for c in classified_comments if not c['claimIds'] and '?' in c.get('text','')]
    
    return {
        "per_claim": results,
        "emotion_distribution": emotion_dist,
        "quality_score": quality_score,
        "unanswered_questions": unanswered[:10],
        "alignment_score": sum(r['agree_pct'] for r in results.values()) / len(results)
    }
```

### Step 6 — Generate insights (2 more LLM calls)
```python
def generate_insights(claims, aggregated, video_category):
    # Call A — blind spots
    blind_spots = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=500,
        messages=[{"role": "user", "content": f"""
Claims made: {claims}
Comment topics: {aggregated['emotion_distribution']}
Video category: {video_category}

What 1-2 relevant angles did NEITHER the creator nor commenters discuss?
"""}]
    )
    
    # Call B — consensus gap
    consensus_gap = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=200,
        messages=[{"role": "user", "content": f"""
Claims and agreement data: {aggregated['per_claim']}

Write ONE sentence summarizing the creator-audience relationship.
"""}]
    )
    
    return {
        "blind_spots": blind_spots.content[0].text,
        "consensus_gap": consensus_gap.content[0].text
    }
```

### Step 7 — Store results
```python
async def store(video_id, full_analysis):
    # Write to Postgres (permanent)
    await db.analyses.upsert(
        where={"videoId": video_id},
        data={"fullJson": json.dumps(full_analysis)}
    )
    
    # Write to Redis with TTLs
    redis.setex(f"analysis:{video_id}", 86400, json.dumps(full_analysis))    # 24h
    redis.setex(f"claims:{video_id}", 604800, json.dumps(full_analysis['claims']))  # 7d
    redis.setex(f"widget:{video_id}", 21600, json.dumps({                    # 6h
        "alignment": full_analysis['alignment_score'],
        "count": full_analysis['comment_count']
    }))
```

---

## Database schema

```sql
-- Videos
CREATE TABLE videos (
  video_id VARCHAR(11) PRIMARY KEY,
  title TEXT,
  channel_name TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Full analysis results
CREATE TABLE analyses (
  id SERIAL PRIMARY KEY,
  video_id VARCHAR(11) REFERENCES videos(video_id),
  full_json JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Claims (cached separately, never change for a video)
CREATE TABLE claims (
  id VARCHAR PRIMARY KEY,
  video_id VARCHAR(11) REFERENCES videos(video_id),
  text TEXT,
  type VARCHAR(20)
);

-- Job tracking
CREATE TABLE jobs (
  job_id VARCHAR PRIMARY KEY,
  video_id VARCHAR(11),
  status VARCHAR(20),  -- queued | active | complete | failed | no_transcript
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);
```

---

## Redis key reference

| Key | Value | TTL |
|-----|-------|-----|
| `analysis:{videoId}` | Full analysis JSON | 24 hours |
| `claims:{videoId}` | Claims array only | 7 days |
| `widget:{videoId}` | `{ alignment, count }` | 6 hours |

---

## Environment variables needed

```bash
ANTHROPIC_API_KEY=
YOUTUBE_API_KEY=         # from Google Cloud Console
DATABASE_URL=            # postgres connection string
REDIS_URL=               # redis connection string
NEXT_PUBLIC_API_URL=     # your FastAPI backend URL
```

---

## Build order (do this, in this order)

**Week 1 — Something real you can see**
1. Chrome extension — button shows up on YouTube, click opens `localhost:3000/video/[videoId]`
2. Next.js page at `/video/[videoId]` — just shows the videoId for now
3. FastAPI with `/analyze` endpoint — hardcoded mock response
4. Connect them — page calls backend, backend returns mock, page renders mock

**Week 2 — Real data, no LLM yet**
5. Add transcript fetch (youtube-transcript-api)
6. Add comments fetch (YouTube Data API)
7. Store raw data in Postgres, see it in the DB

**Week 3 — LLM pipeline**
8. Claims extraction — first real LLM call
9. Comment classification — the expensive batched step
10. Aggregation logic
11. Insights generation

**Week 4 — Wire it all together**
12. Redis caching — serve from cache on repeat visits
13. Job status polling — frontend shows progress while pipeline runs
14. Real UI on the analysis page
15. Deploy

---

## Tricky things to watch out for

**YouTube SPA navigation** — YouTube doesn't reload the page between videos. Your MutationObserver in content.js handles this but test it carefully. Navigate between 5-6 videos rapidly and make sure the button always appears correctly and the videoId is always right.

**Comment classification concurrency** — 25 parallel LLM calls will hit rate limits if uncapped. The `asyncio.Semaphore(5)` in Step 4 above limits to 5 concurrent calls. Tune this number based on your API tier.

**LLM returning bad JSON** — even with `instructor`, occasionally outputs are malformed. Wrap every LLM call in try/except and have a fallback (skip the comment, log it, don't crash the whole job).

**Videos with <40 comments** — your batching code needs to handle this. Single call, don't crash.

**Duplicate jobs** — if two users click Dissect on the same video at the same time, you'll queue two jobs. Before enqueuing, check if a job for that videoId already exists and is active. If yes, return that jobId instead.

**YouTube quota** — 10,000 units/day free. ~30 units per analysis = ~333 analyses/day. Monitor this. Cache aggressively. Don't re-fetch comments if they're already in DB.

---

## What this looks like working

1. User on YouTube video → sees "Dissect" button
2. Clicks → new tab opens at `dissect.app/video/abc123`
3. If cached: analysis renders in <1 second
4. If not cached: page shows "Analyzing... extracting claims → classifying 1000 comments → generating insights" with progress
5. ~20-30 seconds later: full analysis renders
6. Second user who clicks Dissect on same video: instant, served from Redis cache
