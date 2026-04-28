import { EditorState, StateField, StateEffect } from '@codemirror/state';
import { EditorView, lineNumbers, highlightActiveLineGutter, Decoration } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { indentOnInput } from '@codemirror/language';
import { defaultKeymap, indentMore, indentLess } from '@codemirror/commands';
import { buildSegmentDecorations } from '../utils/overlay.js';
import {
  initializeGemini,
  classifySegmentsBatch,
  isInitialized,
  getEstimatedTokensUsed,
  resetTokenCounter,
} from '../utils/gemini.js';
import { segmentText, getUnknownSegments, hasSignificantChange } from '../utils/segmentation.js';
import { SyncQueue } from '../utils/sync-queue.js';

function showModal(title, placeholder = '') {
  return new Promise((resolve) => {
    const modal = document.getElementById('modalOverlay');
    const modalTitle = document.getElementById('modalTitle');
    const modalInput = document.getElementById('modalInput');
    const modalOk = document.getElementById('modalOk');
    const modalCancel = document.getElementById('modalCancel');

    modalTitle.textContent = title;
    modalInput.placeholder = placeholder;
    modalInput.value = '';
    modal.style.display = 'flex';
    modalInput.focus();

    const cleanup = () => {
      modal.style.display = 'none';
      modalOk.removeEventListener('click', okClick);
      modalCancel.removeEventListener('click', cancelClick);
      modalInput.removeEventListener('keypress', enterKey);
    };

    const okClick = () => {
      const value = modalInput.value.trim();
      cleanup();
      resolve(value || null);
    };

    const cancelClick = () => {
      cleanup();
      resolve(null);
    };

    const enterKey = (e) => {
      if (e.key === 'Enter') okClick();
    };

    modalOk.addEventListener('click', okClick);
    modalCancel.addEventListener('click', cancelClick);
    modalInput.addEventListener('keypress', enterKey);
  });
}

function markAdjacentSegmentsUnknown(editStart, editEnd, segments) {
  const unknownSegmentIds = [];

  for (const segment of segments) {
    if (
      (editStart > segment.startChar && editStart < segment.endChar) ||
      (editEnd > segment.startChar && editEnd < segment.endChar) ||
      (editStart <= segment.startChar && editEnd >= segment.startChar)
    ) {
      unknownSegmentIds.push(segment.id);
    }

    const BUFFER = 50;
    if (
      Math.abs(editEnd - segment.startChar) < BUFFER ||
      Math.abs(editStart - segment.endChar) < BUFFER
    ) {
      unknownSegmentIds.push(segment.id);
    }
  }

  return [...new Set(unknownSegmentIds)];
}

function initializeSegmentCoverage(theses) {
  const coverage = {};
  for (const thesis of theses) {
    coverage[thesis.id] = {
      status: 'unknown',
      score: 0,
    };
  }
  return coverage;
}

// ===== CodeMirror Decorations State Management =====
const setDecorationsEffect = StateEffect.define();

const decorationsField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    for (let effect of tr.effects) {
      if (effect.is(setDecorationsEffect)) {
        return effect.value;
      }
    }
    return decorations.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ===== App State =====
let currentFilePath = null;
let currentDirPath = null;
let theses = [];
let coverage = {};
let segments = [];
let editor = null;
let lastSavedContent = '';
let activeTheses = []; // IDs of checked theses
let syncQueue = new SyncQueue();

const thesesListEl = document.getElementById('thesesList');
const addThesisBtn = document.getElementById('addThesisBtn');
const syncBtn = document.getElementById('syncBtn');
const resetBtn = document.getElementById('resetBtn');
const pilcrowBtn = document.getElementById('pilcrowBtn');
const debugBtn = document.getElementById('debugBtn');
const thresholdSlider = document.getElementById('thresholdSlider');
const thresholdValueEl = document.getElementById('thresholdValue');

let relevanceThreshold = parseInt(localStorage.getItem('relevance-threshold') || '60', 10);
thresholdSlider.value = relevanceThreshold;
thresholdValueEl.textContent = relevanceThreshold;

thresholdSlider.addEventListener('input', () => {
  relevanceThreshold = parseInt(thresholdSlider.value, 10);
  thresholdValueEl.textContent = relevanceThreshold;
  localStorage.setItem('relevance-threshold', String(relevanceThreshold));
  updateOverlay();
});

// Status tracking
let statusState = 'готов'; // готов, аналізую, помилка
let totalPrompts = 0;
let analyzedSegments = 0;
let inProgressCount = 0;
let totalTokens = 0;
let debugMode = false;
let pilcrowMode = false;

const statusTextEl = document.getElementById('statusText');
const statusCountEl = document.getElementById('statusCount');
const inProgressEl = document.getElementById('inProgress');
const analyzedEl = document.getElementById('analyzed');
const promptsEl = document.getElementById('prompts');
const tokensEl = document.getElementById('tokens');

function updateStatusBar() {
  statusTextEl.textContent = statusState;
  statusTextEl.className = 'status-text';

  if (statusState === 'помилка') {
    statusTextEl.classList.add('error');
  } else if (statusState === 'аналізую') {
    statusTextEl.classList.add('syncing');
  }

  const total = segments.length;
  statusCountEl.textContent = `${analyzedSegments}/${total} сегментів`;
  inProgressEl.textContent = inProgressCount;
  analyzedEl.textContent = analyzedSegments;
  promptsEl.textContent = totalPrompts;
  tokensEl.textContent = totalTokens.toLocaleString('uk-UA');
}

// Initialize CodeMirror editor
function initEditor() {
  const editorDiv = document.getElementById('editor');
  editor = new EditorView({
    state: EditorState.create({
      doc: '',
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        indentOnInput(),
        markdown(),
        EditorView.lineWrapping,
        decorationsField,
      ],
    }),
    parent: editorDiv,
  });
}

// Remove soft line breaks within paragraphs (textwrap unwrapping).
// Preserves: empty lines, headings, tables (|...), lists, blockquotes, code fences.
function unwrapParagraphs(text) {
  const lines = text.split('\n');
  const result = [];
  let i = 0;
  let inCodeBlock = false;

  const isCodeFence = (t) => /^(`{3,}|~{3,})/.test(t);
  const isSpecial = (t) =>
    /^#{1,6}\s/.test(t) ||   // headings
    /^\|/.test(t) ||           // table rows / separator
    /^[-*+]\s/.test(t) ||      // unordered list
    /^\d+[.)]\s/.test(t) ||    // ordered list
    /^>/.test(t) ||             // blockquote
    /^[-*_]{3,}$/.test(t) ||   // horizontal rule
    /^={3,}$/.test(t);          // setext underline

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (isCodeFence(trimmed)) {
      inCodeBlock = !inCodeBlock;
      result.push(line);
      i++;
      continue;
    }

    if (inCodeBlock || trimmed === '') {
      result.push(line);
      i++;
      continue;
    }

    if (isSpecial(trimmed)) {
      result.push(line);
      i++;
      continue;
    }

    // Plain paragraph: collect and join lines
    const para = [line];
    i++;
    while (i < lines.length) {
      const t = lines[i].trim();
      if (t === '' || isSpecial(t) || isCodeFence(t)) break;
      para.push(lines[i]);
      i++;
    }
    result.push(para.map((l) => l.trim()).join(' '));
  }

  return result.join('\n');
}

// Load file from disk
async function loadFile(filePath) {
  try {
    currentFilePath = filePath;
    currentDirPath = filePath.substring(0, filePath.lastIndexOf('/'));

    const raw = await window.api.readFile(filePath);
    const content = unwrapParagraphs(raw);
    lastSavedContent = content;

    editor.setState(EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        indentOnInput(),
        markdown(),
        EditorView.lineWrapping,
        decorationsField,
      ],
    }));

    // Segment the text
    segments = segmentText(content);
    console.log(`Segmented into ${segments.length} segments`);

    // Reset status
    analyzedSegments = 0;
    inProgressCount = 0;
    statusState = 'готов';

    await loadThesesAndCoverage();

    // Count already analyzed segments
    analyzedSegments = segments.filter((seg) => {
      const segCov = coverage[seg.id];
      if (!segCov) return false;
      return Object.values(segCov).every((s) => s.status !== 'unknown');
    }).length;

    updateOverlay();
    updateStatusBar();
  } catch (error) {
    console.error('Error loading file:', error);
  }
}

// Load theses and coverage from .textobserver directory
async function loadThesesAndCoverage() {
  try {
    const thesesPath = `${currentDirPath}/.textobserver/theses.json`;
    const coveragePath = `${currentDirPath}/.textobserver/coverage.json`;

    try {
      const thesesContent = await window.api.readFile(thesesPath);
      theses = JSON.parse(thesesContent);
    } catch {
      theses = [];
    }

    try {
      const coverageContent = await window.api.readFile(coveragePath);
      coverage = JSON.parse(coverageContent);
    } catch {
      coverage = {};
    }

    // Initialize coverage for new segments
    for (const segment of segments) {
      if (!coverage[segment.id]) {
        coverage[segment.id] = initializeSegmentCoverage(theses);
      }
    }

    renderThesesList();
  } catch (error) {
    console.error('Error loading theses/coverage:', error);
  }
}

// Render thesis list UI
function renderThesesList() {
  thesesListEl.innerHTML = '';
  theses.forEach((thesis, index) => {
    const item = document.createElement('div');
    item.className = 'thesis-item';
    const isChecked = activeTheses.includes(thesis.id);
    item.innerHTML = `
      <input type="checkbox" id="thesis-${index}" class="thesis-checkbox" ${
      isChecked ? 'checked' : ''
    }>
      <label for="thesis-${index}">${thesis.title}</label>
      <button class="delete-btn" title="Видалити">✕</button>
    `;

    const checkbox = item.querySelector('.thesis-checkbox');
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        if (!activeTheses.includes(thesis.id)) {
          activeTheses.push(thesis.id);
        }
      } else {
        activeTheses = activeTheses.filter((id) => id !== thesis.id);
      }
      updateOverlay();
    });

    const deleteBtn = item.querySelector('.delete-btn');
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteThesis(index);
    });

    thesesListEl.appendChild(item);
  });
}

// Update coverage overlay in editor
function updateOverlay() {
  if (!editor || segments.length === 0) return;

  const decorations = buildSegmentDecorations(
    segments,
    coverage,
    activeTheses,
    theses,
    {
      showBoundaries: debugMode,
      showPilcrows: pilcrowMode,
      threshold: relevanceThreshold,
    }
  );

  editor.dispatch({
    effects: [setDecorationsEffect.of(decorations)],
  });
}

// Add new thesis
addThesisBtn.addEventListener('click', async () => {
  const title = await showModal('Введіть тезу:', 'Назва теми');
  if (!title) return;

  const newThesis = {
    id: Date.now().toString(),
    title,
  };

  theses.push(newThesis);

  // Initialize coverage for new thesis in all existing segments
  for (const segment of segments) {
    if (!coverage[segment.id]) {
      coverage[segment.id] = {};
    }
    coverage[segment.id][newThesis.id] = {
      status: 'unknown',
      score: 0,
    };
  }

  await saveTheses();
  await saveCoverage();
  renderThesesList();
  updateOverlay();
});

// Delete thesis
async function deleteThesis(index) {
  const deletedThesis = theses[index];
  theses.splice(index, 1);

  // Remove from active list
  activeTheses = activeTheses.filter((id) => id !== deletedThesis.id);

  // Remove from coverage
  for (const segment of segments) {
    if (coverage[segment.id]) {
      delete coverage[segment.id][deletedThesis.id];
    }
  }

  await saveTheses();
  await saveCoverage();
  renderThesesList();
  updateOverlay();
}

// Save theses to disk
async function saveTheses() {
  try {
    const thesesPath = `${currentDirPath}/.textobserver/theses.json`;
    await window.api.writeFile(thesesPath, JSON.stringify(theses, null, 2));
  } catch (error) {
    console.error('Error saving theses:', error);
  }
}

// Save coverage to disk
async function saveCoverage() {
  try {
    const coveragePath = `${currentDirPath}/.textobserver/coverage.json`;
    await window.api.writeFile(coveragePath, JSON.stringify(coverage, null, 2));
  } catch (error) {
    console.error('Error saving coverage:', error);
  }
}

// Handle file open
window.api.onFileOpen((filePath) => {
  loadFile(filePath);
});

// Handle save
window.api.onSave(() => {
  saveFile();
});

// Track text changes and mark segments as unknown
function trackEdits() {
  const currentContent = editor.state.doc.toString();

  if (currentContent === lastSavedContent) return;

  // Simple diff: find first and last changed positions
  let startDiff = 0;
  let endDiff = 0;

  const minLen = Math.min(currentContent.length, lastSavedContent.length);
  for (let i = 0; i < minLen; i++) {
    if (currentContent[i] !== lastSavedContent[i]) {
      startDiff = i;
      break;
    }
  }

  for (let i = minLen - 1; i >= 0; i--) {
    if (currentContent[i] !== lastSavedContent[i]) {
      endDiff = i;
      break;
    }
  }

  const unknownSegmentIds = markAdjacentSegmentsUnknown(startDiff, endDiff, segments, coverage);
  unknownSegmentIds.forEach((id) => {
    if (coverage[id]) {
      Object.keys(coverage[id]).forEach((thesisId) => {
        coverage[id][thesisId].status = 'unknown';
      });
    }
  });

  console.log(`Marked ${unknownSegmentIds.length} segments as unknown`);
}

// Save current editor content
async function saveFile() {
  if (!currentFilePath || !editor) return;

  try {
    const content = editor.state.doc.toString();

    // Track changes before saving
    trackEdits();

    await window.api.writeFile(currentFilePath, content);
    lastSavedContent = content;
    await saveCoverage();
  } catch (error) {
    console.error('Error saving file:', error);
  }
}

// Get unknown segments that need classification
function getSegmentsNeedingClassification() {
  const tasks = [];

  for (const segment of segments) {
    const segmentCoverage = coverage[segment.id] || {};

    for (const thesis of theses) {
      const status = segmentCoverage[thesis.id];

      if (!status || status.status === 'unknown') {
        tasks.push({
          segmentId: segment.id,
          thesisId: thesis.id,
          segmentText: segment.text,
          thesisText: thesis.title,
        });
      }
    }
  }

  return tasks;
}

// Sync coverage with Gemini
syncBtn.addEventListener('click', async () => {
  if (!isInitialized()) {
    const apiKey = await showModal('Введіть Gemini API key:', 'Ваш API key');
    if (!apiKey) return;

    try {
      initializeGemini(apiKey);
      localStorage.setItem('gemini-api-key', apiKey);
    } catch (error) {
      console.error('Error initializing Gemini:', error);
      statusState = 'помилка';
      updateStatusBar();
      alert('Помилка при ініціалізації Gemini');
      return;
    }
  }

  const tasks = getSegmentsNeedingClassification();
  if (tasks.length === 0) {
    alert('Немає сегментів для синхронізації');
    return;
  }

  syncBtn.classList.add('syncing');
  syncBtn.disabled = true;
  statusState = 'аналізую';
  inProgressCount = tasks.length;
  resetTokenCounter();
  updateStatusBar();

  try {
    console.log(`Classifying ${tasks.length} segment-thesis pairs...`);
    totalPrompts++;

    const results = await classifySegmentsBatch(tasks);

    // Check if we got valid results
    if (!results || Object.keys(results).length === 0) {
      throw new Error('Немає результатів від API');
    }

    // Update coverage with results
    let successCount = 0;
    for (const [segmentId, classifications] of Object.entries(results)) {
      if (!coverage[segmentId]) {
        coverage[segmentId] = {};
      }

      for (const [thesisId, classification] of Object.entries(classifications)) {
        if (classification && classification.score !== undefined) {
          coverage[segmentId][thesisId] = {
            status: classification.relevant ? 'covered' : 'uncovered',
            score: classification.score || 0,
          };
          successCount++;
        }
      }
    }

    if (successCount === 0) {
      throw new Error('Не вдалося обробити результати');
    }

    analyzedSegments += Object.keys(results).length;
    totalTokens += getEstimatedTokensUsed();
    await saveCoverage();
    updateOverlay();

    statusState = 'готов';
    inProgressCount = 0;
    updateStatusBar();

    console.log('Sync complete');
    alert(`✅ Синхронізовано ${Object.keys(results).length} сегментів успішно`);
  } catch (error) {
    console.error('Error during sync:', error);
    statusState = 'помилка';
    inProgressCount = 0;
    analyzedSegments = 0; // Reset on error
    updateStatusBar();
    alert(`❌ Помилка синхронізації:\n${error.message}`);
  } finally {
    syncBtn.classList.remove('syncing');
    syncBtn.disabled = false;
  }
});

// Reset coverage
resetBtn.addEventListener('click', async () => {
  if (!currentFilePath) {
    alert('Файл не завантажений');
    return;
  }

  if (!confirm('Скинути все покриття? Всі аналізи будуть видалені.')) {
    return;
  }

  try {
    // Reset coverage for all segments to 'unknown'
    for (const segment of segments) {
      coverage[segment.id] = {};
      for (const thesis of theses) {
        coverage[segment.id][thesis.id] = {
          status: 'unknown',
          score: 0,
        };
      }
    }

    analyzedSegments = 0;
    totalPrompts = 0;
    totalTokens = 0;
    updateStatusBar();

    await saveCoverage();
    updateOverlay();

    alert(`Покриття скинуто. ${segments.length} сегментів готові до аналізу.`);
  } catch (error) {
    console.error('Error resetting coverage:', error);
    alert(`Помилка при скиданні: ${error.message}`);
  }
});

// Pilcrow: Toggle segment boundary markers (¶)
pilcrowBtn.addEventListener('click', () => {
  pilcrowMode = !pilcrowMode;
  pilcrowBtn.classList.toggle('active', pilcrowMode);
  updateOverlay();
});

// Debug: Toggle segment boundary visualization
debugBtn.addEventListener('click', () => {
  debugMode = !debugMode;
  debugBtn.classList.toggle('active', debugMode);

  if (debugMode) {
    console.log(`=== DEBUG MODE: ${segments.length} segments ===`);
    segments.forEach((seg, idx) => {
      console.log(`Segment ${idx}: "${seg.text.substring(0, 60)}..." (${seg.sentenceCount} sentences, ${seg.text.length} chars)`);
    });
  }

  updateOverlay();
});

// Initialize
function initializeApp() {
  initEditor();

  // Load saved API key
  const savedApiKey = localStorage.getItem('gemini-api-key');
  if (savedApiKey) {
    try {
      initializeGemini(savedApiKey);
      console.log('Gemini initialized with saved API key');
    } catch (error) {
      console.error('Error initializing saved API key:', error);
      localStorage.removeItem('gemini-api-key');
    }
  }
}

document.addEventListener('DOMContentLoaded', initializeApp);

// Save on Ctrl+S
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveFile();
  }
});
