# TextObserver — Implementation Summary

## Project Overview

**TextObserver** — Electron-based desktop application for deep reading of scientific texts with AI-powered thesis coverage tracking. Analyzes which parts of a text are relevant to user-defined research questions using Google Gemini API.

## Architecture

### Core Components

#### 1. **Electron Main Process** (`src/main/main.js`)
- Window creation and lifecycle management
- File dialog integration (Open, Save)
- IPC handlers for file I/O (`file:read`, `file:write`, `file:getDir`)
- Menu with keyboard shortcuts (Ctrl+O, Ctrl+S, Ctrl+Q)

#### 2. **Preload Script** (`src/preload/preload.js`)
- Context-isolated API bridge between main and renderer
- Exposes safe IPC methods to renderer
- Prevents XSS attacks through context isolation

#### 3. **Editor Renderer** (`src/renderer/renderer.js`)
- CodeMirror 6 editor with Markdown syntax highlighting
- Thesis panel with add/delete/toggle functionality
- Segment-based coverage tracking
- Gemini API integration and sync button
- localStorage for API key persistence

### Utility Modules

#### 4. **Text Segmentation** (`src/utils/segmentation.js`)
```
Algorithm:
1. Split by double newlines (paragraph boundary)
2. Count sentences per paragraph
3. If ≤ 20 sentences → single segment
4. If > 20 sentences → balanced split
   Example: 30 sentences → 2 fragments of 15
5. Assign unique IDs: seg_paragraphIdx_fragmentIdx
```

- Sentence regex: `/[.!?]+(?=\s|$)/g`
- Balances fragments to maximize ~ 20 sentences each
- Tracks char offsets for precise text selection

#### 5. **Coverage Tracking** (`src/utils/coverage-tracker.js`)
```
Coverage States:
- covered: Gemini classified as relevant
- uncovered: Gemini classified as not relevant
- unknown: Awaiting classification or invalidated by edit
```

- Marks adjacent segments as `unknown` on text edit
- Buffer zone: 50 characters for adjacency detection
- Initializes coverage for new segments/theses

#### 6. **Coverage Overlay** (`src/utils/overlay.js`)
```
Features:
- 6-color palette for theses (cycling)
- Color blending for overlapping coverage
- Decoration-based rendering (no DOM overhead)
```

- CodeMirror marks with background colors
- Known status: styled differently
  - covered: colored background
  - unknown: dotted border + gray background
  - uncovered: faded opacity
- Updates on checkbox toggle or coverage change

#### 7. **Gemini Integration** (`src/utils/gemini.js`)
```
Workflow:
1. Group segments by ID
2. For each segment: classify against all theses
3. Prompt: "Is segment relevant to thesis?" (Y/N + score 0-100)
4. Parse JSON response: { thesis_index, relevant, score }
5. Update coverage with classification
```

- Uses Gemini 1.5 Flash (fast + cheap)
- Batch processing: all theses per segment in one request
- Structured JSON output parsing
- Error handling: marks failed classifications as unknown

#### 8. **Sync Queue** (`src/utils/sync-queue.js`)
- Placeholder for background sync management
- Status tracking: idle → pending → syncing → idle/error
- Currently integrated directly into Sync button handler

### Data Storage

#### File Structure
```
document.md
└── .textobserver/
    ├── theses.json
    │   └── [{ id, title }, ...]
    └── coverage.json
        └── { segmentId → { thesisId → { status, score } } }
```

**Example:**
```json
// theses.json
[
  { "id": "1234567890", "title": "Role of entropy in information theory" },
  { "id": "2345678901", "title": "Quantum cryptography" }
]

// coverage.json
{
  "seg_0_0": {
    "1234567890": { "status": "covered", "score": 87 },
    "2345678901": { "status": "uncovered", "score": 15 }
  }
}
```

## User Workflow

1. **Open document**: File → Open (or Ctrl+O)
2. **Add theses**: Click "+ Додати тезу" in left panel
3. **View coverage**: Check boxes to toggle overlay
4. **Edit document**: Text is segmented, adjacent segments marked as `unknown`
5. **Save**: Ctrl+S persists document and `.textobserver/` files
6. **Sync**: Click ↻ button → enter API key (first time) → Gemini classifies all `unknown` segments
7. **Review**: Colored overlay shows coverage; uncovered segments remain clear

## Technical Stack

| Layer | Choice | Version |
|---|---|---|
| Desktop | Electron | 28.0.0 |
| Editor | CodeMirror 6 | 6.x |
| AI | Google Gemini | 1.5 Flash |
| Build | esbuild | 0.19.0 |
| Runtime | Node.js | 16+ |
| Storage | Filesystem + JSON | — |

## Key Design Decisions

1. **Local-first storage**: Files stored alongside documents, no cloud sync
2. **Explicit sync**: User controls when Gemini is queried (cost + control)
3. **Balanced segmentation**: Long paragraphs split evenly to respect token limits
4. **Decoration-based overlay**: No DOM mutations, better performance
5. **localStorage for API key**: Convenient, user can clear anytime
6. **Structured Gemini output**: JSON parsing for reliable data extraction

## Extensibility

- **Alternative LLMs**: Replace `classifySegmentsBatch` in `gemini.js` with other API
- **Custom segmentation**: Modify sentence regex or split logic in `segmentation.js`
- **Color scheme**: Edit `THESIS_COLORS` array in `overlay.js`
- **Keyboard shortcuts**: Add to menu or CodeMirror keybindings
- **Export**: Add CSV/PDF output in renderer

## Known Limitations

1. **Char offset accuracy**: Segment boundaries are approximated; edge cases at paragraph breaks may be off by 1-2 chars
2. **No real-time sync**: Sync is manual; large documents may take time
3. **Single document**: Only one file open at a time (limitation of current UI)
4. **Gemini-dependent**: If API fails, coverage becomes stale; user must retry manually
5. **No undo/redo for coverage**: Only file edits undo, not classification changes

## Testing Checklist

- [ ] Open test-document.md
- [ ] Add 3+ theses
- [ ] Toggle checkboxes — observe overlay
- [ ] Edit text — verify adjacent segments mark unknown
- [ ] Save — verify .textobserver/ files created
- [ ] Sync — verify API key prompt, classification results
- [ ] Verify coverage.json updated with scores
- [ ] Edit again — verify overlay updates
- [ ] Close and reopen — verify state persists

## Performance Notes

- Segmentation: O(n) text scan + sentence counting
- Overlay rendering: O(segments) decoration building
- Gemini: ~1-2s per API call (batched), free tier: 15 req/min
- Bundle size: 958 KB (CodeMirror + Gemini SDK)

## Future Roadmap

1. **Multi-document tabs**: Support multiple files open simultaneously
2. **Incremental sync**: Only classify changed segments instead of all unknown
3. **Caching layer**: Store classification results for identical segments across documents
4. **Local LLM option**: Use Ollama or similar for privacy + cost savings
5. **Advanced filtering**: Filter segments by coverage score range
6. **Export**: CSV/JSON/PDF with highlighted segments
7. **Collaboration**: Optional cloud backend for sharing results
