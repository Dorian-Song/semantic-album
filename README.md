# Semantic Album

A local-first photo library that understands what is in your photos. It keeps your library on your own computer, writes a description and tags for every photo, and lets you find photos by the words in those descriptions or by what the photo shows.

![Home screen](docs/images/home.jpg)

## What it does

- **Imports** selected files or a whole folder. A folder becomes an album named after it. The app keeps its own copy of each photo, so the source can be moved or deleted afterwards.
- **Stores each photo once.** Identical files are recognised by SHA-256; one stored photo can be in several albums.
- **Reads common formats** (JPEG, PNG, WebP, GIF, BMP, TIFF, HEIC/HEIF, AVIF), recognised by content rather than file extension.
- **Describes every photo.** DeepSeek writes a description, tags and a list of visible objects, with OpenAI as an optional fallback. You can edit the text; a later AI run never replaces your edit. Very long images, such as scrolling screenshots, are read in pieces.
- **Searches** by **Words** (the descriptions), by **Meaning** (what the photo shows, with a local model), or **Both**; or by an example **image**.
- **Sorts photos into categories** by rules in a Baserow table that anyone can edit, applied by an n8n workflow. Optional.
- **Exports** an album or a selection as a ZIP with the original photos, JSON and CSV metadata, and an XMP sidecar per photo.
- **Keeps working through restarts.** Imports and background processing resume where they stopped.

![Searching for "golden retriever puppy"](docs/images/search.jpg)

## Running it

You need [Node.js](https://nodejs.org) 22.12 or newer and [pnpm](https://pnpm.io) 10.

```bash
pnpm install
pnpm start
```

Open <http://127.0.0.1:3200>. The first start creates `.env` and builds the web app. Press Ctrl+C to stop.

Browsing, albums, import, search by words and export work right away. To have new photos described, add a DeepSeek API key on the **Settings** page.

### Optional parts

- **Meaning search and search by image** need an NVIDIA graphics card with 8 GB and about 12 GB of disk space. Without them, the app searches by words and says so.

  ```bash
  uv venv .venv --python 3.12
  uv pip install --python .venv/bin/python vllm==0.30.0
  ```

  Download the model [Qwen3-VL-Embedding-2B](https://huggingface.co/Qwen/Qwen3-VL-Embedding-2B) into `models/Qwen3-VL-Embedding-2B` and set `VLLM_ENABLED=true` in `.env`. `pnpm start` then starts it too.
- **Categories** need n8n (Docker) and a free Baserow account: see [n8n/README.md](n8n/README.md).
- **HEIC and BMP** need `heif-dec` (libheif), ImageMagick or `ffmpeg` installed.

## How it works

```text
Browser (React)
   ▼
Backend: one Node.js program on 127.0.0.1
   ├─ import · library · processing · query · export · clean-up
   ├─ SQLite and the photo files, in one folder
   ├─ DeepSeek, or OpenAI as fallback        ← the photo, once
   ├─ local embedding model (optional)
   └─ n8n ⇄ Baserow (optional)               ← text only
```

[docs/architecture.md](docs/architecture.md) describes the modules, and [docs/decision-log.md](docs/decision-log.md) why things are the way they are.

## Privacy

- Photos, thumbnails, the database and the search index stay on your computer.
- With descriptions on, each photo is sent once to DeepSeek. OpenAI receives a photo only when DeepSeek cannot describe it and the fallback is on.
- If you connect them, n8n and Baserow receive AI descriptions and tags: never photos, file names, or text you wrote.
- There is no account and no analytics. The app answers this computer only and refuses requests from other websites.

## Development

| Command | What it does |
| --- | --- |
| `pnpm dev` | Backend that restarts on changes, web app with live reload on port 5173 |
| `pnpm typecheck` | Checks types in both parts |
| `pnpm test` | End-to-end test on a temporary library, with stand-ins for the outside services. Needs no keys |

GitHub Actions runs the last two on every push.

| Path | Contents |
| --- | --- |
| `server/`, `web/` | Backend and web app |
| `n8n/` | The category workflow and its setup |
| `docs/` | Architecture and decision log |
| `design/` | Interface concept images |
| `scripts/` | Start and test; `benchmarks/` measures search quality |
| `data-demo/`, `data/` | Libraries, created locally and never committed |

Photos in the screenshots are from [Unsplash](https://unsplash.com).
