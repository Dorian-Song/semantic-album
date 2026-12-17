# Architecture

Semantic Album is one Node.js program that serves a web app and a REST API on this computer, stores everything in a local folder, and calls a few outside services. This document says what each part is responsible for and which parts it may use.

```text
Browser (React)
  │  HTTP
  ▼
1 Ingress          checks the form of a request, hands it to one business module, gives every answer one shape;
  │                also serves the built web app
  ▼
2 Business         import · library · processing · query · export · lifecycle
  ▼
3 Capabilities     artifact · imaging · llm · embedding · settings · observability
  ▼
4 Data access      repositories · search-store · file-store · egress
  ▼
5 Outside          SQLite │ disk │ DeepSeek, OpenAI │ local embedding model │ n8n ⇄ Baserow
```

A request may skip layer 3: renaming an album goes ingress → library → repositories. Dependencies only point down. Between business modules there are four, all one-way: import → library → processing, import → processing, and lifecycle → processing.

## Folders (`Album/src/`)

| Folder | Responsibility |
| --- | --- |
| `bootstrap/` | Connects the modules; start-up and shutdown order |
| `infra/ingress/` | The only entry point for requests: form checks, one error format, repeated submissions answered once, refusing other websites, serving the web app |
| `application/import/` | Import batches: create, list files, take them in one by one, resume after a restart, report progress |
| `application/library/` | Rules of the library: albums, which photos are in them, the user's own descriptions |
| `application/processing/` | Background work that makes a stored photo searchable: describe, sort into categories, compute vectors |
| `application/query/` | Browsing and search, including ranking. Changes nothing |
| `application/export/` | ZIP with originals, JSON, CSV and XMP |
| `application/lifecycle/` | Permanently removes photos no album uses, and cleans up after crashes |
| `infra/artifact/` | Stores a file exactly once (by SHA-256) and removes it again |
| `infra/imaging/` | Decode, resize, cut long images into pieces, read EXIF |
| `infra/llm/` | Prompt and images in, checked result out. Asks DeepSeek, asks again if the answer is unusable, then falls back to OpenAI |
| `infra/embedding/` | Text or image → vector |
| `infra/settings/` | Start-up settings and secrets from `.env`; runtime settings from the database |
| `infra/observability/` | Health, connection tests, rates |
| `data-access/repositories/` | The only code that knows the library's tables and SQL |
| `data-access/search-store/` | Full-text index and vectors |
| `data-access/file-store/` | The only code that touches disk paths |
| `data-access/egress/` | Outbound calls: connections, timeouts, the n8n contract |
| `shared/` | Error types, ids, the identity of an embedding model |
| `database/` | Schema and its migrations |

The web app is in `Album/app/src/`: `pages/`, `components/` by area, `api/` for the REST client, `styles/` with one file per area.

## What happens to a photo

```text
import → artifact stores the file → library puts it in an album → processing tasks are registered
                                                                        │ background queue
                        DeepSeek writes a description ──────────────────┤
                        n8n sorts it into categories (if connected) ────┤→ search index
                        the local model computes vectors (if running) ──┘
```

- **The import does not wait for the AI.** It registers tasks in the same database write that adds the photo. The queue works through them, and after a restart it continues where it stopped.
- **Each kind of work has its own queue**, so a slow graphics card does not hold back descriptions. When a service is down, its queue pauses and tries again later.
- **A change during a run is not lost.** If a description changes while the old one is being processed, another run follows, and the older result is discarded.
- **Very long images** (three times as long as wide, from 2,400 pixels) are cut into overlapping pieces. Each piece is described, then one text-only call writes the description of the whole image.

## Low-code part

The rules that decide a photo's categories are a table in Baserow, and an n8n workflow applies them:

```text
processing ──description, tags──▶ n8n ──reads──▶ Baserow: Category rules
                                      ──writes─▶ Baserow: Photos (text record)
processing ◀──tidied text, categories──┘
```

Someone can add a word to a rule in Baserow, press **Apply rules to all photos**, and the category filter in the app changes, without touching code and without asking the AI model again. This is where low-code fits: the rules change often and should be visible to people who do not program. Importing, searching and everything that handles photo files stay in code, because they need local files, transactions and speed.

The connection is optional. Without it the app has no categories, and everything else works.

## Privacy

| Receives | What | When |
| --- | --- | --- |
| DeepSeek | The photo | Once, when descriptions are on |
| OpenAI | The photo | Only when DeepSeek could not describe it and the fallback is on |
| n8n, Baserow | AI description, tags, photo id. Never photos, file names, or text the user wrote | Only when connected |
| Nobody | Originals, thumbnails, vectors, the database | – |

Baserow's cloud stores those descriptions outside this computer, and a shared table can be read by anyone with its link. So only the demo library is connected to the shared tables.

The app has no login. It listens on 127.0.0.1 only and refuses requests that come from other websites.

## Rules for changes

- Business rules go in `application/`. A capability moves to `infra/` when more than one module needs it. `data-access/` stores and fetches, and decides nothing.
- Whoever owns data deletes it; `lifecycle` only decides the order.
- SQLite and the files are the source of truth. Anything outside can be down without losing work.
