# <img src="frontend/public/logo.svg" width="36" height="36" align="top" alt=""> Crossread

**An AI analyst that answers questions across Jira, Notion and Gmail, and cites its sources.**

Ask *"Why was the payment integration delayed and how did it affect the launch date?"* and Crossread investigates on its own. It reads the blocked tickets in Jira, finds the vendor named only in a Notion plan, digs the root cause out of a Gmail thread, and returns the full chain with citations back to each source. You can watch each step live as it happens.

**Live:** https://crossread-app.vercel.app (sign in with Google or email, bring your own OpenAI key)

![Crossread landing page showing a sample run with its tool calls and citations](docs/screenshot.jpg)

## Highlights

- **Hand-written agent loop in Go.** Plan, call a tool, observe, repeat, with no agent framework. It handles repeated tool calls, token budgets, context compaction, and failing honestly when every source is down.
- **Traceable runs.** LLM calls, tool calls and retrieved documents are stored as an event stream and sent to the browser over SSE. The trace panel shows the agent move from Jira to Notion to Gmail. Reopen a chat later and the full trace is still there, or pick up a run that is still going.
- **Built to say "I don't know".** The agent is told to answer only from what it found, and drafts get a completeness check before they are returned. On a 20-case evaluation suite, tuning moved correctness from 55% to **85%** and faithfulness from 70% to **95%**, with no made-up answers on the negative cases.
- **Human-approved write actions.** Crossread can propose emails, Jira changes and Notion pages, but nothing is sent until a person approves it. The paused run holds no worker and resumes from its event log.
- **One binary, one database.** The API server, job queue and agent run in a single Go process. One Postgres holds the relational data, the vectors (pgvector) and the job queue (River).

## What you can do

- **Ask across sources.** Pick which of Jira, Notion and Gmail a question may use. Citation chips open the source title, a snippet and a link to the original.
- **Approve, edit or decline writes** in the chat, then open the result from the link under the answer. The **Actions** page keeps the record of what was proposed, what was approved and what happened. Proposals expire after 24 hours.
- **Open any step of the trace** to see its full input, what came back and the sources it found.
- **Organise chats.** Search, pin, rename and delete them from the sidebar.
- **Connect your own accounts**, or try the read-only demo workspace if the deployment has one.
- **Browse the index.** With a demo index in place, the **Sources** page lists the documents behind the knowledge base.

| Source | Reads | Writes, after approval |
|---|---|---|
| Jira | projects, issue search, issues, comments, history | create, update, comment, change status |
| Notion | page search, page content | create a page, append to a page |
| Gmail | message search, messages | send an email, create a draft |
| Knowledge base | semantic search over the indexed demo documents | none |

There is no delete tool, and Notion writes never change existing content.

## Architecture

![Crossread architecture: a Next.js website, one Go program with the API, job workers and agent loop, one PostgreSQL database, and the OpenAI, Jira, Notion and Gmail APIs](docs/architecture/architecture.svg)

Three things run: the website on Vercel, one Go program on Render, and one PostgreSQL database on Neon.

1. The browser sends a question. The API saves the message, the run and its job in one transaction and replies `202` with the run id.
2. A River worker picks up the job and starts the agent loop.
3. The model picks a tool, Crossread runs it and feeds the result back, until there is enough to answer.
4. Every step is saved to `run_events` and streamed to the browser over SSE.
5. A separate pass adds citations. Code drops any that point to a source the run never opened.

### The agent loop

![Agent loop: shrink old results if needed, ask the model, run its tool calls, repeat up to 12 steps, check the first draft once, then add citations](docs/architecture/agent-loop.svg)

There are 18 tools: 10 read and 8 propose a change. A run is bounded: at most 12 steps, 15 seconds per tool call with one retry, and a budget of about 80,000 tokens that compacts older results. Repeated tool calls are served from a cache. A failed tool call goes back to the model as text, so it can try another way. At the limit, the model answers with what it has.

### Changes that need approval

![Approval flow: the agent proposes, the run pauses, a person approves, a separate job performs the write, and the run resumes](docs/architecture/approval.svg)

The agent loop only holds tools that return a proposal, never the code that performs a write. Approval is one conditional update that checks the owner, the status and the 24-hour limit together. A separate job then claims the action before calling the other service, so an approved change is sent at most once.

### Knowledge base

![Search by meaning: documents are split into chunks, embedded and stored in pgvector, then the closest chunks are found for a question](docs/architecture/rag.svg)

The index covers the demo workspace only. It is a snapshot, so the agent uses it to find a document and reads current facts, such as a status or a due date, from the live tools.

The `.excalidraw` files next to the images in [`docs/architecture`](docs/architecture) can be edited at excalidraw.com.

### Safety

- **Tool output is untrusted.** It is fenced off in the prompt, and the agent can only propose a write, never perform one.
- **Approved writes are not repeated blindly.** If a create or send fails without a clear answer, it is marked failed with a note that it may have gone through, instead of being sent again.
- **Writes are off by default.** Each user turns them on per source, and they are never available on the demo workspace. Limits are 20 writes and 30 runs per user per hour by default.
- **Credentials are encrypted** with AES-256-GCM: OpenAI keys, pasted tokens and OAuth tokens.
- **Sign-in is rate limited.** Five wrong passwords within 15 minutes lock that address until the oldest one ages out. The count is kept in memory, per server instance.
- **Internal hosts are refused.** When deployed, a user-supplied Jira address is checked again at connection time, so it cannot resolve to a private network.

## Evaluation

A 20-case ground-truth suite (single-hop, multi-hop, cross-source and negative cases), graded by LLM judges plus mechanical checks:

| metric | baseline | after tuning | threshold |
|---|---|---|---|
| correctness | 55% | **85%** | ≥ 80% ✓ |
| faithfulness | 70% | **95%** | ≥ 85% ✓ |
| negative honesty | 3/3 | **3/3** | zero hallucinated answers ✓ |
| citation source accuracy | 85% | 75% | informative |
| citation support | 60% | 65% | informative |
| efficiency | 80% | 90% | informative |

These are single-run numbers from a suite that was also used for tuning, with about ±10 points of run-to-run variance. Full-suite runs are stored keyed by git SHA, so results can be compared over time; `make eval` reports the rates and does not fail below a threshold. A full pass costs about $2 in OpenAI spend.

## Tech stack

- **Backend:** Go, Chi, pgx + sqlc, goose migrations, River job queue, openai-go
- **Data:** PostgreSQL 16 with pgvector
- **Models:** `gpt-4o` for the agent and eval judges, `gpt-4o-mini` for summaries, `text-embedding-3-small` for search
- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS
- **Integrations:** Jira Cloud, Notion and Gmail APIs (OAuth for Gmail; OAuth or a pasted token for Jira and Notion), Google or email/password sign-in, account emails over SMTP or Brevo
- **Testing:** table-driven Go tests, frontend tests, GitHub Actions CI, LLM-judged eval suite

## Running locally

### Prerequisites

The quickstart takes about 15 minutes **once you have these in hand** (allow an evening if you're creating them from scratch). **[`setup.md`](docs/setup.md) is the click-by-click guide to obtaining every credential below**, including what goes wrong and why:

- **Docker + Docker Compose**, **Go 1.26+**, **Node 22.12+**, `make`
- **goose**, used by `make migrate` and the tests: `go install github.com/pressly/goose/v3/cmd/goose@v3.27.3`
- **OpenAI API key** — the server's own key is optional and used for indexing, the knowledge base and `make eval`; each signed-in user adds their own key in the UI for chat (bring-your-own-key)
- **Jira** — an Atlassian Cloud site (free plan works) with the Jira product installed, plus an API token from id.atlassian.com
- **Notion** — a free workspace with an internal integration (notion.so/my-integrations); share a parent page with the integration
- **Google Cloud project** with the Gmail API enabled and an OAuth consent screen in **Testing** mode (your demo Google account listed as a test user), holding **two OAuth clients**:
  - a **Desktop** client — used once by `make gmail-auth` to seed and read the demo mailbox (scopes: `gmail.readonly`, `gmail.insert`, `gmail.labels`)
  - a **Web application** client — user sign-in, with redirect URIs `http://localhost:8080/api/auth/google/callback` and `http://localhost:8080/api/connections/gmail/callback`
- A Gmail account you're comfortable seeding ~16 fixture emails into (they're labeled, backdated, and stay in your mailbox)

Write actions are off until you enable them per source. Gmail needs extra scopes for them (`gmail.send`, and `gmail.compose` for drafts); Jira and Notion need write permission on the connected account or integration. See [enabling write actions](docs/setup.md#7-enabling-write-actions).

### Quickstart

```bash
git clone https://github.com/satyam45-dev/crossread.git && cd crossread
cp .env.example .env       # fill in the keys — every variable is documented in the file
docker compose up -d       # Postgres 16 + pgvector on :5432
make migrate               # application schema + job-queue schema (the server also does this on start)
(cd frontend && npm ci)    # frontend packages
make gmail-auth            # one-time OAuth consent for the demo mailbox (Desktop client)
make seed                  # load the fixture corpus into Jira, Notion, and Gmail
make dev                   # API server + queue workers on :8080
make web                   # (second terminal) frontend on :3000
make index                 # (once the server is up) crawl + embed the corpus into the knowledge base
```

Notes on `.env`:

- **Always required.** The server will not start without `DATABASE_URL`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `AUTH_API_TOKEN` and `LLM_KEY_ENCRYPTION_SECRET` (64 hex characters, from `openssl rand -hex 32`). `make index` signs in with `AUTH_API_TOKEN`.
- **Migrations run on start.** `make dev` applies pending migrations to whatever `DATABASE_URL` points at, so keep it on a local database.
- **The demo is optional.** The Jira, Notion and Gmail credentials configure the *demo workspace*, a read-only showcase users can opt into. Leave them out and every user connects their own sources instead. The quickstart sets up a demo because it is the fastest way to see the agent work.
- **Pin the demo.** Demo Jira requires `JIRA_PROJECTS` (the fixtures use `ATLAS,BEACON,COMET`) and demo Gmail requires `GMAIL_QUERY_SCOPE`, so a signed-in user cannot reach data outside the demo set. Demo Notion is limited to the pages shared with the integration.
- **Limit who can sign in.** Put your own address in `AUTH_ALLOWED_EMAILS`, and add it as a consent-screen test user for Google sign-in. If the list is empty, anyone can create an account with an email address, and a demo workspace is somebody's real Jira and real mailbox.
- **Account emails.** Sign-up and reset links go out over `SMTP_*`, or Brevo with `BREVO_API_KEY` plus `SMTP_FROM`. With neither set, a local server prints the link in its log.

Then in the browser at **http://localhost:3000**:

1. On the landing page choose **Sign in**, then *Continue with Google*, or create an account with an email link.
2. Add your own OpenAI key under **Settings** (*Validate & save*). Chat is locked until you do. The key is stored encrypted, and only the last 4 digits ever come back.
3. Go to **Connections** and turn on **Use demo workspace**. A new account starts with nothing connected. With the demo on, runs search the seeded corpus across all three sources plus the knowledge base.
4. Back on **Chat**, ask away, and watch the trace as it runs: every tool call, its arguments, latency and how many sources it found. On small screens it is behind the **Trace** button.

To search your own accounts, connect them under **Connections** and turn the demo off. While the demo is on it takes priority, and a run never mixes the two.

Then try the questions in the [demo script](docs/demo.md).

### Development commands

```bash
make check       # full gate: format, build, vet, types, lint and tests (needs the compose Postgres)
make test        # backend tests (integration tests need the compose Postgres)
make eval        # run the eval suite (spends OpenAI tokens)
make seed-plan   # show what `make seed` would write, without writing
```

SQL lives in `backend/db/queries` (sqlc) and `backend/db/migrations` (goose). Logging is stdlib `slog`. Tests are table-driven. CI runs the same kind of checks on every pull request and on pushes to `main`; it does not run the eval suite.

Credential setup is documented in [`setup.md`](docs/setup.md); the demo script with expected behaviour notes is in [`demo.md`](docs/demo.md).

## Documentation

- [Design notes](docs/design.md): why no framework, Redis or Pinecone, how write approval works, and how it scales
- [Credential setup](docs/setup.md): step by step for OpenAI, Jira, Notion and Google
- [Demo script](docs/demo.md): three questions of increasing difficulty with expected answers
- [Deployment](docs/deploy.md): Neon, Render and Vercel

## License

[MIT](LICENSE)
