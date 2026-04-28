# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**TextObserver** — Electron desktop application for deep reading of scientific texts with AI-powered thesis coverage tracking. Analyzes which parts of a text relate to user-defined research questions using Google Gemini API.

**Key features:**
- CodeMirror 6 Markdown editor with real-time syntax highlighting
- User-defined "theses" (research questions/topics) with checkbox filtering
- Automatic paragraph segmentation with smart long-paragraph splitting (>20 sentences)
- Google Gemini AI integration for relevance classification
- Coverage visualization with color overlays and blending
- Local-first storage with JSON sidecars (no cloud sync)
- Full Electron + IPC security isolation

## Quick Start

### Prerequisites
- Node.js 16+
- Google Gemini API key (free tier at https://ai.google.dev/)

### Commands
```bash
npm install              # Install dependencies
npm run build:renderer   # Build renderer bundle (required before run/start)
npm start                # Launch app (release mode)
npm run dev              # Launch app with dev tools
npm run build            # Package for distribution (electron-builder)
```

## Architecture & Data Flow

### Layer Structure
```
Electron (main.js)
  ├── Window creation & lifecycle
  ├── File dialog integration
  └── IPC handlers for file I/O

Preload (preload.js) [CRITICAL: CommonJS, not ES6 modules]
  └── Context-isolated bridge (safe IPC API exposure)

Renderer (renderer.js + CodeMirror)
  ├── Editor + thesis panel UI
  ├── File operations
  ├── Coverage tracking
  └── Gemini sync orchestration

Utilities
  ├── segmentation.js — paragraph splitting + sentence counting
  ├── coverage-tracker.js — state management (covered/unknown/uncovered)
  ├── overlay.js — CodeMirror decorations + color blending
  ├── gemini.js — Gemini API client + batch classification
  └── sync-queue.js — placeholder for queue management
```

### Critical Files
- `src/main/main.js` — Electron entrypoint (150 lines) - creates window, handles IPC
- `src/preload/preload.js` — **MUST USE CommonJS** (requires), not ES6 imports
- `src/renderer/renderer.js` — Main app logic (450 lines) - editor, theses, sync
- `src/renderer/index.html` — CSP must be present (avoid unsafe-eval)
- `src/utils/segmentation.js` — Paragraph/sentence analysis (150 lines)
- `src/utils/overlay.js` — CodeMirror visual rendering (130 lines)

### Data Storage
```
document.md
└── .textobserver/
    ├── theses.json        [{ id, title }, ...]
    └── coverage.json      { segmentId → { thesisId → { status, score } } }
```

Status values: `covered` (AI found relevant), `uncovered` (AI rejected), `unknown` (pending or invalidated by edit)

## Known Constraints

1. **Preload script must use CommonJS** — Cannot use `import` or ES6 syntax. Use `require()` instead. This is an Electron security boundary limitation, not a project choice.

2. **Content Security Policy** — `index.html` must include CSP meta tag without `unsafe-eval`. CodeMirror + Gemini SDK work fine without it.

3. **Single document at a time** — Current UI supports only one open file (extensible via tabs).

4. **Manual sync only** — User clicks Sync button; no background processing. By design for cost control.

5. **Segment offset accuracy** — Boundaries at paragraph breaks may be off by 1-2 chars due to whitespace handling. Does not affect classification.

## Module Responsibilities

### segmentation.js
- **Input:** Raw text  
- **Output:** Array of `{ id, text, startChar, endChar, sentenceCount }`
- **Logic:** Split by `\n\n`, count sentences (regex: `/[.!?]+(?=\s|$)/g`), split long paragraphs (>20 sentences) into balanced fragments
- **Example:** 30 sentences → 2 fragments of 15 each

### coverage-tracker.js
- **Manages:** Coverage state for (segment, thesis) pairs
- **States:** `covered` | `uncovered` | `unknown`
- **Key function:** `markAdjacentSegmentsUnknown()` — called on text edit, marks neighbors within 50-char buffer
- **Persistence:** Reads/writes `.textobserver/coverage.json`

### overlay.js
- **Input:** Coverage state + active thesis list + relevance threshold
- **Output:** CodeMirror decorations (background colors + borders + indicator dots)
- **Highlighting logic:** For each segment, collects all relevant theses (score ≥ threshold), sorts by score descending, applies background color of highest-scoring thesis
- **Multi-thesis indicator:** If multiple theses are relevant, renders colored dots (6-color cycle) at segment end before pilcrow marker
- **Statuses:** `covered` = solid color, `unknown` = dotted border, `uncovered` = faded
- **Widgets:** `PilcrowWidget` (¶ marker), `ThesisDotsWidget` (additional-thesis dots)

### gemini.js
- **Client:** `@google/generative-ai` SDK (free tier: 15 req/min)
- **Model:** Gemini 1.5 Flash (fast + cheap)
- **Input:** Array of `{ segment, theses }`  
- **Output:** JSON `{ thesis_index, relevant, score: 0-100 }`
- **Batching:** All theses classified per segment in single request
- **Error handling:** Failed classifications marked as `unknown`

## Build & Runtime

### Build Process
```
esbuild bundles renderer.js + dependencies → renderer.bundle.js (970 KB)
Electron loads preload.js (CommonJS) + index.html → BrowserWindow
App lifecycle: window creation → file dialog → segment + render → sync on demand
```

### Keyboard Shortcuts (via menu)
- `Ctrl+O` — Open file
- `Ctrl+S` — Save file & persist coverage
- `Ctrl+Q` — Quit app

### localStorage
- `gemini-api-key` — User's Gemini key (clearable by user)

## Common Tasks

### Adding a new UI control
1. Add to `src/renderer/index.html`
2. Query and bind in `renderer.js` (search for `document.getElementById`)
3. Rebuild: `npm run build:renderer`

### Extending segmentation logic
- Edit `segmentation.js` → test sentence counting with complex punctuation
- Rebuild: `npm run build:renderer`

### Supporting a different AI provider
- Replace `gemini.js` with new API client
- Match input/output interface: `classifySegmentsBatch(segments, theses) → { thesis_index, relevant, score }`

### Adding tests
- Framework: None currently (TODO). Would mock Gemini API + test coverage logic
- Example: `test/segmentation.test.js` for sentence splitting edge cases

## Recent Fixes (April 27, 2026)

- ✅ Overlay sorting: Segment background now uses color of **highest-scoring** relevant thesis (was using first in list)
- ✅ Multi-thesis indicators: When segment has multiple relevant theses, small colored dots appear at segment end (before pilcrow)
- ✅ Added `ThesisDotsWidget` class for rendering indicator dots; pilcrow widget moved to `side: 2` for proper ordering

## Extensibility Points

1. **Alternative LLMs:** Replace `classifySegmentsBatch` in `gemini.js`
2. **Segmentation tuning:** Adjust `SENTENCE_REGEX` or `MAX_SENTENCES_PER_SEGMENT` in `segmentation.js`
3. **Color scheme:** Edit `THESIS_COLORS` in `overlay.js`
4. **Export formats:** Add writer module for CSV/PDF output
5. **Multi-document:** Add tab UI + document registry

## Testing Approach

**Manual E2E:**
1. `npm start`
2. Open `test-document.md` (provided in repo)
3. Add 3+ theses via "+ Додати тезу"
4. Toggle checkboxes → verify color overlay changes
5. Edit text → verify adjacent segments mark `unknown`
6. Click Sync → paste Gemini key → verify classifications appear
7. Check `.textobserver/coverage.json` for scores

**No automated tests yet** — segmentation, overlay, and coverage logic are deterministic and could benefit from unit tests.

## Deployment

```bash
npm run build              # electron-builder output → dist/
# Output: platform-specific installers (.dmg, .exe, .AppImage)
```

**Platforms:** macOS, Windows (x64/ARM64), Linux
