# TextObserver — Architecture & File Structure

## Directory Layout

```
textobserver/
├── README.md                      # Project description (Ukrainian)
├── SETUP.md                       # Installation & usage guide
├── IMPLEMENTATION.md              # Technical architecture
├── PROJECT_STATUS.md              # Completion status & metrics
├── ARCHITECTURE.md                # This file
├── todo.md                        # Task checklist
├── package.json                   # Dependencies & build scripts
├── test-document.md               # Sample text for testing
├── .gitignore                     # Git ignore rules
│
├── src/
│   ├── main/
│   │   └── main.js               # Electron main process (150 lines)
│   │                              # - Window creation & lifecycle
│   │                              # - File dialog integration
│   │                              # - IPC handlers (file I/O)
│   │
│   ├── preload/
│   │   └── preload.js            # Context isolation bridge (30 lines)
│   │                              # - Safe IPC API exposure
│   │                              # - No direct node.js access from renderer
│   │
│   ├── renderer/
│   │   ├── index.html            # Main UI layout (60 lines)
│   │   ├── renderer.js           # Editor & app logic (450 lines)
│   │   │                          # - CodeMirror initialization
│   │   │                          # - Thesis management
│   │   │                          # - File operations
│   │   │                          # - Sync button handler
│   │   ├── styles.css            # UI styling (180 lines)
│   │   │                          # - Two-panel layout
│   │   │                          # - Coverage overlay styles
│   │   │                          # - Thesis panel styling
│   │   └── renderer.bundle.js    # Bundled output (auto-generated)
│   │
│   └── utils/
│       ├── segmentation.js       # Text analysis (150 lines)
│       │                          # - Paragraph splitting
│       │                          # - Sentence counting
│       │                          # - Balanced fragment logic
│       │
│       ├── coverage-tracker.js   # Coverage state management (60 lines)
│       │                          # - Status tracking (covered/unknown/uncovered)
│       │                          # - Change detection
│       │
│       ├── overlay.js            # Decoration rendering (130 lines)
│       │                          # - CodeMirror marks
│       │                          # - Color blending
│       │                          # - Visual feedback
│       │
│       ├── gemini.js             # AI integration (120 lines)
│       │                          # - Gemini API client
│       │                          # - Batch classification
│       │                          # - JSON parsing
│       │
│       └── sync-queue.js         # Queue management (40 lines)
│                                  # - Status tracking
│                                  # - Listener pattern
│
└── node_modules/                 # Dependencies (336 packages)
```

## Data Flow Diagram

```
User Opens File
      ↓
[main.js] File Dialog → [preload.js] → [renderer.js]
      ↓
[segmentation.js] Parses text → Segments array
      ↓
[coverage-tracker.js] Initializes coverage states
      ↓
[overlay.js] Builds decorations
      ↓
[Editor] Displays with color highlights
      ↓
User Adds Theses → Coverage state updated
      ↓
User Clicks Sync ↻
      ↓
[gemini.js] Classify segments → JSON response
      ↓
[coverage-tracker.js] Update states (covered/uncovered)
      ↓
[overlay.js] Redraw decorations
      ↓
[renderer.js] Save coverage.json
```

## Module Responsibilities

### 1. Electron Layer
**Files**: `src/main/main.js`, `src/preload/preload.js`

```
Responsibilities:
- Create/manage main window
- Handle application lifecycle
- Bridge between filesystem and renderer
- Enforce security via context isolation
```

### 2. Editor Layer
**Files**: `src/renderer/renderer.js`, `src/renderer/index.html`, `src/renderer/styles.css`

```
Responsibilities:
- Initialize CodeMirror editor
- Manage thesis UI (add/delete/toggle)
- Handle file open/save events
- Coordinate between segments, coverage, and overlay
- Wire sync button to Gemini
```

### 3. Analysis Layer
**File**: `src/utils/segmentation.js`

```
Responsibilities:
- Parse text into paragraphs
- Count sentences
- Split long paragraphs balanced
- Assign segment IDs
- Calculate char offsets for visual mapping
```

### 4. Coverage Layer
**File**: `src/utils/coverage-tracker.js`

```
Responsibilities:
- Track segment states (covered/unknown/uncovered)
- Initialize coverage for new segments
- Mark adjacent segments as unknown on edit
- Manage thesis/segment relationship
```

### 5. Rendering Layer
**File**: `src/utils/overlay.js`

```
Responsibilities:
- Build CodeMirror decorations
- Apply color palette to theses
- Blend colors for overlapping coverage
- Update visual feedback dynamically
```

### 6. AI Layer
**File**: `src/utils/gemini.js`

```
Responsibilities:
- Initialize Gemini API client
- Batch-classify segments
- Format classification requests
- Parse JSON responses
- Handle API errors
```

## State Management

### Global App State (renderer.js)

```javascript
let currentFilePath       // Path to open .md file
let currentDirPath        // .textobserver/ location
let theses                // Array of { id, title }
let coverage              // Map: segmentId → { thesisId → { status, score } }
let segments              // Array of { id, text, startChar, endChar, sentenceCount }
let editor                // CodeMirror EditorView instance
let lastSavedContent      // For change detection
let activeTheses          // IDs of checked theses
let syncQueue             // SyncQueue instance
```

### Persistent State (Filesystem)

```
.textobserver/
├── theses.json        → [{ id, title }, ...]
└── coverage.json      → { segmentId → { thesisId → { status, score } } }
```

### Transient State (localStorage)

```
localStorage.gemini-api-key  → User's Gemini API key
```

## Event Flow

### File Open
```
User: Ctrl+O / File → Open
  ↓
[main.js] Dialog box
  ↓
[preload.js] readFile(path)
  ↓
[renderer.js] loadFile(path)
  ↓
[segmentation.js] segmentText(content)
  ↓
[coverage-tracker.js] initializeSegmentCoverage()
  ↓
[overlay.js] buildCoverageDecorations()
  ↓
Editor displays with theses panel
```

### Text Edit
```
User: Types in editor
  ↓
[renderer.js] trackEdits() on save
  ↓
[coverage-tracker.js] markAdjacentSegmentsUnknown()
  ↓
Coverage states changed to 'unknown'
  ↓
User: Ctrl+S
  ↓
[preload.js] writeFile(path)
  ↓
[coverage-tracker.js] saveCoverage()
```

### Sync with AI
```
User: Click ↻ Sync button
  ↓
[renderer.js] getSegmentsNeedingClassification()
  ↓
[gemini.js] initializeGemini(apiKey)
  ↓
[gemini.js] classifySegmentsBatch(tasks)
  ↓
For each segment: POST to Gemini API
  ↓
Parse JSON: { classifications: [{ thesis_index, relevant, score }] }
  ↓
[coverage-tracker.js] updateCoverage()
  ↓
[preload.js] saveCoverage()
  ↓
[overlay.js] buildCoverageDecorations()
  ↓
Editor updates visual overlay
```

## Dependency Graph

```
renderer.js (main entry)
├── @codemirror/view (CodeMirror UI)
├── @codemirror/state (CodeMirror state)
├── @codemirror/lang-markdown (Markdown syntax)
├── @codemirror/commands (Keyboard commands)
├── @codemirror/search (Find/replace)
├── @codemirror/language (Language support)
│
├── overlay.js
│   ├── @codemirror/view (Decoration)
│   └── @codemirror/state (RangeSetBuilder)
│
├── segmentation.js (no external deps)
│   └── Pure JS
│
├── coverage-tracker.js (no external deps)
│   └── Pure JS
│
├── gemini.js
│   └── @google/generative-ai (Gemini SDK)
│
└── sync-queue.js (no external deps)
    └── Pure JS
```

## Build Pipeline

```
Source Files (.js, .html, .css)
  ↓
[esbuild] Bundles with dependencies
  ↓
renderer.bundle.js (958 KB)
  ↓
[Electron] Loads in BrowserWindow
  ↓
Running Application
```

## Performance Characteristics

| Operation | Time | Complexity |
|-----------|------|-----------|
| Segmentation | ~10ms | O(n) |
| Overlay build | ~5ms | O(segments) |
| File open | ~50ms | O(n) |
| File save | ~10ms | O(segments) |
| Gemini classify | ~1-2s | O(tasks) |

## Security Considerations

1. **Context Isolation**: Renderer cannot access Node.js APIs directly
2. **IPC Validation**: Main process validates all IPC calls
3. **No eval()**: No dynamic code execution
4. **API Key Storage**: localStorage (user can clear anytime)
5. **No external scripts**: All dependencies bundled

## Extensibility Points

1. **Alternative LLM**: Replace `gemini.js` with OpenAI/Claude/Ollama
2. **Custom segmentation**: Modify `segmentation.js` regex/logic
3. **Theme support**: Add CSS variables in `styles.css`
4. **Plugin system**: Add transformer pipeline in `renderer.js`
5. **Export formats**: Add writer module (CSV/PDF/JSON)

## Testing Strategy

### Unit Tests (potential)
- `segmentation.js`: Test sentence counting, splitting logic
- `coverage-tracker.js`: Test state transitions
- `overlay.js`: Test color blending

### Integration Tests (potential)
- File I/O through IPC
- Gemini API mocking
- Coverage persistence

### E2E Tests (manual)
- Open test-document.md
- Add theses, toggle checkboxes
- Verify overlay colors
- Sync and verify results
