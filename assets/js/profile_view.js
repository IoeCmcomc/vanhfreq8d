/**
 * web/assets/js/profile_view.js
 * Dựng giao diện Hồ sơ chi tiết từ vựng (Khung 2) cho từ điển tần suất VanhFreq8D.
 */

import {
  escapeHtml,
  formatDominantDomain,
  formatNumberVi,
  formatPosTooltip,
  isItemInCompare,
  renderFlagBadgesHtml,
} from './common.js';

import {
  buildProfileUrl,
  shouldHandleClientNavigation,
} from './router.js';

import {
  destroyChart,
  getSeriesColor,
  hexToRgba,
  wilsonBandPlugin,
} from './ui_utils.js';

let domainChartInstance = null;
let yearlyChartInstance = null;

// ============================================================================
// 2. PHẦN ĐẦU MỤC, CHUYỂN ĐỔI POS & LƯỚI CHỈ SỐ CỐT LÕI
// ============================================================================

function renderPosSwitcher(bundle, profile, hideNpFw, callbacks) {
  const container = document.getElementById('profile-pos-switcher');
  if (!container) return;

  const {
    availableSplitPos = [],
    splitPosWords = {},
    hasMerged = false,
    profile: rawProfile = null,
  } = bundle;
  const isMergedActive = Boolean(profile?.merge_pos);
  const activePos = profile?.pos_label || null;
  const fallbackWord = profile?.word || '';

  const buttons = [];

  for (let i = 0; i < availableSplitPos.length; i += 1) {
    const posCode = availableSplitPos[i];
    const posWord = splitPosWords[posCode] || fallbackWord;
    const isActive = !isMergedActive && activePos === posCode;
    const isDimmedNf = Boolean(hideNpFw && !isActive && (posCode === 'Np' || posCode === 'FW'));

    if (isDimmedNf) {
      buttons.push(
        `<button type="button" class="btn btn-outline-secondary opacity-50" disabled aria-disabled="true">${escapeHtml(posCode)}</button>`
      );
    } else {
      const cls = isActive ? 'btn-primary' : 'btn-outline-secondary';
      const href = buildProfileUrl(posWord, 'split', posCode);
      buttons.push(
        `<a href="${escapeHtml(href)}" class="btn ${cls}" data-variant-mode="split" data-variant-pos="${escapeHtml(posCode)}" data-variant-word="${escapeHtml(posWord)}">${escapeHtml(posCode)}</a>`
      );
    }
  }

  if (hasMerged) {
    const mergedWord = hideNpFw
      ? rawProfile?.merged_no_nf?.word || bundle.nonNfMergedWord || fallbackWord
      : isMergedActive
        ? fallbackWord
        : splitPosWords?.[activePos] || rawProfile?.word || fallbackWord;
    const cls = isMergedActive ? 'btn-primary' : 'btn-outline-secondary';
    const href = buildProfileUrl(mergedWord, 'merged', null);
    buttons.push(
      `<a href="${escapeHtml(href)}" class="btn ${cls}" data-variant-mode="merged" data-variant-pos="" data-variant-word="${escapeHtml(mergedWord)}">Gộp POS</a>`
    );
  }

  container.innerHTML = buttons.join('');

  container.querySelectorAll('a[data-variant-mode]').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (!shouldHandleClientNavigation(e)) return;
      e.preventDefault();
      const nextMode = link.getAttribute('data-variant-mode') || 'split';
      const nextPos = link.getAttribute('data-variant-pos') || null;
      const nextWord = link.getAttribute('data-variant-word') || fallbackWord;
      callbacks.onSwitchProfileVariant?.(nextMode, nextPos, nextWord);
    });
  });
}

function syncCompareButtonState(profile, callbacks) {
  const btn = document.getElementById('btn-profile-add-compare');
  if (!btn || !profile) return;

  const mode = profile.merge_pos ? 'merged' : 'split';
  const pos = profile.merge_pos ? null : profile.pos_label;
  const alreadyAdded = isItemInCompare(profile.word, mode, pos);

  if (alreadyAdded) {
    btn.className = 'btn btn-primary btn-sm';
    btn.innerHTML = '<i class="bi bi-check2 me-1"></i>Đã trong danh sách so sánh';
  } else {
    btn.className = 'btn btn-outline-primary btn-sm';
    btn.innerHTML = '<i class="bi bi-plus-lg me-1"></i>Thêm vào so sánh';
  }

  btn.onclick = () => {
    callbacks.onAddCompare?.();
    syncCompareButtonState(profile, callbacks);
  };
}

function renderProfileHeader(
  profile,
  rawProfile,
  meta,
  hideNpFw,
  splitPosWords,
  mergedVariantWords,
  callbacks
) {
  const titleEl = document.getElementById('prof-word-title');
  const posBadgeEl = document.getElementById('prof-pos-badge');
  const flagsEl = document.getElementById('prof-flags-container');
  const subtitleEl = document.getElementById('prof-subtitle');
  const orthoEl = document.getElementById('prof-ortho-summary');
  const posBdWrap = document.getElementById('prof-pos-breakdown-wrap');
  const posBdList = document.getElementById('prof-pos-breakdown-list');

  if (titleEl) titleEl.textContent = profile.word;

  if (posBadgeEl) {
    if (profile.merge_pos) {
      posBadgeEl.classList.add('d-none');
      posBadgeEl.textContent = '';
      posBadgeEl.removeAttribute('title');
    } else {
      posBadgeEl.textContent = profile.pos_label || '—';
      posBadgeEl.className = 'badge text-bg-primary';
      posBadgeEl.title = formatPosTooltip(profile.pos_label, meta);
    }
  }

  if (flagsEl) {
    flagsEl.innerHTML = renderFlagBadgesHtml(profile.flags, meta?.flag_legend || []);
  }

  if (subtitleEl) {
    const parts = [];
    if (profile.merge_pos) {
      parts.push(`Các từ loại cấu thành: ${escapeHtml(profile.pos_list || '—')}`);
    }
    if (Array.isArray(profile.merged_members) && profile.merged_members.length > 0) {
      parts.push(`Biến thể hợp nhất: ${escapeHtml(profile.merged_members.join(', '))}`);
    } else if (typeof profile.merged_members === 'string' && profile.merged_members.trim()) {
      parts.push(`Biến thể hợp nhất: ${escapeHtml(profile.merged_members.trim())}`);
    }
    
    const otherCaseWords = (Array.isArray(mergedVariantWords) ? mergedVariantWords : []).filter(
      (w) => w && w !== profile.word
    );
    if (profile.merge_pos && otherCaseWords.length > 0) {
      const linksHtml = otherCaseWords
        .map((w) => {
          const href = buildProfileUrl(w, 'merged', null);
          return `<a href="${escapeHtml(href)}" class="text-decoration-none fw-medium prof-case-jump" data-word="${escapeHtml(w)}">${escapeHtml(w)}</a>`;
        })
        .join(', ');
      parts.push(`Dạng chữ khác cùng mặt từ: ${linksHtml}`);
    }

    const hasFilteredNf = Boolean(
      profile.merge_pos &&
        (rawProfile?.merged_no_nf ||
          (rawProfile?.pos_breakdown || []).some((x) => x.pos === 'Np' || x.pos === 'FW'))
    );

    let inlineNoteHtml = '';
    if (hasFilteredNf && hideNpFw) {
      inlineNoteHtml = `
        <div class="mt-1 d-flex flex-wrap align-items-center gap-2 text-body-secondary">
          <span><i class="bi bi-funnel me-1"></i>Đang ẩn danh từ riêng (<code>Np</code>) và từ ngoại ngữ (<code>FW</code>) khỏi số liệu gộp.</span>
          <button type="button" class="btn btn-link btn-sm p-0 align-baseline text-decoration-none" id="btn-prof-inline-toggle-nf">Hiện cả Np & FW</button>
        </div>`;
    } else if (hasFilteredNf && !hideNpFw) {
      inlineNoteHtml = `
        <div class="mt-1 d-flex flex-wrap align-items-center gap-2 text-body-secondary">
          <span><i class="bi bi-layers me-1"></i>Đang gộp cả danh từ riêng (<code>Np</code>) và từ ngoại ngữ (<code>FW</code>).</span>
          <button type="button" class="btn btn-link btn-sm p-0 align-baseline text-decoration-none" id="btn-prof-inline-toggle-nf">Ẩn Np & FW</button>
        </div>`;
    }

    subtitleEl.innerHTML = `${parts.join(' <span class="mx-1">·</span> ')}${inlineNoteHtml}`;

    document.getElementById('btn-prof-inline-toggle-nf')?.addEventListener('click', () => {
      callbacks.onToggleHideNpFw?.(!hideNpFw);
    });
    
    subtitleEl.querySelectorAll('a.prof-case-jump').forEach((link) => {
      link.addEventListener('click', (e) => {
        if (!shouldHandleClientNavigation(e)) return;
        e.preventDefault();
        const targetWord = link.getAttribute('data-word');
        if (targetWord) {
          callbacks.onSwitchProfileVariant?.('merged', null, targetWord);
        }
      });
    });
  }

  if (orthoEl) {
    orthoEl.innerHTML = [
      `Nguyên dạng: <strong>${formatNumberVi(profile.canonical_ratio, 1)}%</strong>`,
      `Đầu câu: <strong>${formatNumberVi(profile.head_ratio, 1)}%</strong>`,
      `Cuối câu: <strong>${formatNumberVi(profile.tail_ratio, 1)}%</strong>`,
      `Trong ngoặc: <strong>${formatNumberVi(profile.bracket_ratio, 1)}%</strong>`,
    ].join(' <span class="mx-1 text-body-tertiary">|</span> ');
  }

  // Thanh tỷ lệ các từ loại của cùng mặt chữ trong ngữ liệu
  let posBreakdown = Array.isArray(profile.pos_breakdown) ? profile.pos_breakdown : [];
  if (profile.merge_pos && hideNpFw) {
    const filteredBd = posBreakdown.filter((item) => item.pos !== 'Np' && item.pos !== 'FW');
    const sumCount = filteredBd.reduce((acc, item) => acc + Number(item.count || 0), 0);
    posBreakdown = filteredBd.map((item) => ({
      ...item,
      pct: sumCount > 0 ? (Number(item.count || 0) / sumCount) * 100 : 0,
    }));
  }

  if (posBdWrap && posBdList) {
    if (posBreakdown.length === 0) {
      posBdWrap.classList.add('d-none');
      posBdList.innerHTML = '';
    } else {
      posBdWrap.classList.remove('d-none');
      posBdList.innerHTML = posBreakdown
        .map((item) => {
          const isCurrent = !profile.merge_pos && item.pos === profile.pos_label;
          const isDimmedNf = Boolean(
            hideNpFw && !isCurrent && (item.pos === 'Np' || item.pos === 'FW')
          );
          const label = `${escapeHtml(item.pos)}: ${formatNumberVi(item.pct, 1)}% (${formatNumberVi(item.count, 0)})`;
          const posTip = escapeHtml(formatPosTooltip(item.pos, meta));

          if (item.in_web && !isCurrent && !isDimmedNf) {
            const targetWord = splitPosWords?.[item.pos] || profile.word;
            const jumpHref = buildProfileUrl(targetWord, 'split', item.pos);
            return `<a href="${escapeHtml(jumpHref)}" class="badge text-bg-light border text-decoration-none text-body prof-pos-jump" data-pos="${escapeHtml(item.pos)}" data-word="${escapeHtml(targetWord)}" title="${posTip}">${label}</a>`;
          }
          const badgeCls = isCurrent
            ? 'text-bg-primary'
            : isDimmedNf
              ? 'text-bg-light border text-body-tertiary opacity-50'
              : 'text-bg-light border text-body-secondary';
          return `<span class="badge ${badgeCls} fw-normal" title="${posTip}">${label}</span>`;
        })
        .join('');

      posBdList.querySelectorAll('a.prof-pos-jump').forEach((link) => {
        link.addEventListener('click', (e) => {
          if (!shouldHandleClientNavigation(e)) return;
          e.preventDefault();
          const targetPos = link.getAttribute('data-pos');
          const targetWord = link.getAttribute('data-word') || profile.word;
          if (targetPos) {
            callbacks.onSwitchProfileVariant?.('split', targetPos, targetWord);
          }
        });
      });
    }
  }
}

function renderKpiGrid(profile, meta) {
  const grid = document.getElementById('prof-kpi-grid');
  if (!grid) return;

  const isMerged = Boolean(profile.merge_pos);
  const kpis = [
    {
      label: 'Điểm SD (U)',
      value: formatNumberVi(profile.usage_score, 2),
      tip: 'Điểm sử dụng tổng hợp chuẩn hóa toàn ngữ liệu',
    },
    {
      label: 'Tần suất thô',
      value: formatNumberVi(profile.raw_count, 0),
      tip: 'Tổng số lần xuất hiện trong toàn ngữ liệu',
    },
    {
      label: 'F_adj',
      value: formatNumberVi(profile.f_adj, 0),
      tip: 'Tần suất hiệu chỉnh theo độ phân bổ trong miền',
    },
    {
      label: 'PMW thực',
      value: formatNumberVi(profile.pmw, 2),
      tip: 'Tần suất trên 1 triệu từ tố toàn ngữ liệu',
    },
    {
      label: 'PMW CB 8 miền',
      value: formatNumberVi(profile.pmw_bal, 2),
      tip: 'Trung bình cộng PMW của 8 miền (12,5%/miền)',
    },
    {
      label: 'Zipf CB',
      value: formatNumberVi(profile.zipf_bal, 2),
      tip: 'Thang log10(PMW_CB) + 3',
    },
    {
      label: 'PB Liên miền',
      value: formatNumberVi(profile.d_domain, 4),
      tip: 'Độ phân bổ 1 - DP_norm trên 8 miền (0 → 1)',
    },
    {
      label: 'PB Trong miền',
      value: formatNumberVi(profile.juilland_d, 4),
      tip: 'Bình quân gia quyền Juilland D trên 100 lát cắt',
    },
    {
      label: 'Miền chủ đạo',
      value: formatDominantDomain(profile.dominant_domain, meta),
      tip: 'Miền có tỷ trọng PMW chuẩn hóa cao nhất (≥ 25%)',
      isText: true,
    },
    {
      label: 'Số tài liệu',
      value: isMerged ? '–' : formatNumberVi(profile.doc_count, 0),
      tip: isMerged ? 'Không cộng dồn khi gộp POS' : 'Số lượng tài liệu chứa mục từ',
    },
    {
      label: 'Số ĐV logic',
      value: isMerged ? '–' : formatNumberVi(profile.logic_unit_count, 0),
      tip: isMerged ? 'Không cộng dồn khi gộp POS' : 'Số đơn vị logic độc lập (gộp bộ truyện/phim)',
    },
    {
      label: 'TS / Tài liệu',
      value: isMerged ? '–' : formatNumberVi(profile.tf_per_doc, 2),
      tip: isMerged ? 'Chỉ tính ở chế độ tách POS' : 'Tần suất xuất hiện trung bình trên mỗi tài liệu',
    },
  ];

  // Cân đối lưới 6 cột trên màn hình rộng (12 thẻ = 2 hàng đều nhau)
  grid.className = 'row row-cols-2 row-cols-sm-3 row-cols-md-4 row-cols-xl-6 g-2 mb-3';
  grid.innerHTML = kpis
    .map(
      (k) => `
      <div class="col">
        <div class="card h-100" title="${escapeHtml(k.tip)}">
          <div class="card-body py-2 px-3">
            <div class="small text-body-secondary text-truncate">${escapeHtml(k.label)}</div>
            <div class="${k.isText ? 'fw-semibold text-truncate' : 'h6 mb-0 fw-bold kpi-value'} mt-1">
              ${escapeHtml(k.value)}
            </div>
          </div>
        </div>
      </div>`
    )
    .join('');
}

// ============================================================================
// 3. BIỂU ĐỒ PHÂN BỐ 8 MIỀN & BIỂU ĐỒ LỊCH ĐẠI THEO NĂM
// ============================================================================

function renderDomainBarChart(profile) {
  const canvas = document.getElementById('chart-profile-domains');
  const selectEl = document.getElementById('prof-domain-chart-metric');
  if (!canvas || typeof Chart === 'undefined') return;

  const breakdown = Array.isArray(profile.domain_breakdown) ? profile.domain_breakdown : [];
  const metricKey = selectEl?.value || 'pmw';

  const metricMeta = {
    pmw: { label: 'PMW thực', decimals: 2, suffix: '' },
    bal_share_pct: { label: 'Tỷ trọng cân bằng (%)', decimals: 1, suffix: '%' },
    keyness: { label: 'Hệ số đặc trưng (Keyness)', decimals: 2, suffix: '×' },
    count: { label: 'Tần suất thô', decimals: 0, suffix: '' },
  };
  const spec = metricMeta[metricKey] || metricMeta.pmw;

  const labels = breakdown.map((d) => `${d.domain_id}. ${d.domain_name}`);
  const values = breakdown.map((d) => Number(d[metricKey] ?? 0));

  domainChartInstance = destroyChart(domainChartInstance);

  const primaryColor = getSeriesColor(0);
  domainChartInstance = destroyChart(domainChartInstance);

  domainChartInstance = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: spec.label,
          data: values,
          backgroundColor: getSeriesColor(0, 0.78),
          borderColor: primaryColor,
          borderWidth: 1,
          borderRadius: 2,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) =>
              `${spec.label}: ${formatNumberVi(ctx.parsed.x, spec.decimals)}${spec.suffix}`,
          },
        },
      },
      scales: {
        x: {
          beginAtZero: true,
          ticks: {
            callback: (val) => formatNumberVi(val, spec.decimals === 0 ? 0 : 1),
          },
        },
        y: {
          ticks: { autoSkip: false },
        },
      },
    },
  });
}

function renderYearlyLineChart(profile) {
  const canvas = document.getElementById('chart-profile-yearly');
  const selectEl = document.getElementById('prof-yearly-domain-select');
  const ciToggleEl = document.getElementById('toggle-yearly-ci');
  const noteEl = document.getElementById('prof-yearly-note');
  if (!canvas || typeof Chart === 'undefined') return;

  const domIdStr = String(selectEl?.value ?? '0');
  const showCi = ciToggleEl ? Boolean(ciToggleEl.checked) : true;
  const tsMap = profile.time_series_by_domain || {};
  const ts = tsMap[domIdStr] || tsMap['0'] || {
    years: [],
    denoms: [],
    pmws: [],
    ci_lows: [],
    ci_highs: [],
    thin_threshold: 20000000,
    pmw_overall: 0,
    pmw_undated: null,
  };

  yearlyChartInstance = destroyChart(yearlyChartInstance);

  // Chỉ giữ dữ liệu từ năm 2000 trở đi
  const rawYears = ts.years || [];
  const years = [];
  const pmws = [];
  const ciLows = [];
  const ciHighs = [];
  const denoms = [];

  for (let i = 0; i < rawYears.length; i += 1) {
    const yr = Number(rawYears[i]);
    if (yr >= 2000) {
      years.push(yr);
      pmws.push(ts.pmws?.[i] ?? 0);
      ciLows.push(ts.ci_lows?.[i] ?? 0);
      ciHighs.push(ts.ci_highs?.[i] ?? 0);
      denoms.push(ts.denoms?.[i] ?? 0);
    }
  }

  const thinThreshold = Number(ts.thin_threshold || 20000000);

  if (noteEl) {
    const parts = [
      `PMW toàn phạm vi: <strong>${formatNumberVi(ts.pmw_overall, 2)}</strong>`,
    ];
    if (ts.pmw_undated !== null && ts.pmw_undated !== undefined) {
      parts.push(`Không rõ năm: <strong>${formatNumberVi(ts.pmw_undated, 2)} PMW</strong>`);
    }
    parts.push(
      `Điểm viền rỗng: mẫu mỏng (< ${(thinThreshold / 1e6).toLocaleString('vi-VN')} tr từ tố) · Nét đứt: năm 2026 (chưa trọn năm). Bấm vào chú giải để bật/tắt đường.`
    );
    noteEl.innerHTML = parts.join(' · ');
  }

  const primaryColor = getSeriesColor(0);
  const overallColor = getSeriesColor(2);
  const undatedColor = getSeriesColor(6);

  const pointRadii = years.map(() => (years.length > 45 ? 2 : 3.2));
  const pointBgColors = denoms.map((d) =>
    Number(d) < thinThreshold ? '#ffffff' : primaryColor
  );

  const datasets = [
    {
      label: 'PMW theo năm',
      data: pmws,
      ciLow: showCi ? ciLows : null,
      ciHigh: showCi ? ciHighs : null,
      bandColor: hexToRgba(primaryColor, 0.14),
      borderColor: primaryColor,
      backgroundColor: primaryColor,
      borderWidth: 2,
      pointRadius: pointRadii,
      pointHoverRadius: 5,
      pointBackgroundColor: pointBgColors,
      pointBorderColor: primaryColor,
      pointBorderWidth: 1.5,
      tension: 0.15,
      isMainSeries: true,
      segment: {
        borderDash: (ctx) => (Number(years[ctx.p1DataIndex]) === 2026 ? [5, 5] : undefined),
      },
    },
    {
      label: 'Toàn bộ ngữ liệu',
      data: years.map(() => Number(ts.pmw_overall ?? 0)),
      borderColor: overallColor,
      backgroundColor: overallColor,
      borderWidth: 1.5,
      borderDash: [6, 4],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
    },
  ];

  if (ts.pmw_undated !== null && ts.pmw_undated !== undefined) {
    datasets.push({
      label: 'Không rõ năm',
      data: years.map(() => Number(ts.pmw_undated)),
      borderColor: undatedColor,
      backgroundColor: undatedColor,
      borderWidth: 1.5,
      borderDash: [3, 3],
      pointRadius: 0,
      pointHoverRadius: 0,
      fill: false,
    });
  }

  yearlyChartInstance = new Chart(canvas, {
    type: 'line',
    data: {
      labels: years.map(String),
      datasets,
    },
    plugins: showCi ? [wilsonBandPlugin] : [],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: {
        mode: 'index',
        intersect: false,
      },
      plugins: {
        legend: {
          display: true,
        },
        tooltip: {
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const yr = years[idx];
              const tok = Number(denoms[idx] || 0);
              const thinNote = tok < thinThreshold ? ' [Mẫu mỏng]' : '';
              return `Năm ${yr}${thinNote} (${formatNumberVi(tok, 0)} từ tố)`;
            },
            label: (ctx) => {
              const idx = ctx.dataIndex;
              if (ctx.dataset?.isMainSeries) {
                return `PMW: ${formatNumberVi(pmws[idx], 2)} (KTC 95%: ${formatNumberVi(ciLows[idx], 2)} – ${formatNumberVi(ciHighs[idx], 2)})`;
              }
              return `${ctx.dataset.label}: ${formatNumberVi(ctx.parsed.y, 2)} PMW`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 14,
          },
        },
        y: {
          beginAtZero: true,
          title: {
            display: true,
            text: 'PMW',
          },
        },
      },
    },
  });
}

// ============================================================================
// 4. BẢN ĐỒ NHIỆT 8 MIỀN × 100 LÁT CẮT SIMHASH
// ============================================================================

function computeHeatLevel(pmwVal, nonZeroSorted) {
  if (!pmwVal || pmwVal <= 0 || nonZeroSorted.length === 0) {
    return 0;
  }
  const minNonZero = nonZeroSorted[0];
  const maxNonZero = nonZeroSorted[nonZeroSorted.length - 1];
  if (nonZeroSorted.length === 1 || minNonZero === maxNonZero) {
    return 5;
  }
  // Đếm theo chặn trên (<= pmwVal) để giá trị đỉnh luôn đạt mức 5
  let upperCount = 0;
  while (upperCount < nonZeroSorted.length && nonZeroSorted[upperCount] <= pmwVal) {
    upperCount += 1;
  }
  const quantile = upperCount / nonZeroSorted.length;
  if (quantile <= 0.2) return 1;
  if (quantile <= 0.4) return 2;
  if (quantile <= 0.6) return 3;
  if (quantile <= 0.8) return 4;
  return 5;
}

function renderSliceHeatmap(profile) {
  const container = document.getElementById('prof-slice-heatmap');
  const readoutEl = document.getElementById('heatmap-hover-readout');
  if (!container) return;

  const matrix = Array.isArray(profile.slice_pmw_matrix) ? profile.slice_pmw_matrix : [];
  const breakdown = Array.isArray(profile.domain_breakdown) ? profile.domain_breakdown : [];

  if (matrix.length === 0) {
    container.innerHTML = '<div class="small text-body-secondary">Không có dữ liệu lát cắt.</div>';
    return;
  }

  const allNonZero = [];
  for (let r = 0; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] > 0) allNonZero.push(row[c]);
    }
  }
  allNonZero.sort((a, b) => a - b);

  const rowsHtml = matrix.map((rowVals, domIdx) => {
    const domInfo = breakdown[domIdx] || {
      domain_id: domIdx + 1,
      domain_name: `Miền ${domIdx + 1}`,
    };
    const domLabel = `${domInfo.domain_id}. ${domInfo.domain_name}`;

    const cellsHtml = (rowVals || [])
      .map((pmwVal, sliceIdx) => {
        const lvl = computeHeatLevel(pmwVal, allNonZero);
        return `<div class="heatmap-cell" data-level="${lvl}" data-dom="${escapeHtml(domLabel)}" data-slice="${sliceIdx}" data-pmw="${pmwVal}"></div>`;
      })
      .join('');

    return `
      <div class="heatmap-row">
        <div class="heatmap-domain-label small text-body-secondary" title="${escapeHtml(domLabel)}">${escapeHtml(domLabel)}</div>
        ${cellsHtml}
      </div>
    `;
  });

  container.innerHTML = rowsHtml.join('');

  if (readoutEl) {
    readoutEl.textContent = 'Di chuột vào từng ô lát cắt để xem chỉ số PMW chi tiết';
    container.onmouseover = (e) => {
      const cell = e.target.closest('.heatmap-cell');
      if (!cell) return;
      const dom = cell.getAttribute('data-dom');
      const slice = cell.getAttribute('data-slice');
      const pmw = Number(cell.getAttribute('data-pmw') || 0);
      readoutEl.innerHTML = `<strong>${escapeHtml(dom)}</strong> · Lát cắt #${slice}: <strong>${formatNumberVi(pmw, 2)} PMW</strong>`;
    };
  }
}

// ============================================================================
// 5. CÁC BẢNG CHI TIẾT PHỤ (8 MIỀN, BIẾN THỂ BỀ MẶT, KẾT HỢP LOẠI TỪ)
// ============================================================================

function renderProfileSubTables(profile, meta, callbacks) {
  // 1. Bảng chi tiết 8 miền
  const domTbody = document.querySelector('#prof-domain-table tbody');
  if (domTbody) {
    const breakdown = Array.isArray(profile.domain_breakdown) ? profile.domain_breakdown : [];
    domTbody.innerHTML = breakdown
      .map(
        (d) => `
        <tr>
          <td>${d.domain_id}. ${escapeHtml(d.domain_name)}</td>
          <td class="text-end num-col">${formatNumberVi(d.count, 0)}</td>
          <td class="text-end num-col">${formatNumberVi(d.pmw, 2)}</td>
          <td class="text-end num-col">${formatNumberVi(d.bal_share_pct, 1)}%</td>
          <td class="text-end num-col">${formatNumberVi(d.keyness, 2)}×</td>
          <td class="text-end num-col">${formatNumberVi(d.juilland_d, 4)}</td>
        </tr>`
      )
      .join('');
  }

  // 2. Bảng biến thể chữ viết bề mặt
  const varTbody = document.querySelector('#prof-variants-table tbody');
  if (varTbody) {
    const variants = Array.isArray(profile.variants) ? profile.variants : [];
    if (variants.length === 0) {
      varTbody.innerHTML =
        '<tr><td colspan="3" class="text-center text-body-secondary py-3">Không có biến thể phụ.</td></tr>';
    } else {
      varTbody.innerHTML = variants
        .map(
          (v) => `
          <tr>
            <td>${escapeHtml(v.surface)}</td>
            <td class="text-end num-col">${formatNumberVi(v.count, 0)}</td>
            <td class="text-end num-col">${formatNumberVi(v.pct, 2)}%</td>
          </tr>`
        )
        .join('');
    }
  }

  // 3. Bảng kết hợp loại từ tiêu biểu (logDice)
  const collocTbody = document.querySelector('#prof-colloc-table tbody');
  if (collocTbody) {
    const collocs = Array.isArray(profile.collocations) ? profile.collocations : [];
    if (collocs.length === 0) {
      collocTbody.innerHTML =
        '<tr><td colspan="4" class="text-center text-body-secondary py-3">Chưa đủ ngưỡng thống kê kết hợp loại từ.</td></tr>';
    } else {
      collocTbody.innerHTML = collocs
        .map((c) => {
          const partnerHref = c.in_web
            ? buildProfileUrl(c.partner_word, 'split', c.partner_pos)
            : '';
          const wordCell = c.in_web
            ? `<a href="${escapeHtml(partnerHref)}" class="word-link colloc-partner-link" data-word="${escapeHtml(c.partner_word)}" data-pos="${escapeHtml(c.partner_pos)}">${escapeHtml(c.partner_word)}</a>`
            : escapeHtml(c.partner_word);
          const pPosTip = escapeHtml(formatPosTooltip(c.partner_pos, meta));
          return `
            <tr>
              <td>${wordCell}</td>
              <td><span class="badge text-bg-light border text-body fw-medium" title="${pPosTip}">${escapeHtml(c.partner_pos)}</span></td>
              <td class="text-end num-col">${formatNumberVi(c.count, 0)}</td>
              <td class="text-end num-col fw-semibold">${formatNumberVi(c.log_dice, 2)}</td>
            </tr>`;
        })
        .join('');

      collocTbody.querySelectorAll('a.colloc-partner-link').forEach((link) => {
        link.addEventListener('click', (e) => {
          if (!shouldHandleClientNavigation(e)) return;
          e.preventDefault();
          const pWord = link.getAttribute('data-word');
          const pPos = link.getAttribute('data-pos') || null;
          if (pWord) {
            callbacks.onOpenPartnerWord?.(pWord, pPos);
          }
        });
      });
    }
  }
}

// ============================================================================
// 6. HÀM XUẤT CHÍNH DỰNG HỒ SƠ CHI TIẾT TỪ VỰNG
// ============================================================================

/**
 * Dựng toàn bộ khung Hồ sơ chi tiết từ vựng (Khung 2).
 * @param {object} appState
 * @param {{ profile: object|null, availableSplitPos: string[], hasMerged: boolean }} bundle
 * @param {object} callbacks { onSwitchProfileVariant, onAddCompare, onOpenPartnerWord }
 */
export function renderWordProfile(appState, bundle, callbacks = {}) {
  const contentEl = document.getElementById('profile-content');
  const noticeEl = document.getElementById('profile-notice');
  const rawProfile = bundle?.profile || null;

  if (!rawProfile) {
    domainChartInstance = destroyChart(domainChartInstance);
    yearlyChartInstance = destroyChart(yearlyChartInstance);
    contentEl?.classList.add('d-none');
    if (noticeEl) {
      noticeEl.className = 'alert alert-warning border';
      noticeEl.classList.remove('d-none');
      noticeEl.textContent = `Không tìm thấy hồ sơ chi tiết cho mục từ "${appState.currentProfileTarget?.word || ''}".`;
    }
    return;
  }

  const hideNpFw = Boolean(appState.filters?.hideNpFw);

  // Trường hợp mục từ Gộp POS chỉ gồm Np/FW nhưng đang bật công tắc ẩn Np & FW
  if (rawProfile.merge_pos && hideNpFw && rawProfile.merged_only_nf) {
    domainChartInstance = destroyChart(domainChartInstance);
    yearlyChartInstance = destroyChart(yearlyChartInstance);
    renderPosSwitcher(bundle, rawProfile, hideNpFw, callbacks);
    contentEl?.classList.add('d-none');
    if (noticeEl) {
      const altNonNfWord = bundle?.nonNfMergedWord;
      const altBtnHtml =
        altNonNfWord && altNonNfWord !== rawProfile.word
          ? `<button type="button" class="btn btn-primary btn-sm" id="btn-prof-open-non-nf">Xem dạng thường (${escapeHtml(altNonNfWord)})</button>`
          : '';
      noticeEl.className =
        'alert alert-info border d-flex flex-wrap align-items-center justify-content-between gap-2';
      noticeEl.classList.remove('d-none');
      noticeEl.innerHTML = `
        <span>Mục từ <strong>${escapeHtml(rawProfile.word)}</strong> chỉ gồm danh từ riêng (<code>Np</code>) và/hoặc từ ngoại ngữ (<code>FW</code>) nên đang được ẩn theo bộ lọc hiện tại.</span>
        <div class="d-flex flex-wrap gap-2">
          ${altBtnHtml}
          <button type="button" class="btn btn-outline-primary btn-sm" id="btn-prof-show-nf-anyway">Hiện cả Np & FW</button>
        </div>
      `;
      document.getElementById('btn-prof-open-non-nf')?.addEventListener('click', () => {
        callbacks.onSwitchProfileVariant?.('merged', null, altNonNfWord);
      });
      document.getElementById('btn-prof-show-nf-anyway')?.addEventListener('click', () => {
        callbacks.onToggleHideNpFw?.(false);
      });
    }
    return;
  }

  const profile =
    rawProfile.merge_pos && hideNpFw && rawProfile.merged_no_nf
      ? rawProfile.merged_no_nf
      : rawProfile;

  noticeEl?.classList.add('d-none');
  contentEl?.classList.remove('d-none');

  renderPosSwitcher(bundle, profile, hideNpFw, callbacks);
  syncCompareButtonState(profile, callbacks);
  renderProfileHeader(
    profile,
    rawProfile,
    appState.meta,
    hideNpFw,
    bundle?.splitPosWords || {},
    bundle?.mergedVariantWords || [],
    callbacks
  );
  renderKpiGrid(profile, appState.meta);

  // Vẽ biểu đồ 8 miền và gắn sự kiện đổi chỉ số
  renderDomainBarChart(profile);
  const domMetricSelect = document.getElementById('prof-domain-chart-metric');
  if (domMetricSelect) {
    domMetricSelect.onchange = () => renderDomainBarChart(profile);
  }

  // Vẽ biểu đồ lịch đại theo năm và gắn sự kiện đổi phạm vi miền / ẩn hiện KTC 95%
  renderYearlyLineChart(profile);
  const yearlyDomSelect = document.getElementById('prof-yearly-domain-select');
  if (yearlyDomSelect) {
    yearlyDomSelect.onchange = () => renderYearlyLineChart(profile);
  }
  const yearlyCiToggle = document.getElementById('toggle-yearly-ci');
  if (yearlyCiToggle) {
    yearlyCiToggle.onchange = () => renderYearlyLineChart(profile);
  }

  renderSliceHeatmap(profile);
  renderProfileSubTables(profile, appState.meta, callbacks);
}