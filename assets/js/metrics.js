/**
 * web/assets/js/metrics.js
 * Hệ thống công thức toán học và bộ giải nén hồ sơ chi tiết từ vựng (schema v2)
 * cho từ điển tần suất tiếng Việt 8 miền VanhFreq8D.
 */

const NUM_DOMAINS = 8;
const NUM_SLICES = 100;
const DOMINANT_MIN_RAW_COUNT = 10;
const DOMINANT_MIN_SHARE_PCT = 25.0;

// ============================================================================
// 1. CÁC CÔNG THỨC TOÁN HỌC THUẦN TÚY
// ============================================================================

/**
 * Tính (pmw, ci_low_pmw, ci_high_pmw) theo khoảng tin cậy Wilson score 95%.
 * @param {number} freq
 * @param {number} denomTokens
 * @param {number} z
 * @returns {{ pmw: number, ciLow: number, ciHigh: number }}
 */
export function computeWilsonCiPmw(freq, denomTokens, z = 1.96) {
  if (!denomTokens || denomTokens <= 0) {
    return { pmw: 0, ciLow: 0, ciHigh: 0 };
  }
  const z2 = z * z;
  const n = Number(denomTokens);
  if (!freq || freq <= 0) {
    return {
      pmw: 0,
      ciLow: 0,
      ciHigh: (z2 / (n + z2)) * 1_000_000,
    };
  }

  const pHat = freq / n;
  const denomW = 1 + z2 / n;
  const centerW = (pHat + z2 / (2 * n)) / denomW;
  const halfW = (z * Math.sqrt((pHat * (1 - pHat)) / n + z2 / (4 * n * n))) / denomW;

  return {
    pmw: pHat * 1_000_000,
    ciLow: Math.max(0, (centerW - halfW) * 1_000_000),
    ciHigh: (centerW + halfW) * 1_000_000,
  };
}

/**
 * Cận dưới khoảng tin cậy Wilson score quy đổi ra PMW.
 */
export function computeWilsonLowerPmw(freq, denomTokens, z = 1.96) {
  if (!freq || freq <= 0 || !denomTokens || denomTokens <= 0) return 0;
  return computeWilsonCiPmw(freq, denomTokens, z).ciLow;
}

/**
 * Quy đổi PMW sang thang điểm Zipf: log10(PMW) + 3.
 */
export function computeZipf(pmw) {
  return pmw > 0 ? Math.log10(pmw) + 3 : 0;
}

/**
 * Tính điểm kết hợp logDice theo thang Sketch Engine (trần lý thuyết = 14.0).
 */
export function computeLogDice(coCount, freqX, freqY) {
  const denom = (freqX || 0) + (freqY || 0);
  if (!coCount || coCount <= 0 || denom <= 0) return 0;
  return 14 + Math.log2((2 * coCount) / denom);
}

/**
 * Tính nhãn Miền chủ đạo từ map/dict dữ liệu miền (`d`) và mảng mẫu số `domain_tokens`.
 * @param {number} rawCount
 * @param {Record<string, number[]>} domMap
 * @param {object} meta
 * @returns {string|null}
 */
export function computeDominantDomainLabel(rawCount, domMap, meta) {
  if ((rawCount || 0) < DOMINANT_MIN_RAW_COUNT || !domMap) return null;

  const domTokens = meta?.denominators?.domain_tokens || [];
  const domains = meta?.domains || [];
  let sumBalPmw = 0;
  let topDomId = 0;
  let topPmw = 0;

  for (let dId = 1; dId <= NUM_DOMAINS; dId += 1) {
    const tuple = domMap[String(dId)];
    const tok = Number(domTokens[dId - 1] || 0);
    if (!tuple || !tuple[0] || tok <= 0) continue;

    const dPmw = (Number(tuple[0]) * 1_000_000) / tok;
    sumBalPmw += dPmw;
    if (dPmw > topPmw) {
      topPmw = dPmw;
      topDomId = dId;
    }
  }

  if (sumBalPmw <= 0 || topDomId <= 0) return null;
  const sharePct = (topPmw / sumBalPmw) * 100;
  if (sharePct < DOMINANT_MIN_SHARE_PCT) return null;

  const domObj = domains.find((d) => Number(d.id) === topDomId);
  const domName = domObj ? domObj.name : `Miền ${topDomId}`;
  return `${domName} (${sharePct.toFixed(1)}%)`;
}

// ============================================================================
// 2. TÍNH CHỈ SỐ DẪN XUẤT CHO BẢNG CHỈ MỤC (TOÀN CỤC & TỪNG MIỀN)
// ============================================================================

/**
 * Tính các chỉ số dẫn xuất cấp toàn cục còn thiếu trên bản ghi bảng tần suất.
 */
export function computeGlobalDerivedMetric(item, metricKey, meta) {
  const globalTokens = Number(meta?.corpus?.global_tokens || 0);
  const f = Number(item.f || 0);

  switch (metricKey) {
    case 'pmw':
      return globalTokens > 0 ? (f * 1_000_000) / globalTokens : 0;
    case 'fa':
      return item.jd !== null && item.jd !== undefined ? Math.round(f * Number(item.jd)) : null;
    case 'zb':
      return item.pb !== null && item.pb !== undefined ? computeZipf(Number(item.pb)) : 0;
    case 'tpd': {
      const dc = Number(item.dc || 0);
      return dc > 0 ? f / dc : null;
    }
    case 'dom': {
      if (item._domComputed === undefined) {
        item._domComputed = computeDominantDomainLabel(f, item.d, meta);
      }
      return item._domComputed;
    }
    default:
      return item[metricKey] ?? null;
  }
}

/**
 * Tính hoặc trích xuất giá trị chỉ số của một miền cụ thể (domainId 1..8)
 * từ tuple gọn `[f, jd, dc]` (Tách POS) hoặc `[f, jd]` (Gộp POS).
 */
export function computeDomainMetricFromTuple(item, metricKey, domainId, meta) {
  const domTuple = item.d?.[String(domainId)];
  if (!domTuple) return null;

  const idxMap = item._domainIdx || {};
  const f = Number(domTuple[idxMap.f ?? 0] || 0);
  const jd = idxMap.jd !== undefined ? domTuple[idxMap.jd] : null;
  const dc = idxMap.dc !== undefined ? domTuple[idxMap.dc] : null;

  if (metricKey === 'f') return f;
  if (metricKey === 'jd') return jd ?? null;
  if (metricKey === 'dc') return dc ?? null;

  const domTokens = Number(meta?.denominators?.domain_tokens?.[domainId - 1] || 0);
  const domPmw = domTokens > 0 && f > 0 ? (f * 1_000_000) / domTokens : 0;

  switch (metricKey) {
    case 'pmw':
      return domPmw;
    case 'zb':
      return computeZipf(domPmw);
    case 'fa':
      return jd !== null && jd !== undefined ? Math.round(f * Number(jd)) : null;
    case 'u': {
      const pmwLow = computeWilsonLowerPmw(f, domTokens);
      const jdVal = jd !== null && jd !== undefined ? Number(jd) : 0;
      return pmwLow * (0.2 + 0.8 * jdVal);
    }
    case 'keyness': {
      const globalTokens = Number(meta?.corpus?.global_tokens || 0);
      const globalPmw = globalTokens > 0 ? (Number(item.f || 0) * 1_000_000) / globalTokens : 0;
      return globalPmw > 0 ? domPmw / globalPmw : null;
    }
    case 'tpd':
      return dc && Number(dc) > 0 ? f / Number(dc) : null;
    default:
      return null;
  }
}

// ============================================================================
// 3. GIẢI NÉN HỒ SƠ CHI TIẾT TỪ VỰNG (PROFILE SCHEMA V2 -> CẤU TRÚC HIỂN THỊ)
// ============================================================================

function buildPosIdToCodeMap(meta) {
  const map = new Map();
  (meta?.pos_tags || []).forEach((t) => {
    map.set(Number(t.id), t.code);
  });
  return map;
}

function hydrateDomainBreakdownAndSlices(rawProf, meta, globalPmw) {
  const domTokensArr = meta?.denominators?.domain_tokens || [];
  const sliceTokensMatrix = meta?.denominators?.slice_tokens || [];
  const domainsMeta = meta?.domains || [];
  const sparseSlices = rawProf.slices || {};

  const slicePmwMatrix = [];
  const domainRows = [];
  let sumBalPmw = 0;

  for (let dId = 1; dId <= NUM_DOMAINS; dId += 1) {
    const domInfo = domainsMeta.find((d) => Number(d.id) === dId);
    const domName = domInfo ? domInfo.name : `Miền ${dId}`;
    const domTok = Number(domTokensArr[dId - 1] || 0);
    const dSliceToks = sliceTokensMatrix[dId - 1] || [];
    const pairs = sparseSlices[String(dId)] || [];

    const pmwRow = new Array(NUM_SLICES).fill(0);
    const rates = new Array(NUM_SLICES).fill(0);
    let dCount = 0;

    for (let i = 0; i < pairs.length; i += 1) {
      const sId = Number(pairs[i][0]);
      const cnt = Number(pairs[i][1] || 0);
      dCount += cnt;
      if (sId >= 0 && sId < NUM_SLICES) {
        const sTok = Number(dSliceToks[sId] || 0);
        if (sTok > 0 && cnt > 0) {
          rates[sId] = cnt / sTok;
          pmwRow[sId] = rates[sId] * 1_000_000;
        }
      }
    }
    slicePmwMatrix.push(pmwRow);

    // Tính Juilland's D trên 100 lát cắt
    let jd = 0;
    if (dCount > 0) {
      const meanP = rates.reduce((acc, v) => acc + v, 0) / NUM_SLICES;
      if (meanP > 0) {
        const variance =
          rates.reduce((acc, p) => acc + (p - meanP) ** 2, 0) / (NUM_SLICES - 1);
        const cv = Math.sqrt(Math.max(0, variance)) / meanP;
        jd = Math.max(0, Math.min(1, 1 - cv / Math.sqrt(NUM_SLICES - 1)));
      }
    }

    const dPmw = domTok > 0 && dCount > 0 ? (dCount * 1_000_000) / domTok : 0;
    sumBalPmw += dPmw;

    domainRows.push({
      domain_id: dId,
      domain_name: domName,
      count: dCount,
      pmw: dPmw,
      bal_share_pct: 0,
      keyness: globalPmw > 0 ? dPmw / globalPmw : 0,
      juilland_d: jd,
    });
  }

  let topDomId = 0;
  let topSharePct = 0;
  for (let i = 0; i < domainRows.length; i += 1) {
    const row = domainRows[i];
    row.bal_share_pct = sumBalPmw > 0 ? (row.pmw / sumBalPmw) * 100 : 0;
    if (row.bal_share_pct > topSharePct) {
      topSharePct = row.bal_share_pct;
      topDomId = row.domain_id;
    }
  }

  let dominantDomain = null;
  if (
    Number(rawProf.f || 0) >= DOMINANT_MIN_RAW_COUNT &&
    topDomId > 0 &&
    topSharePct >= DOMINANT_MIN_SHARE_PCT
  ) {
    const topObj = domainRows.find((r) => r.domain_id === topDomId);
    dominantDomain = topObj ? `${topObj.domain_name} (${topSharePct.toFixed(1)}%)` : null;
  }

  return { domainRows, slicePmwMatrix, dominantDomain };
}

function hydrateYearlySeries(rawProf, meta) {
  const sparseYears = rawProf.years || {};
  const yearlyTokByDom = meta?.denominators?.yearly_tokens_by_domain || {};
  const domTokensArr = meta?.denominators?.domain_tokens || [];
  const globalTokens = Number(meta?.corpus?.global_tokens || 0);
  const thinThreshold = Number(meta?.corpus?.thin_year_token_threshold || 20_000_000);
  const undatedCode = Number(meta?.corpus?.undated_year_code || 9999);

  // Gom số đếm theo từng năm cho từng miền (1..8) và toàn cục (0)
  const countByDomYear = { 0: new Map() };
  const denomByDomYear = { 0: new Map() };
  const totalCountByDom = new Array(NUM_DOMAINS + 1).fill(0);

  for (let dId = 1; dId <= NUM_DOMAINS; dId += 1) {
    const dStr = String(dId);
    countByDomYear[dId] = new Map();
    denomByDomYear[dId] = new Map();

    const domDenoms = yearlyTokByDom[dStr] || {};
    for (const [yrStr, tokVal] of Object.entries(domDenoms)) {
      const yr = Number(yrStr);
      const tok = Number(tokVal || 0);
      if (tok > 0) {
        denomByDomYear[dId].set(yr, tok);
        denomByDomYear[0].set(yr, (denomByDomYear[0].get(yr) || 0) + tok);
      }
    }

    const pairs = sparseYears[dStr] || [];
    for (let i = 0; i < pairs.length; i += 1) {
      const yr = Number(pairs[i][0]);
      const cnt = Number(pairs[i][1] || 0);
      totalCountByDom[dId] += cnt;
      totalCountByDom[0] += cnt;
      countByDomYear[dId].set(yr, cnt);
      countByDomYear[0].set(yr, (countByDomYear[0].get(yr) || 0) + cnt);
    }
  }

  const timeSeriesByDomain = {};
  for (let dId = 0; dId <= NUM_DOMAINS; dId += 1) {
    const dDenomMap = denomByDomYear[dId];
    const dCountMap = countByDomYear[dId];
    const years = [...dDenomMap.keys()]
      .filter((yr) => yr !== undatedCode)
      .sort((a, b) => a - b);

    const denoms = [];
    const pmws = [];
    const ciLows = [];
    const ciHighs = [];

    for (let i = 0; i < years.length; i += 1) {
      const yr = years[i];
      const tok = dDenomMap.get(yr) || 0;
      const cnt = dCountMap.get(yr) || 0;
      const { pmw, ciLow, ciHigh } = computeWilsonCiPmw(cnt, tok);
      denoms.push(tok);
      pmws.push(pmw);
      ciLows.push(ciLow);
      ciHighs.push(ciHigh);
    }

    const scopeDenom = dId === 0 ? globalTokens : Number(domTokensArr[dId - 1] || 0);
    const pmwOverall =
      scopeDenom > 0 && totalCountByDom[dId] > 0
        ? (totalCountByDom[dId] * 1_000_000) / scopeDenom
        : 0;

    const undatedTok = dDenomMap.get(undatedCode) || 0;
    const undatedCnt = dCountMap.get(undatedCode) || 0;
    const pmwUndated = undatedTok > 0 ? (undatedCnt * 1_000_000) / undatedTok : null;

    timeSeriesByDomain[String(dId)] = {
      years,
      denoms,
      pmws,
      ci_lows: ciLows,
      ci_highs: ciHighs,
      thin_threshold: thinThreshold,
      pmw_overall: pmwOverall,
      pmw_undated: pmwUndated,
    };
  }

  return timeSeriesByDomain;
}

/**
 * Chuyển đổi đối tượng hồ sơ thô (schema v2) từ tệp mảnh JSON sang đối tượng đầy đủ
 * phục vụ cả Khung Hồ sơ chi tiết và Khung So sánh từ.
 * @param {object|null} rawProf
 * @param {object} meta
 * @returns {object|null}
 */
export function hydrateWordProfile(rawProf, meta) {
  if (!rawProf) return null;
  if (rawProf._hydrated) return rawProf;

  const isMerged = Boolean(rawProf.mp === 1 || rawProf.merge_pos);
  const totalFreq = Number(rawProf.f || 0);
  const globalTokens = Number(meta?.corpus?.global_tokens || 0);
  const globalPmw = globalTokens > 0 && totalFreq > 0 ? (totalFreq * 1_000_000) / globalTokens : 0;
  const pmwBal = Number(rawProf.pb ?? 0);
  const jd = Number(rawProf.jd ?? 0);
  const docCount = isMerged ? null : Number(rawProf.dc ?? 0);
  const luCount = isMerged ? null : Number(rawProf.lu ?? 0);

  const { domainRows, slicePmwMatrix, dominantDomain } = hydrateDomainBreakdownAndSlices(
    rawProf,
    meta,
    globalPmw
  );
  const timeSeriesByDomain = hydrateYearlySeries(rawProf, meta);
  const posIdMap = buildPosIdToCodeMap(meta);

  // Phân bổ POS của cùng mặt chữ: [[pos_id, count, in_web], ...]
  const rawPosBd = Array.isArray(rawProf.pos_bd) ? rawProf.pos_bd : [];
  const totalPosSum = rawPosBd.reduce((s, x) => s + Number(x[1] || 0), 0);
  const posBreakdown = rawPosBd.map((t) => {
    const pid = Number(t[0]);
    const cnt = Number(t[1] || 0);
    return {
      pos_id: pid,
      pos: posIdMap.get(pid) || 'X',
      count: cnt,
      pct: totalPosSum > 0 ? (cnt / totalPosSum) * 100 : 0,
      in_web: Boolean(t[2]),
    };
  });

  // Biến thể bề mặt: [surface, count, doc_count?]
  const rawVars = Array.isArray(rawProf.vars) ? rawProf.vars : [];
  let canonicalCount = 0;
  const targetLower = String(rawProf.w || '').toLowerCase();
  const variants = rawVars.map((v) => {
    const surf = String(v[0] || '');
    const cnt = Number(v[1] || 0);
    if (surf === rawProf.w || surf.toLowerCase() === targetLower && surf === rawProf.w) {
      canonicalCount += cnt;
    }
    return {
      surface: surf,
      count: cnt,
      doc_count: v.length > 2 ? Number(v[2] || 0) : null,
      pct: totalFreq > 0 ? (cnt / totalFreq) * 100 : 0,
    };
  });

  // Kết hợp loại từ:
  // Tách POS: [partner_word, partner_pos_id, count, doc_count, partner_freq, in_web]
  // Gộp POS : [partner_word, partner_pos_id, count, partner_freq, in_web]
  const rawCollocs = Array.isArray(rawProf.collocs) ? rawProf.collocs : [];
  const collocations = rawCollocs.map((c) => {
    const pWord = String(c[0] || '');
    const pPosId = Number(c[1] || 0);
    const coCount = Number(c[2] || 0);
    const coDocs = isMerged ? null : Number(c[3] || 0);
    const pFreq = Number((isMerged ? c[3] : c[4]) || 0);
    const inWeb = Boolean(isMerged ? c[4] : c[5]);
    return {
      partner_word: pWord,
      partner_pos_id: pPosId,
      partner_pos: posIdMap.get(pPosId) || 'X',
      count: coCount,
      doc_count: coDocs,
      partner_freq: pFreq,
      log_dice: computeLogDice(coCount, totalFreq, pFreq),
      in_web: inWeb,
    };
  });

  const [headCnt = 0, tailCnt = 0, bracketCnt = 0] = Array.isArray(rawProf.pos_cnt)
    ? rawProf.pos_cnt
    : [0, 0, 0];

  const hydrated = {
    _hydrated: true,
    word: String(rawProf.w || ''),
    merge_pos: isMerged,
    pos_label: isMerged ? null : String(rawProf.p || 'X'),
    pos_list: isMerged ? String(rawProf.p || '—') : null,
    flags: Number(rawProf.fl || 0),
    merged_members: rawProf.mm ?? null,

    usage_score: Number(rawProf.u ?? 0),
    raw_count: totalFreq,
    f_adj: Math.round(totalFreq * jd),
    f_lu:
      !isMerged && docCount > 0 && luCount !== null
        ? totalFreq * Math.min(1, luCount / docCount)
        : null,
    pmw: globalPmw,
    pmw_bal: pmwBal,
    zipf: computeZipf(globalPmw),
    zipf_bal: computeZipf(pmwBal),
    d_domain: Number(rawProf.dd ?? 0),
    juilland_d: jd,
    dominant_domain: dominantDomain,
    doc_count: docCount,
    logic_unit_count: luCount,
    tf_per_doc: !isMerged && docCount > 0 ? totalFreq / docCount : null,
    avg_rel_tf_ppm: !isMerged && rawProf.ppm !== undefined ? Number(rawProf.ppm) : null,

    head_ratio: totalFreq > 0 ? (Number(headCnt) / totalFreq) * 100 : 0,
    tail_ratio: totalFreq > 0 ? (Number(tailCnt) / totalFreq) * 100 : 0,
    bracket_ratio: totalFreq > 0 ? (Number(bracketCnt) / totalFreq) * 100 : 0,
    canonical_ratio: totalFreq > 0 ? (canonicalCount / totalFreq) * 100 : 0,

    pos_breakdown: posBreakdown,
    domain_breakdown: domainRows,
    slice_pmw_matrix: slicePmwMatrix,
    time_series_by_domain: timeSeriesByDomain,
    variants,
    collocations,

    merged_only_nf: Boolean(rawProf.only_nf === 1),
    merged_no_nf: rawProf.no_nf ? hydrateWordProfile(rawProf.no_nf, meta) : null,
  };

  return hydrated;
}