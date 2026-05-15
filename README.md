# Dissect

Dissect turns YouTube comments from noise into signal.

This repository contains the first end-to-end setup for the product described in `product-overview.md` and `dissect-build-plan.md`:

1. A Chrome extension injects a `Dissect` button on YouTube watch pages.
2. Clicking it opens a web page for `/video/[videoId]`.
3. The web app calls a backend API.
4. The backend checks cache or enqueues a background job.
5. A worker processes the job and stores a mock analysis result.

This setup is intentionally mock-first. It proves the product loop before transcript fetches, YouTube API calls, or LLM work are added.

## Why This Architecture

### Why a web app at all?

The extension is just the trigger surface. The actual product needs a dedicated page for:

1. shareable result URLs
2. richer analysis UI
3. future vote collection
4. public pages and share cards

### Why Next.js for the web app?

Next.js is not required for the analysis logic, but it is a good fit for the product surface:

1. native routing for `/video/[videoId]`
2. easy future support for public share pages and metadata
3. clean path to server rendering if analysis pages become indexable or share-driven
4. one framework for app UI, landing pages, and future authenticated flows

If the product stays purely extension-driven forever, a Vite app would also work. For this repo, Next.js is chosen because the product already points toward shareable public analysis pages.

### Why FastAPI?

FastAPI is used because the backend and pipeline are Python-first:

1. transcript libraries are stronger in Python
2. the eventual LLM pipeline is easier to build in Python
3. async request handling is straightforward
4. FastAPI keeps the HTTP layer small and explicit

### Why Redis?

Redis has three distinct jobs in this system:

1. cache hot analysis results for repeat visits
2. hold short-lived job state for polling
3. back the `arq` queue

Redis is not the source of truth. It is the speed and coordination layer.

### Why Postgres?

Postgres is the long-term system of record for:

1. videos
2. analyses
3. extracted claims
4. jobs
5. votes

It also supports `JSONB`, which is useful because parts of the analysis output are naturally semi-structured.

### Why no NoSQL database in v1?

We do not need a NoSQL database yet.

Postgres already covers what v1 needs:

1. relational durability
2. flexible JSON storage via `JSONB`
3. easy querying and indexing
4. simpler operations than introducing another database

We should only add NoSQL later if real scale or access patterns demand it.

### Why `arq` for the queue?

`arq` is the v1 queue choice because it keeps the system simple while still giving us real backpressure control.

Benefits:

1. fully Python-native
2. Redis-backed, so no extra queue service in v1
3. simple worker model
4. good fit for controlled concurrency and background jobs

This is enough for the first production shape. If the system later needs stronger delivery guarantees or more complex scaling, the queue layer can move to something like SQS without changing the product flow.

### Why async jobs instead of synchronous analysis?

Running the whole analysis inside the request path would be the wrong design because the expensive steps are slow and bursty:

1. transcript fetch
2. comments fetch
3. multiple LLM calls
4. aggregation and insight generation

Async processing gives us:

1. better latency for the user-facing API
2. bounded concurrency
3. fewer cascading failures during traffic spikes
4. a clean way to avoid duplicate work per `videoId`

## V1 System Design

### Components

1. `extension/`
   Opens the Dissect web page from a YouTube watch page.
2. `web/`
   Next.js app that renders `/video/[videoId]` and polls the backend.
3. `backend/`
   FastAPI app that accepts analysis requests and reads cached results.
4. `worker`
   `arq` worker that simulates the analysis pipeline in the background.
5. `Redis`
   Cache, job state, dedupe helpers, and `arq` queue backend.
6. `Postgres`
   Persistent store. The scaffold includes the data model shape, but the initial loop still returns mock analysis.

### Request flow

1. User opens a YouTube video.
2. Extension injects a `Dissect` button.
3. Click opens `http://localhost:3000/video/[videoId]`.
4. Web app calls `POST /analyze`.
5. API checks Redis for `analysis:{videoId}`.
6. If cached, it returns the result immediately.
7. If not cached, it checks whether a job is already active for the same `videoId`.
8. If no job exists, it enqueues one in `arq`.
9. Web app polls `GET /status/{jobId}`.
10. Worker writes mock analysis into Redis and marks the job complete.
11. Web app fetches `GET /analysis/{videoId}` and renders the result.

### Backpressure strategy

This is a core architectural decision.

The system protects itself by:

1. never running analysis inline in the API request
2. keeping one in-flight job per `videoId`
3. using the queue to smooth demand spikes
4. using Redis cache to avoid repeat work
5. leaving room for concurrency caps inside the worker when real transcript/comment/LLM steps are added

## Current Repo Layout

```text
dissect-app/
  backend/
    app/
      main.py
      worker.py
      cache.py
      config.py
      db.py
      models.py
      queue.py
      schemas.py
    requirements.txt
  extension/
    manifest.json
    content.js
  web/
    app/
      page.tsx
      layout.tsx
      globals.css
      video/[videoId]/page.tsx
    lib/
      api.ts
    package.json
    tsconfig.json
    next.config.ts
  docker-compose.yml
  product-overview.md
  dissect-build-plan.md
```

## Local Development

### 1. Start Redis and Postgres

```bash
docker compose up -d
```

### 2. Create local env files

Use the example files as the starting point for local configuration:

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp web/.env.local.example web/.env.local
```

### 3. Run the backend API

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 4. Run the worker

```bash
cd backend
source .venv/bin/activate
arq app.worker.WorkerSettings
```

### 5. Run the web app

```bash
cd web
npm install
npm run dev
```

### 6. Load the extension

1. Open `chrome://extensions`
2. Enable Developer mode
3. Click `Load unpacked`
4. Select the `extension/` folder
5. Open any YouTube watch page

## Environment Variables

### Backend

```bash
REDIS_URL=redis://localhost:6379/0
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/dissect
CORS_ORIGINS=http://localhost:3000
```

### Web

```bash
NEXT_PUBLIC_API_URL=http://localhost:8000
```

## What is intentionally not built yet

This setup does not yet include:

1. transcript fetching
2. YouTube comments fetching
3. LLM claim extraction
4. comment classification
5. final analysis persistence to Postgres
6. auth or user voting

Those come after the end-to-end loop is stable.

## Future evolution

If v1 works and traffic grows, the likely next upgrades are:

1. real transcript and comment ingestion
2. actual analysis pipeline in the worker
3. Postgres-backed analysis storage
4. richer job status progress
5. share cards and metadata pages
6. queue abstraction upgrade if `arq` becomes limiting
