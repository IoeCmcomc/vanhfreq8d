/**
 * web/cong-cu/phan-tich-tu-vung-trong-van-ban/js/text_lexical_analyze_worker.js
 * Web Worker (ES Module) thực hiện:
 *  - Nạp và giải nén meta.json, lexicon_merged_head.json, lexicon_merged_tail.json
 *  - Dựng cây tiền tố (Trie) theo âm tiết & tách từ bằng Quy hoạch động (Unigram DP)
 *  - Hỗ trợ cả văn bản thô và văn bản đã tách từ bằng dấu `_`
 *  - Hỗ trợ chọn chỉ số xét hạng (u, f, pb, fa) và tính hồ sơ nghiêng miền theo từng ngưỡng
 */

import {
  createRowHydrator,
  getMetricValueForView,
  makeProfileLookupKey,
  normalizeGeneralQuery,
  resolveRowView,
} from '../../../assets/js/common.js';
import { computeZipf } from '../../../assets/js/metrics.js';
import { fetchJson } from '../../../assets/js/ui_utils.js';

// ============================================================================
// 1. HẰNG SỐ & TRẠNG THÁI BỘ NHỚ ĐỆM TRONG WORKER
// ============================================================================

const DEFAULT_DATA_BASE = '../../../data/';
const MATTR_WINDOW = 100;
const MAX_ANNOTATED_SEGMENTS = 50_000;

const WORD_CHAR_RE = /[\p{L}\p{M}\p{N}]/u;
const NUMBER_ONLY_RE = /^[\p{N}]+(?:[.,:/-][\p{N}]+)*$/u;
const URL_EMAIL_RE = /^(?:https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.-]+)$/iu;
const SENTENCE_END_RE = /[.!?…]+/;
const PROPER_WORD_RE = /^\p{Lu}[\p{L}\p{M}]*$/u;

const DP_OOV_LOG_PROB = -14.5;
const DP_MULTI_SYL_BONUS = 1.55;
const DP_PROPER_NOUN_BONUS = 0.8;

const ALLOWED_RANK_METRICS = new Set(['u', 'f', 'pb', 'fa']);

const BAND_DEFS = {
  rank: [
    { id: 'r1', label: 'Top 1.000', cssClass: 'tok-band-0', color: '#198754' },
    { id: 'r2', label: '1.001 – 3.000', cssClass: 'tok-band-1', color: '#0d6efd' },
    { id: 'r3', label: '3.001 – 5.000', cssClass: 'tok-band-2', color: '#d97706' },
    { id: 'r4', label: '5.001 – 10.000', cssClass: 'tok-band-3', color: '#fd7e14' },
    { id: 'r5', label: '> 10.000', cssClass: 'tok-band-4', color: '#dc3545' },
    { id: 'oov', label: 'Ngoài từ điển', cssClass: 'tok-band-oov', color: '#6c757d' },
  ],
  knltv: [
    { id: 'a', label: 'KNLTV Bậc A', cssClass: 'tok-band-0', color: '#198754' },
    { id: 'b', label: 'KNLTV Bậc B', cssClass: 'tok-band-1', color: '#0d6efd' },
    { id: 'c', label: 'KNLTV Bậc C', cssClass: 'tok-band-2', color: '#d97706' },
    { id: 'other', label: 'Ngoài KNLTV (trong từ điển)', cssClass: 'tok-band-3', color: '#fd7e14' },
    { id: 'oov', label: 'Ngoài từ điển', cssClass: 'tok-band-oov', color: '#6c757d' },
  ],
  zipf: [
    { id: 'z5', label: 'Zipf ≥ 5,0 (Rất cao)', cssClass: 'tok-band-0', color: '#198754' },
    { id: 'z4', label: 'Zipf 4,0 – 4,99', cssClass: 'tok-band-1', color: '#0d6efd' },
    { id: 'z3', label: 'Zipf 3,0 – 3,99', cssClass: 'tok-band-2', color: '#d97706' },
    { id: 'z2', label: 'Zipf 2,0 – 2,99', cssClass: 'tok-band-3', color: '#fd7e14' },
    { id: 'z1', label: 'Zipf < 2,0 (Hiếm)', cssClass: 'tok-band-4', color: '#dc3545' },
    { id: 'oov', label: 'Ngoài từ điển', cssClass: 'tok-band-oov', color: '#6c757d' },
  ],
  usage: [
    { id: 'u4', label: 'U ≥ 1.000', cssClass: 'tok-band-0', color: '#198754' },
    { id: 'u3', label: 'U 100 – 999', cssClass: 'tok-band-1', color: '#0d6efd' },
    { id: 'u2', label: 'U 10 – 99', cssClass: 'tok-band-2', color: '#d97706' },
    { id: 'u1', label: 'U 1 – 9,9', cssClass: 'tok-band-3', color: '#fd7e14' },
    { id: 'u0', label: 'U < 1', cssClass: 'tok-band-4', color: '#dc3545' },
    { id: 'oov', label: 'Ngoài từ điển', cssClass: 'tok-band-oov', color: '#6c757d' },
  ],
};

const state = {
  meta: null,
  rawRows: null,
  trieRoot: null,
  exactMap: new Map(),
  genMap: new Map(),
  maxWordSyllables: 1,
  totalLexWeight: 1,
  knltvBits: { a: 0, b: 0, c: 0 },
  rankCache: new Map(), // `${domainId}|${hideNpFw ? 1 : 0}|${rankMetric}` -> Map(rowRef -> rank)
};

// ============================================================================
// 2. NẠP DỮ LIỆU & XÂY DỰNG TRIE
// ============================================================================

function postProgress(message) {
  self.postMessage({ type: 'PROGRESS', message });
}

function normalizeUrlBase(base) {
  if (!base) return DEFAULT_DATA_BASE;
  return base.endsWith('/') ? base : `${base}/`;
}

function detectKnltvBits(meta) {
  const legend = Array.isArray(meta?.flag_legend) ? meta.flag_legend : [];
  let a = 0;
  let b = 0;
  let c = 0;

  for (let i = 0; i < legend.length; i += 1) {
    const item = legend[i];
    const bit = Number(item.flag_value || 0);
    if (!bit) continue;
    const text = `${item.code || ''} ${item.label || ''} ${item.description || ''}`.toLowerCase();
    if (!text.includes('knltv') && !text.includes('khung năng lực')) continue;
    if (/\b(?:bậc|level)\s*a\b|knltv[_\s-]*a\b/i.test(text)) a |= bit;
    else if (/\b(?:bậc|level)\s*b\b|knltv[_\s-]*b\b/i.test(text)) b |= bit;
    else if (/\b(?:bậc|level)\s*c\b|knltv[_\s-]*c\b/i.test(text)) c |= bit;
  }

  return { a, b, c };
}

async function ensureMeta(dataBaseUrl) {
  if (state.meta) return state.meta;
  const base = normalizeUrlBase(dataBaseUrl);
  state.meta = await fetchJson(`${base}meta.json`);
  state.knltvBits = detectKnltvBits(state.meta);
  return state.meta;
}

function getRowEffectiveFreq(row, domainId = 0) {
  const pb = Number(row.pb || 0);
  if (domainId === 0 && pb > 0) return pb;
  const f = Number(getMetricValueForView(row, 'f', domainId) || row.f || 0);
  return f > 0 ? f : 0.1;
}

function insertIntoTrie(syllables, entry, logProb) {
  let node = state.trieRoot;
  for (let i = 0; i < syllables.length; i += 1) {
    const syl = syllables[i];
    let next = node.children.get(syl);
    if (!next) {
      next = { children: new Map(), entries: null, bestLogProb: -Infinity };
      node.children.set(syl, next);
    }
    node = next;
  }
  if (!node.entries) node.entries = [];
  node.entries.push(entry);
  if (logProb > node.bestLogProb) {
    node.bestLogProb = logProb;
  }
}

function buildDictionaryIndexes(rows) {
  state.trieRoot = { children: new Map(), entries: null, bestLogProb: -Infinity };
  state.exactMap.clear();
  state.genMap.clear();
  let maxLen = 1;

  let totalWeight = 0;
  for (let i = 0; i < rows.length; i += 1) {
    totalWeight += getRowEffectiveFreq(rows[i], 0);
  }
  state.totalLexWeight = Math.max(totalWeight, 1);

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const w = row.w;
    if (!w) continue;

    const npKey = row._npKey || makeProfileLookupKey(w);
    const genKey = row._genKey || normalizeGeneralQuery(w);

    if (!state.exactMap.has(npKey)) state.exactMap.set(npKey, []);
    state.exactMap.get(npKey).push(row);

    if (!state.genMap.has(genKey)) state.genMap.set(genKey, []);
    state.genMap.get(genKey).push(row);

    const effFreq = getRowEffectiveFreq(row, 0);
    const logProb = Math.log(effFreq / state.totalLexWeight);
    row._logProb = logProb;

    const syls = genKey.split(' ').filter(Boolean);
    if (syls.length > 0 && syls.length <= 8) {
      insertIntoTrie(syls, row, logProb);
      if (syls.length > maxLen) maxLen = syls.length;
    }
  }

  state.maxWordSyllables = maxLen;
}

async function ensureLexicon(dataBaseUrl) {
  await ensureMeta(dataBaseUrl);
  if (state.rawRows) return;

  const base = normalizeUrlBase(dataBaseUrl);
  postProgress('Đang tải chỉ mục từ vựng (head & tail)...');

  const [headData, tailData] = await Promise.all([
    fetchJson(`${base}lexicon_merged_head.json`),
    fetchJson(`${base}lexicon_merged_tail.json`),
  ]);

  postProgress('Đang giải nén dữ liệu và dựng cây từ điển (Trie)...');

  const headHydrator = createRowHydrator(
    headData?.columns,
    headData?.domain_tuple_schema || state.meta?.domain_tuple_schema,
    state.meta
  );
  const tailHydrator = createRowHydrator(
    tailData?.columns,
    tailData?.domain_tuple_schema || state.meta?.domain_tuple_schema,
    state.meta
  );

  const headRows = Array.isArray(headData?.rows) ? headData.rows.map(headHydrator) : [];
  const tailRows = Array.isArray(tailData?.rows) ? tailData.rows.map(tailHydrator) : [];
  const allRows = headRows.concat(tailRows);

  state.rawRows = allRows;
  state.rankCache.clear();
  buildDictionaryIndexes(allRows);
}

/**
 * Lấy bảng xếp hạng theo chỉ số `rankMetric` cho cặp (domainId, hideNpFw), có cache.
 * Với phạm vi từng miền (`domainId > 0`), `pb` (PMW cân bằng) tự quy về `pmw` của miền đó.
 */
function getRankMap(domainId, hideNpFw, rankMetric = 'u') {
  const safeMetric = ALLOWED_RANK_METRICS.has(rankMetric) ? rankMetric : 'u';
  const effectiveMetric = domainId > 0 && safeMetric === 'pb' ? 'pmw' : safeMetric;
  const cacheKey = `${domainId}|${hideNpFw ? 1 : 0}|${effectiveMetric}`;
  if (state.rankCache.has(cacheKey)) {
    return state.rankCache.get(cacheKey);
  }

  const scored = [];
  for (let i = 0; i < state.rawRows.length; i += 1) {
    const raw = state.rawRows[i];
    if (hideNpFw && raw?.nf?.only) continue;
    const view = resolveRowView(raw, 'merged', hideNpFw);
    const val = Number(getMetricValueForView(view, effectiveMetric, domainId) || 0);
    const fVal = Number(getMetricValueForView(view, 'f', domainId) || 0);
    if (val <= 0 && fVal <= 0) continue;
    scored.push({ raw, val, f: fVal });
  }

  scored.sort((a, b) => {
    if (b.val !== a.val) return b.val - a.val;
    return b.f - a.f;
  });

  const rankMap = new Map();
  for (let i = 0; i < scored.length; i += 1) {
    rankMap.set(scored[i].raw, i + 1);
  }

  state.rankCache.set(cacheKey, rankMap);
  return rankMap;
}

// ============================================================================
// 3. TÁCH CHUỖI, CHỌN TỪ VỰNG & TÁCH TỪ BẰNG UNIGRAM DP
// ============================================================================

function pickBestEntry(candidates, surface, atSentenceStart, hideNpFw, domainId) {
  if (!candidates || candidates.length === 0) return null;

  let filtered = candidates;
  if (hideNpFw) {
    const nonNf = candidates.filter((c) => !c?.nf?.only);
    if (nonNf.length === 0) {
      return { raw: candidates[0], view: candidates[0], isNpFwOnly: true };
    }
    filtered = nonNf;
  }

  if (filtered.length === 1) {
    const raw = filtered[0];
    return {
      raw,
      view: resolveRowView(raw, 'merged', hideNpFw),
      isNpFwOnly: Boolean(raw?.nf?.only),
    };
  }

  if (!atSentenceStart) {
    const exactCase = filtered.find((c) => c.w === surface);
    if (exactCase) {
      return {
        raw: exactCase,
        view: resolveRowView(exactCase, 'merged', hideNpFw),
        isNpFwOnly: Boolean(exactCase?.nf?.only),
      };
    }
  } else {
    const lowerHit = filtered.find((c) => c.w === c.w.toLowerCase());
    if (lowerHit) {
      return {
        raw: lowerHit,
        view: resolveRowView(lowerHit, 'merged', hideNpFw),
        isNpFwOnly: Boolean(lowerHit?.nf?.only),
      };
    }
  }

  let best = filtered[0];
  let bestU = -1;
  for (let i = 0; i < filtered.length; i += 1) {
    const v = resolveRowView(filtered[i], 'merged', hideNpFw);
    const u = Number(getMetricValueForView(v, 'u', domainId) || 0);
    if (u > bestU) {
      bestU = u;
      best = filtered[i];
    }
  }

  return {
    raw: best,
    view: resolveRowView(best, 'merged', hideNpFw),
    isNpFwOnly: Boolean(best?.nf?.only),
  };
}

function splitRawSegments(text) {
  const tokens = [];
  const re = /(https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.-]+|\s+|[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*|[^\s\p{L}\p{M}\p{N}]+)/gu;
  let match;
  while ((match = re.exec(text)) !== null) {
    const s = match[0];
    if (/^\s+$/.test(s)) tokens.push({ text: s, kind: 'space' });
    else if (URL_EMAIL_RE.test(s)) tokens.push({ text: s, kind: 'url' });
    else if (NUMBER_ONLY_RE.test(s)) tokens.push({ text: s, kind: 'num' });
    else if (WORD_CHAR_RE.test(s)) tokens.push({ text: s, kind: 'syl' });
    else tokens.push({ text: s, kind: 'punct' });
  }
  return tokens;
}

function segmentPresegmented(text, hideNpFw, domainId) {
  const re = /(\s+|[^\s]+)/g;
  const result = [];
  let atSentStart = true;
  let match;

  while ((match = re.exec(text)) !== null) {
    const part = match[0];
    if (/^\s+$/.test(part)) {
      result.push({ text: part, kind: 'space', isWord: false });
      continue;
    }
    if (URL_EMAIL_RE.test(part)) {
      result.push({ text: part, kind: 'url', isWord: false });
      atSentStart = false;
      continue;
    }
    if (NUMBER_ONLY_RE.test(part)) {
      result.push({ text: part, kind: 'num', isWord: false });
      atSentStart = false;
      continue;
    }

    const leadMatch = part.match(/^([^\p{L}\p{M}\p{N}_]+)?(.+?)([^\p{L}\p{M}\p{N}_]+)?$/u);
    const leadPunct = leadMatch?.[1] || '';
    const core = leadMatch?.[2] || part;
    const trailPunct = leadMatch?.[3] || '';

    if (leadPunct) {
      result.push({ text: leadPunct, kind: 'punct', isWord: false });
      if (SENTENCE_END_RE.test(leadPunct)) atSentStart = true;
    }

    if (WORD_CHAR_RE.test(core)) {
      const displayWord = core.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
      const npKey = makeProfileLookupKey(displayWord);
      const genKey = normalizeGeneralQuery(displayWord);
      const candidates = state.exactMap.get(npKey) || state.genMap.get(genKey) || null;
      const picked = pickBestEntry(candidates, displayWord, atSentStart, hideNpFw, domainId);

      result.push({
        text: displayWord,
        kind: 'word',
        isWord: true,
        picked,
        syllableCount: displayWord.split(' ').filter(Boolean).length,
      });
      atSentStart = false;
    } else if (core) {
      result.push({ text: core, kind: 'punct', isWord: false });
      if (SENTENCE_END_RE.test(core)) atSentStart = true;
    }

    if (trailPunct) {
      result.push({ text: trailPunct, kind: 'punct', isWord: false });
      if (SENTENCE_END_RE.test(trailPunct)) atSentStart = true;
    }
  }

  return result;
}

function segmentClauseWithDP(clause, sentStart, hideNpFw, domainId) {
  const n = clause.length;
  if (n === 0) return [];

  const dp = new Array(n + 1).fill(-Infinity);
  const back = new Array(n + 1).fill(null);
  dp[0] = 0;

  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(dp[i])) continue;

    const oovScore = dp[i] + DP_OOV_LOG_PROB;
    if (oovScore > dp[i + 1]) {
      dp[i + 1] = oovScore;
      back[i + 1] = { prev: i, entries: null, isProperSpan: false };
    }

    let node = state.trieRoot;
    const maxJ = Math.min(n, i + state.maxWordSyllables);
    for (let j = i; j < maxJ; j += 1) {
      const nextNode = node.children.get(clause[j].key);
      if (!nextNode) break;
      node = nextNode;

      if (node.entries && node.entries.length > 0) {
        const sylLen = j - i + 1;
        const bonus = (sylLen - 1) * DP_MULTI_SYL_BONUS;
        const candScore = dp[i] + node.bestLogProb + bonus;
        if (candScore > dp[j + 1]) {
          dp[j + 1] = candScore;
          back[j + 1] = { prev: i, entries: node.entries, isProperSpan: false };
        }
      }
    }

    if (PROPER_WORD_RE.test(clause[i].rawText) && !(i === 0 && sentStart)) {
      const maxCapJ = Math.min(n - 1, i + 4);
      for (let j = i + 1; j <= maxCapJ; j += 1) {
        if (!PROPER_WORD_RE.test(clause[j].rawText)) break;
        const sylLen = j - i + 1;
        const capScore = dp[i] + DP_OOV_LOG_PROB + sylLen * DP_PROPER_NOUN_BONUS;
        if (capScore > dp[j + 1]) {
          dp[j + 1] = capScore;
          back[j + 1] = { prev: i, entries: null, isProperSpan: true };
        }
      }
    }
  }

  const spans = [];
  let cur = n;
  while (cur > 0) {
    const step = back[cur];
    if (!step) {
      spans.push({ start: cur - 1, end: cur - 1, entries: null });
      cur -= 1;
    } else {
      spans.push({ start: step.prev, end: cur - 1, entries: step.entries });
      cur = step.prev;
    }
  }
  spans.reverse();

  const out = [];
  for (let s = 0; s < spans.length; s += 1) {
    const sp = spans[s];
    const atSentStart = s === 0 && sentStart;
    let surface = '';
    for (let k = sp.start; k <= sp.end; k += 1) {
      if (k > sp.start) surface += clause[k].leadingSpace;
      surface += clause[k].rawText;
    }
    const cleanSurface = surface.replace(/\s+/g, ' ').trim();
    const picked = sp.entries
      ? pickBestEntry(sp.entries, cleanSurface, atSentStart, hideNpFw, domainId)
      : null;

    if (sp.start > 0 && clause[sp.start].leadingSpace) {
      out.push({ text: clause[sp.start].leadingSpace, kind: 'space', isWord: false });
    }

    out.push({
      text: cleanSurface,
      kind: 'word',
      isWord: true,
      picked,
      syllableCount: sp.end - sp.start + 1,
    });
  }

  return out;
}

function segmentWithTrie(text, hideNpFw, domainId) {
  const raw = splitRawSegments(text);
  const result = [];
  let atSentStart = true;
  let i = 0;

  while (i < raw.length) {
    const cur = raw[i];

    if (cur.kind !== 'syl') {
      result.push({ text: cur.text, kind: cur.kind, isWord: false });
      if (cur.kind === 'punct' && SENTENCE_END_RE.test(cur.text)) {
        atSentStart = true;
      } else if (cur.kind === 'space' && cur.text.includes('\n')) {
        atSentStart = true;
      }
      i += 1;
      continue;
    }

    const clause = [];
    let pendingSpace = '';
    while (i < raw.length) {
      if (raw[i].kind === 'syl') {
        clause.push({
          rawText: raw[i].text,
          key: normalizeGeneralQuery(raw[i].text),
          leadingSpace: pendingSpace,
        });
        pendingSpace = '';
        i += 1;
      } else if (raw[i].kind === 'space' && !raw[i].text.includes('\n')) {
        pendingSpace += raw[i].text;
        i += 1;
        if (i >= raw.length || raw[i].kind !== 'syl') break;
      } else {
        break;
      }
    }

    const segmented = segmentClauseWithDP(clause, atSentStart, hideNpFw, domainId);
    for (let k = 0; k < segmented.length; k += 1) {
      result.push(segmented[k]);
    }

    if (pendingSpace) {
      result.push({ text: pendingSpace, kind: 'space', isWord: false });
    }
    atSentStart = false;
  }

  return result;
}

// ============================================================================
// 4. PHÂN NGƯỠNG & TÍNH TOÁN CHỈ SỐ PHÂN TÍCH
// ============================================================================

function classifyBand({ grouping, inDict, rank, zb, u, fl }) {
  if (!inDict) return 'oov';

  switch (grouping) {
    case 'knltv': {
      const mask = Number(fl || 0);
      if (state.knltvBits.a && (mask & state.knltvBits.a) !== 0) return 'a';
      if (state.knltvBits.b && (mask & state.knltvBits.b) !== 0) return 'b';
      if (state.knltvBits.c && (mask & state.knltvBits.c) !== 0) return 'c';
      return 'other';
    }
    case 'zipf': {
      const z = Number(zb || 0);
      if (z >= 5.0) return 'z5';
      if (z >= 4.0) return 'z4';
      if (z >= 3.0) return 'z3';
      if (z >= 2.0) return 'z2';
      return 'z1';
    }
    case 'usage': {
      const uv = Number(u || 0);
      if (uv >= 1000) return 'u4';
      if (uv >= 100) return 'u3';
      if (uv >= 10) return 'u2';
      if (uv >= 1) return 'u1';
      return 'u0';
    }
    case 'rank':
    default: {
      if (rank !== null && rank <= 1000) return 'r1';
      if (rank !== null && rank <= 3000) return 'r2';
      if (rank !== null && rank <= 5000) return 'r3';
      if (rank !== null && rank <= 10000) return 'r4';
      return 'r5';
    }
  }
}

function computeMattr(tokenKeys, windowSize = MATTR_WINDOW) {
  const n = tokenKeys.length;
  if (n === 0) return null;
  if (n <= windowSize) {
    return new Set(tokenKeys).size / n;
  }

  const freqMap = new Map();
  for (let i = 0; i < windowSize; i += 1) {
    const k = tokenKeys[i];
    freqMap.set(k, (freqMap.get(k) || 0) + 1);
  }

  let sumTtr = freqMap.size / windowSize;
  const numWindows = n - windowSize + 1;

  for (let i = windowSize; i < n; i += 1) {
    const outKey = tokenKeys[i - windowSize];
    const outCnt = freqMap.get(outKey) - 1;
    if (outCnt <= 0) freqMap.delete(outKey);
    else freqMap.set(outKey, outCnt);

    const inKey = tokenKeys[i];
    freqMap.set(inKey, (freqMap.get(inKey) || 0) + 1);
    sumTtr += freqMap.size / windowSize;
  }

  return sumTtr / numWindows;
}

function analyzeText({
  text,
  grouping = 'rank',
  rankMetric = 'u',
  domainId = 0,
  hideNpFw = true,
  presegmented = false,
}) {
  const safeDomainId = Number(domainId) || 0;
  const safeGrouping = BAND_DEFS[grouping] ? grouping : 'rank';
  const safeRankMetric = ALLOWED_RANK_METRICS.has(rankMetric) ? rankMetric : 'u';
  const bandDefs = BAND_DEFS[safeGrouping];
  const bandDefById = new Map(bandDefs.map((b) => [b.id, b]));
  const rankMap = getRankMap(safeDomainId, hideNpFw, safeRankMetric);

  const segments = presegmented
    ? segmentPresegmented(text, hideNpFw, safeDomainId)
    : segmentWithTrie(text, hideNpFw, safeDomainId);

  const domTokensArr = state.meta?.denominators?.domain_tokens || [];
  const domainsMeta = state.meta?.domains || [];
  const domainNames = [];
  for (let dId = 1; dId <= 8; dId += 1) {
    const info = domainsMeta.find((d) => Number(d.id) === dId);
    domainNames.push(info ? info.name : `Miền ${dId}`);
  }

  const totalDomainScores = new Array(8).fill(0);
  const bandDomainScores = new Map(bandDefs.map((b) => [b.id, new Array(8).fill(0)]));

  const wordAggMap = new Map();
  const bandTokenCounts = new Map(bandDefs.map((b) => [b.id, 0]));
  const bandTypeCounts = new Map(bandDefs.map((b) => [b.id, 0]));

  const tokenKeys = [];
  const annotatedSegments = [];
  let annotatedTruncated = false;

  let totalTokens = 0;
  let inDictTokens = 0;
  let oovTokens = 0;
  let skippedNpFwTokens = 0;
  let multiSylTokens = 0;
  let top3kTokens = 0;
  let zipfWeightedSum = 0;
  let zipfWeightedCount = 0;
  let sentenceCount = 0;
  let hasWordInCurrentSent = false;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];

    if (!seg.isWord) {
      if (seg.kind === 'punct' && SENTENCE_END_RE.test(seg.text) && hasWordInCurrentSent) {
        sentenceCount += 1;
        hasWordInCurrentSent = false;
      }
      if (annotatedSegments.length < MAX_ANNOTATED_SEGMENTS) {
        annotatedSegments.push({ t: seg.text, w: 0 });
      } else {
        annotatedTruncated = true;
      }
      continue;
    }

    hasWordInCurrentSent = true;
    const picked = seg.picked;

    if (hideNpFw && picked?.isNpFwOnly) {
      skippedNpFwTokens += 1;
      if (annotatedSegments.length < MAX_ANNOTATED_SEGMENTS) {
        annotatedSegments.push({ t: seg.text, w: 0, np: 1 });
      } else {
        annotatedTruncated = true;
      }
      continue;
    }

    const inDict = Boolean(picked && !picked.isNpFwOnly);
    const view = inDict ? picked.view : null;
    const raw = inDict ? picked.raw : null;

    const displayWord = inDict ? view.w : seg.text;
    const aggKey = inDict
      ? `in:${makeProfileLookupKey(view.w)}`
      : `oov:${makeProfileLookupKey(seg.text)}`;

    const rank = inDict ? (rankMap.get(raw) ?? null) : null;
    const uVal = inDict ? getMetricValueForView(view, 'u', safeDomainId) : null;
    const zbVal = inDict
      ? (getMetricValueForView(view, 'zb', safeDomainId) ?? computeZipf(Number(view.pb || 0)))
      : null;
    const ddVal = inDict && safeDomainId === 0 ? (view.dd ?? null) : null;
    const jdVal = inDict ? getMetricValueForView(view, 'jd', safeDomainId) : null;
    const flVal = inDict ? Number(view.fl || 0) : 0;

    const bandId = classifyBand({
      grouping: safeGrouping,
      inDict,
      rank,
      zb: zbVal,
      u: uVal,
      fl: flVal,
    });
    const bandInfo = bandDefById.get(bandId) || bandDefs[bandDefs.length - 1];

    totalTokens += 1;
    tokenKeys.push(aggKey);
    if (seg.syllableCount > 1) multiSylTokens += 1;

    if (inDict) {
      inDictTokens += 1;
      if (rank !== null && rank <= 3000) top3kTokens += 1;
      if (zbVal !== null && Number.isFinite(Number(zbVal)) && Number(zbVal) > 0) {
        zipfWeightedSum += Number(zbVal);
        zipfWeightedCount += 1;
      }

      // Cộng dồn trọng số nghiêng miền cho cả Tổng cộng lẫn từng ngưỡng
      const domMap = view.d || {};
      let sumPmw = 0;
      const tmpPmw = new Array(8).fill(0);
      for (let dId = 1; dId <= 8; dId += 1) {
        const tuple = domMap[String(dId)];
        const dTok = Number(domTokensArr[dId - 1] || 0);
        if (!tuple || !tuple[0] || dTok <= 0) continue;
        const dPmw = (Number(tuple[0]) * 1_000_000) / dTok;
        tmpPmw[dId - 1] = dPmw;
        sumPmw += dPmw;
      }
      if (sumPmw > 0) {
        const bScores = bandDomainScores.get(bandId);
        for (let idx = 0; idx < 8; idx += 1) {
          const share = tmpPmw[idx] / sumPmw;
          totalDomainScores[idx] += share;
          if (bScores) bScores[idx] += share;
        }
      }
    } else {
      oovTokens += 1;
    }

    bandTokenCounts.set(bandId, (bandTokenCounts.get(bandId) || 0) + 1);

    let entry = wordAggMap.get(aggKey);
    if (!entry) {
      entry = {
        key: aggKey,
        w: displayWord,
        cnt: 0,
        pct: 0,
        rank,
        bandId,
        bandLabel: bandInfo.label,
        bandCss: bandInfo.cssClass,
        u: uVal !== null ? Number(uVal) : null,
        zb: zbVal !== null ? Number(zbVal) : null,
        dd: ddVal !== null ? Number(ddVal) : null,
        jd: jdVal !== null ? Number(jdVal) : null,
        fl: flVal,
        p: inDict ? view.p : null,
        inDict,
      };
      wordAggMap.set(aggKey, entry);
      bandTypeCounts.set(bandId, (bandTypeCounts.get(bandId) || 0) + 1);
    }
    entry.cnt += 1;

    if (annotatedSegments.length < MAX_ANNOTATED_SEGMENTS) {
      annotatedSegments.push({
        t: seg.text,
        w: 1,
        k: aggKey,
        b: bandId,
        c: bandInfo.cssClass,
      });
    } else {
      annotatedTruncated = true;
    }
  }

  if (hasWordInCurrentSent) {
    sentenceCount += 1;
  }

  const wordList = [...wordAggMap.values()];
  const totalTypes = wordList.length;

  for (let i = 0; i < wordList.length; i += 1) {
    wordList[i].pct = totalTokens > 0 ? (wordList[i].cnt / totalTokens) * 100 : 0;
  }

  wordList.sort((a, b) => {
    if (b.cnt !== a.cnt) return b.cnt - a.cnt;
    return a.w.localeCompare(b.w, 'vi');
  });

  const bandSummary = bandDefs.map((b) => {
    const tok = bandTokenCounts.get(b.id) || 0;
    const typ = bandTypeCounts.get(b.id) || 0;
    return {
      id: b.id,
      label: b.label,
      cssClass: b.cssClass,
      color: b.color,
      tokens: tok,
      tokenPct: totalTokens > 0 ? (tok / totalTokens) * 100 : 0,
      types: typ,
      typePct: totalTypes > 0 ? (typ / totalTypes) * 100 : 0,
    };
  });

  // Hồ sơ nghiêng miền tổng cộng (cho KPI)
  const totalDomainScore = totalDomainScores.reduce((acc, v) => acc + v, 0);
  let topDomainName = null;
  let topDomainShare = -1;

  for (let idx = 0; idx < 8; idx += 1) {
    const sharePct = totalDomainScore > 0 ? (totalDomainScores[idx] / totalDomainScore) * 100 : 0;
    if (totalDomainScore > 0 && sharePct > topDomainShare) {
      topDomainShare = sharePct;
      topDomainName = `${domainNames[idx]} (${sharePct.toFixed(1)}%)`;
    }
  }

  // Ma trận hồ sơ nghiêng miền cho từng ngưỡng + Tổng cộng (7 thanh ngang)
  const rowsByBand = bandDefs.map((b) => {
    const scores = bandDomainScores.get(b.id) || new Array(8).fill(0);
    const sum = scores.reduce((acc, v) => acc + v, 0);
    return {
      id: b.id,
      label: b.label,
      hasData: sum > 0,
      shares: scores.map((v) => (sum > 0 ? (v / sum) * 100 : 0)),
    };
  });
  rowsByBand.push({
    id: 'total',
    label: 'Tổng cộng',
    hasData: totalDomainScore > 0,
    shares: totalDomainScores.map((v) => (totalDomainScore > 0 ? (v / totalDomainScore) * 100 : 0)),
  });

  const oovTypes = bandTypeCounts.get('oov') || 0;

  return {
    options: {
      grouping: safeGrouping,
      rankMetric: safeRankMetric,
      domainId: safeDomainId,
      hideNpFw: Boolean(hideNpFw),
      presegmented: Boolean(presegmented),
    },
    kpis: {
      totalTokens,
      totalTypes,
      ttr: totalTokens > 0 ? totalTypes / totalTokens : null,
      cov3kPct: totalTokens > 0 ? (top3kTokens / totalTokens) * 100 : null,
      inDictPct: totalTokens > 0 ? (inDictTokens / totalTokens) * 100 : null,
      oovTokens,
      oovTypes,
      skippedNpFwTokens,
      mattr100: computeMattr(tokenKeys, MATTR_WINDOW),
      guiraudR: totalTokens > 0 ? totalTypes / Math.sqrt(totalTokens) : null,
      avgSentLen: sentenceCount > 0 ? totalTokens / sentenceCount : null,
      multiSylPct: totalTokens > 0 ? (multiSylTokens / totalTokens) * 100 : null,
      avgZipf: zipfWeightedCount > 0 ? zipfWeightedSum / zipfWeightedCount : null,
      topDomainName,
    },
    bandSummary,
    domainProfileByBand: {
      domainNames,
      rows: rowsByBand,
    },
    wordList,
    annotatedSegments,
    annotatedTruncated,
  };
}

// ============================================================================
// 5. LẮNG NGHE THÔNG ĐIỆP TỪ TRANG CHÍNH
// ============================================================================

self.onmessage = async (event) => {
  const { type, dataBaseUrl, payload } = event.data || {};

  try {
    if (type === 'INIT') {
      const meta = await ensureMeta(dataBaseUrl);
      self.postMessage({ type: 'INIT_DONE', meta });
      return;
    }

    if (type === 'ANALYZE') {
      await ensureLexicon(dataBaseUrl);
      postProgress('Đang tách từ và tính toán chỉ số...');
      const result = analyzeText(payload || {});
      self.postMessage({ type: 'ANALYZE_DONE', result });
    }
  } catch (err) {
    self.postMessage({
      type: 'ERROR',
      message: err?.message || 'Đã xảy ra lỗi khi xử lý dữ liệu trong worker.',
    });
  }
};