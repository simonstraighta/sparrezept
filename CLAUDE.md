# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Install dependencies
npm install

# Start production server (requires ANTHROPIC_API_KEY)
ANTHROPIC_API_KEY=sk-ant-... npm start

# Start with auto-reload during development
ANTHROPIC_API_KEY=sk-ant-... npm run dev

# Or copy .env.example to .env, fill in the key, then:
npm start
```

Server runs at **http://localhost:3000** (configurable via `PORT` env var).

## Architecture

Single-file Express backend (`server.js`) serving a React SPA from `public/`.

```
Browser (React SPA)
  └── public/index.html   – entire frontend: React via CDN, Babel transpiled inline
  └── public/analyse.html – standalone data analysis/debug page (raw offer table view)

server.js                 – Express backend, ESM ("type": "module")
  ├── GET  /api/offers?plz=…       → fetches all offers via Marktguru API
  ├── GET  /api/offers/search?plz=…&q=… → single product search
  ├── POST /api/recipes            → sends offers to Claude, returns 5 recipes as JSON
  └── GET  *                       → serves index.html (SPA catch-all)
```

**Data flow for recipe generation:**
1. Frontend calls `/api/offers?plz=…` → backend fans out ~130 parallel Marktguru searches (all terms in `SEARCH_TERMS`), deduplicates, adds price comparison metadata, sorts by quality score
2. Frontend filters by diet preference, then POSTs up to 40 offers to `/api/recipes`
3. Backend builds a prompt with the offer list and calls `claude-sonnet-4-20250514` with `max_tokens: 4000`, demanding a raw JSON array of 5 recipes
4. Response is regex-extracted (`/\[[\s\S]*\]/`) and parsed

**Key backend details:**
- Marktguru API uses hardcoded public API keys (`x-clientkey`, `x-apikey`) — these are intentionally baked in (publicly known)
- `SEARCH_TERMS` maps category names to German search keywords; each term triggers one API call
- Offers are tagged `"reduziert"` (has `oldPrice` > `price`) or `"beworben"` (listed without discount proof)
- `qualityScore()` ranks offers: real discount (+10), name length > 5 chars (+3), known retailer (+2), has validity dates (+2)
- Price comparison groups offers by fuzzy product name (first 2 meaningful words) across retailers

**Frontend (public/index.html):**
- React 18 loaded from CDN, JSX transpiled in-browser via Babel standalone — no build step
- All styles are inline JS objects (the `s` object at bottom of script)
- App state machine: `view` cycles through `landing → loading → results → detail / shopping`
- Diet filtering (`fleisch` / `vegetarisch` / `vegan`) happens client-side before sending to `/api/recipes`

**Recipe JSON schema** (returned by Claude, consumed by frontend):
```json
{
  "name": "string",
  "emoji": "string",
  "kochzeit": "string",
  "kosten": "string",
  "schwierigkeit": "Einfach|Mittel|Anspruchsvoll",
  "beschreibung": "string",
  "angebots_zutaten": [{"name","menge","preis","originalPreis","haendler","typ":"reduziert|beworben"}],
  "weitere_zutaten": [{"name","menge"}],
  "schritte": ["string"],
  "tipp": "string"
}
```

## Environment

- `ANTHROPIC_API_KEY` — required, server exits on startup if missing
- `PORT` — optional, defaults to 3000
