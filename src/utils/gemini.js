import { GoogleGenerativeAI } from '@google/generative-ai';

let client = null;
const BATCH_SIZE = 10; // Process 10 segments per API call
const RELEVANCE_THRESHOLD = 60; // Score > 60 = relevant (0-20: not, 21-50: weak, 51-79: moderate, 80-100: high)
let estimatedTokensUsed = 0;

// Rough token estimation: ~1 token per 4 characters
function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

export function initializeGemini(apiKey) {
  client = new GoogleGenerativeAI(apiKey);
}

export function isInitialized() {
  return client !== null;
}

export function getEstimatedTokensUsed() {
  return estimatedTokensUsed;
}

export function resetTokenCounter() {
  estimatedTokensUsed = 0;
}

// Batch classify segments for all theses at once
// Processes in chunks of 10 segments per API call
export async function classifySegmentsBatch(classificationTasks) {
  if (!client) {
    throw new Error('Gemini not initialized. Set API key first.');
  }

  if (classificationTasks.length === 0) {
    return {};
  }

  // Group tasks by segment and thesis
  const segmentMap = {};
  const thesesSet = new Set();

  for (const task of classificationTasks) {
    if (!segmentMap[task.segmentId]) {
      segmentMap[task.segmentId] = {
        text: task.segmentText,
        theses: {},
      };
    }
    segmentMap[task.segmentId].theses[task.thesisId] = task.thesisText;
    thesesSet.add(task.thesisId);
  }

  const thesesList = Array.from(thesesSet);
  const segmentIds = Object.keys(segmentMap);

  const results = {};

  // Process segments in batches of 10
  for (let i = 0; i < segmentIds.length; i += BATCH_SIZE) {
    const batchSegmentIds = segmentIds.slice(i, i + BATCH_SIZE);
    const batchResults = await processSegmentBatch(
      batchSegmentIds,
      segmentMap,
      thesesList
    );

    Object.assign(results, batchResults);
  }

  return results;
}

async function processSegmentBatch(segmentIds, segmentMap, thesesList) {
  const model = client.getGenerativeModel({ model: 'gemini-2.5-flash-lite' });

  // Build segment descriptions
  const segmentsText = segmentIds
    .map((id, idx) => {
      const segment = segmentMap[id];
      return `SEGMENT ${idx + 1} [ID: ${id}]:\n${segment.text}`;
    })
    .join('\n\n---\n\n');

  // Build theses descriptions
  const thesesText = thesesList
    .map((thesisId, idx) => `${idx + 1}. ${segmentMap[Object.keys(segmentMap)[0]].theses[thesisId] || thesisId}`)
    .join('\n');

  const prompt = `Analyze the following text segments and determine their relevance to each thesis.
For each segment-thesis pair, respond with a relevance score (0-100) where:
- 0-20: Not relevant
- 21-50: Weakly relevant
- 51-79: Moderately relevant
- 80-100: Highly relevant

TEXT SEGMENTS:
${segmentsText}

THESES TO EVALUATE:
${thesesText}

Respond ONLY with valid JSON (no other text):
{
  "results": [
    {
      "segment_id": "seg_0",
      "scores": [85, 30, 65]
    },
    {
      "segment_id": "seg_1",
      "scores": [20, 90, 15]
    }
  ]
}

Each "scores" array must have exactly ${thesesList.length} values, one per thesis in order.`;

  // Estimate tokens for this batch (input + output)
  const estimatedInputTokens = estimateTokens(prompt);
  const estimatedOutputTokens = Math.ceil(segmentIds.length * thesesList.length * 2); // ~2 tokens per score
  estimatedTokensUsed += estimatedInputTokens + estimatedOutputTokens;

  const results = {};

  try {
    const response = await model.generateContent(prompt);
    const text = response.response.text();

    // Extract JSON
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);

      for (const result of parsed.results) {
        const segmentId = result.segment_id;
        results[segmentId] = {};

        for (let i = 0; i < thesesList.length; i++) {
          const thesisId = thesesList[i];
          const score = result.scores[i] || 0;

          results[segmentId][thesisId] = {
            relevant: score > RELEVANCE_THRESHOLD,
            score: Math.min(100, Math.max(0, score)),
          };
        }
      }
    }
  } catch (error) {
    console.error('Error in batch classification:', error);
    // Re-throw the error so it can be handled at the top level
    throw new Error(`Failed to classify segments: ${error.message}`);
  }

  return results;
}

// Simple single classification (for testing)
export async function classifySegment(segmentText, thesisText) {
  if (!client) {
    throw new Error('Gemini not initialized. Set API key first.');
  }

  const model = client.getGenerativeModel({ model: 'gemini-2.5-flash-lite' });

  const prompt = `Is this text excerpt relevant to the following thesis?

Text: """${segmentText}"""

Thesis: "${thesisText}"

Respond with JSON:
{
  "relevant": true/false,
  "score": 0-100
}`;

  const response = await model.generateContent(prompt);
  const text = response.response.text();

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }

  return { relevant: false, score: 0 };
}
