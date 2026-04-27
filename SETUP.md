# TextObserver Setup Guide

## Prerequisites

- Node.js 16+ (https://nodejs.org/)
- Google Gemini API Key (https://ai.google.dev/)

## Installation

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Build the renderer bundle:**
   ```bash
   npm run build:renderer
   ```

## Running

**Start the app:**
```bash
npm start
```

Or in development mode with debug tools:
```bash
npm run dev
```

## First Use

1. **Open a Markdown file:** Use File → Open or Ctrl+O to open a `.md` file
2. **Add theses:** Click "+ Додати тезу" in the left panel and enter your research questions
3. **Check boxes:** Toggle checkboxes to show/hide coverage overlay for each thesis
4. **Save:** Press Ctrl+S to save document and update `coverage.json`
5. **Sync:** Click the Sync button (↻) to classify unknown segments with Gemini AI
   - First time: paste your Gemini API key when prompted
   - Key is saved to browser localStorage for future use

## File Structure

```
document.md
└── .textobserver/
    ├── theses.json      ← Your research questions
    └── coverage.json    ← AI classification results
```

## Theses Format

Add theses as short titles or questions:
- "Role of entropy in information theory"
- "Quantum cryptography applications"
- "Criticism of Shannon entropy"

## Coverage Colors

- **Colored background**: Segment is relevant to active thesis
- **Mixed colors**: Segment overlaps multiple active theses
- **Dotted gray**: Segment not yet classified (status: unknown)
- **Faded**: Segment classified as not relevant (status: uncovered)

## Keyboard Shortcuts

- `Ctrl+O` — Open file
- `Ctrl+S` — Save file
- `Ctrl+Q` — Quit app

## Troubleshooting

**"Gemini not initialized"**
- Click Sync button and enter a valid Gemini API key
- Free tier: https://ai.google.dev/pricing

**Segments not updating**
- Click Sync to classify unknown segments
- Check browser console (Dev Tools) for errors

**Text not segmenting properly**
- Segments are split on double newlines (`\n\n`)
- Long paragraphs (>20 sentences) are auto-split into balanced fragments

## Next Steps

- Use test-document.md to test the workflow
- Edit theses while editing text to see coverage updates
- Check coverage.json to see raw classification scores
