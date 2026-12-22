/**
 * web/assets/js/ui_utils.js
 * Tầng tiện ích giao diện, phân trang, thông báo trạng thái và biểu đồ Chart.js
 * dùng chung cho trang từ điển chính và toàn bộ các trang chuyên đề VanhFreq8D.
 */

// ============================================================================
// 1. TIỆN ÍCH DỮ LIỆU, ĐỊNH DẠNG & AN TOÀN HTML
// ============================================================================

/**
 * Thoát các ký tự đặc biệt HTML để chống XSS khi chèn chuỗi vào DOM.
 * @param {any} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&' + 'amp;')
    .replace(/</g, '&' + 'lt;')
    .replace(/>/g, '&' + 'gt;')
    .replace(/"/g, '&' + 'quot;')
    .replace(/\x27/g, '&' + '#39;'); // Lí do không viết thẳng mã thực thể là do giao diện ghẻ của Gemini bản web tự chuyển mã thực thể thành kí tự cần thoát (?)
}

/**
 * Định dạng số theo chuẩn tiếng Việt (vi-VN); trả về dấu gạch ngang khi thiếu dữ liệu.
 * @param {number|string|null|undefined} val
 * @param {number} decimals
 * @param {string} fallback
 * @returns {string}
 */
export function formatNumberVi(val, decimals = 0, fallback = '–') {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return fallback;
  }
  return Number(val).toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Tải và giải mã tệp JSON kèm xử lý lỗi HTTP thống nhất.
 * @param {string} url
 * @param {RequestInit} [options]
 * @returns {Promise<any>}
 */
export async function fetchJson(url, options = {}) {
  const resp = await fetch(url, options);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} (${resp.statusText || 'Lỗi tải dữ liệu'})`);
  }
  return resp.json();
}

// ============================================================================
// 2. TIỆN ÍCH & PLUGIN CHART.JS DÙNG CHUNG
// ============================================================================

/**
 * Bảng 37 màu chuẩn dùng chung cho các chuỗi dữ liệu và biểu đồ phân nhóm.
 */
export const SERIES_PALETTE = Object.freeze([
  '#0d6efd', '#f59e0b', '#198754', '#dc3545', '#6f42c1', '#0dcaf0',
  '#fd7e14', '#20c997', '#d63384', '#0a58ca', '#b45309', '#157347',
  '#b02a37', '#59359a', '#087990', '#ca6510', '#1aa179', '#ab296a',
  '#3d8bfd', '#ffca2c', '#479f76', '#e35d6a', '#8c68cd', '#3dd5f3',
  '#fd9843', '#4dd4ac', '#de5c9d', '#084298', '#997404', '#0f5132',
  '#842029', '#432874', '#055160', '#984c0c', '#13795b', '#801f4f',
  '#6c757d',
]);

/**
 * Chuyển mã màu hex (#rgb hoặc #rrggbb) sang chuỗi rgba(...) với độ mờ chỉ định.
 * @param {string} hex
 * @param {number} [alpha=1]
 * @returns {string}
 */
export function hexToRgba(hex, alpha = 1) {
  const clean = String(hex ?? '').trim().replace(/^#/, '');
  let fullHex = clean;
  if (clean.length === 3) {
    fullHex = clean.split('').map((ch) => ch + ch).join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(fullHex)) {
    return hex;
  }
  const r = parseInt(fullHex.slice(0, 2), 16);
  const g = parseInt(fullHex.slice(2, 4), 16);
  const b = parseInt(fullHex.slice(4, 6), 16);
  const a = Math.min(1, Math.max(0, Number(alpha) || 0));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Lấy màu theo chỉ số chuỗi từ SERIES_PALETTE, tùy chọn áp dụng độ mờ alpha.
 * @param {number} index
 * @param {number} [alpha=1]
 * @returns {string}
 */
export function getSeriesColor(index, alpha = 1) {
  const safeIdx = Math.abs(Math.trunc(Number(index) || 0)) % SERIES_PALETTE.length;
  const hex = SERIES_PALETTE[safeIdx];
  return alpha < 1 ? hexToRgba(hex, alpha) : hex;
}

/**
 * Plugin Chart.js vẽ khoảng tin cậy Wilson 95%:
 * - Dải mờ (confidence band) trên biểu đồ đường (`line`) qua `ds.ciLow`, `ds.ciHigh`, `ds.bandColor`.
 * - Thanh sai số (error bar) trên biểu đồ cột (`bar`) qua `ds.ciLow`, `ds.ciHigh`, `ds.borderColor`.
 */
export const wilsonBandPlugin = {
  id: 'wilsonBandPlugin',
  afterDatasetsDraw(chart) {
    const yScale = chart?.scales?.y;
    if (!yScale) return;

    const { ctx } = chart;
    ctx.save();

    chart.data.datasets.forEach((ds, dsIdx) => {
      if (!chart.isDatasetVisible(dsIdx)) return;
      const { ciLow, ciHigh } = ds;
      if (!Array.isArray(ciLow) || !Array.isArray(ciHigh) || ciLow.length === 0) return;

      const meta = chart.getDatasetMeta(dsIdx);
      if (!meta || !Array.isArray(meta.data) || meta.data.length === 0) return;

      if (chart.config.type === 'line') {
        const upperPts = [];
        const lowerPts = [];
        meta.data.forEach((pt, idx) => {
          if (pt && !pt.skip && Number.isFinite(pt.x)) {
            upperPts.push({ x: pt.x, y: yScale.getPixelForValue(ciHigh[idx]) });
            lowerPts.push({ x: pt.x, y: yScale.getPixelForValue(ciLow[idx]) });
          }
        });

        if (upperPts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(upperPts[0].x, upperPts[0].y);
          for (let i = 1; i < upperPts.length; i += 1) {
            ctx.lineTo(upperPts[i].x, upperPts[i].y);
          }
          for (let i = lowerPts.length - 1; i >= 0; i -= 1) {
            ctx.lineTo(lowerPts[i].x, lowerPts[i].y);
          }
          ctx.closePath();
          ctx.fillStyle = ds.bandColor || 'rgba(13, 110, 253, 0.14)';
          ctx.fill();
        }
      } else if (chart.config.type === 'bar') {
        ctx.strokeStyle = ds.borderColor || '#212529';
        ctx.lineWidth = 1.25;
        meta.data.forEach((bar, idx) => {
          if (!bar || !Number.isFinite(bar.x)) return;
          const yTop = yScale.getPixelForValue(ciHigh[idx]);
          const yBot = yScale.getPixelForValue(ciLow[idx]);
          ctx.beginPath();
          ctx.moveTo(bar.x, yTop);
          ctx.lineTo(bar.x, yBot);
          ctx.moveTo(bar.x - 3, yTop);
          ctx.lineTo(bar.x + 3, yTop);
          ctx.moveTo(bar.x - 3, yBot);
          ctx.lineTo(bar.x + 3, yBot);
          ctx.stroke();
        });
      }
    });

    ctx.restore();
  },
};

/**
 * Plugin Chart.js vẽ cặp bán cầu đối sánh nhị phân tại từng giao điểm (x, y).
 * Cấu hình qua `options.plugins.hemisphereOverlayPlugin`:
 *   - cells: mảng đối tượng `{ x, y, [leftKey], [rightKey] }`
 *   - leftKey / rightKey: tên khóa bán kính (mặc định: 'rLeft' / 'rRight')
 *   - leftFill / leftStroke: màu bán cầu trái (mặc định: xanh dương)
 *   - rightFill / rightStroke: màu bán cầu phải (mặc định: cam)
 *   - dividerColor: màu đường phân cách dọc ở giữa
 *   - leftDatasetIndex / rightDatasetIndex: chỉ số dataset tương ứng để ẩn/hiện theo legend (mặc định: 0 / 1)
 */
export const hemisphereOverlayPlugin = {
  id: 'hemisphereOverlayPlugin',
  afterDatasetsDraw(chart) {
    const opts = chart.options?.plugins?.hemisphereOverlayPlugin;
    const cells = opts?.cells;
    if (!Array.isArray(cells) || cells.length === 0) return;

    const { ctx, scales } = chart;
    const x = scales?.x;
    const y = scales?.y;
    if (!x || !y) return;

    const leftIdx = opts.leftDatasetIndex ?? 0;
    const rightIdx = opts.rightDatasetIndex ?? 1;
    const showLeft = chart.isDatasetVisible(leftIdx);
    const showRight = chart.isDatasetVisible(rightIdx);
    if (!showLeft && !showRight) return;

    const leftKey = opts.leftKey || 'rLeft';
    const rightKey = opts.rightKey || 'rRight';
    const leftFill = opts.leftFill || 'rgba(13, 110, 253, 0.78)';
    const leftStroke = opts.leftStroke || '#0d6efd';
    const rightFill = opts.rightFill || 'rgba(245, 158, 11, 0.84)';
    const rightStroke = opts.rightStroke || '#d97706';
    const dividerColor = opts.dividerColor || 'rgba(33, 37, 41, 0.45)';

    ctx.save();
    cells.forEach((cell) => {
      const cx = x.getPixelForValue(cell.x);
      const cy = y.getPixelForValue(cell.y);
      const rLeft = showLeft ? (Number(cell[leftKey]) || 0) : 0;
      const rRight = showRight ? (Number(cell[rightKey]) || 0) : 0;

      if (rLeft > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rLeft, Math.PI * 0.5, Math.PI * 1.5, false);
        ctx.closePath();
        ctx.fillStyle = leftFill;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = leftStroke;
        ctx.stroke();
      }

      if (rRight > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rRight, -Math.PI * 0.5, Math.PI * 0.5, false);
        ctx.closePath();
        ctx.fillStyle = rightFill;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = rightStroke;
        ctx.stroke();
      }

      if (rLeft > 0 || rRight > 0) {
        const maxR = Math.max(rLeft, rRight);
        ctx.beginPath();
        ctx.moveTo(cx, cy - maxR);
        ctx.lineTo(cx, cy + maxR);
        ctx.lineWidth = 1;
        ctx.strokeStyle = dividerColor;
        ctx.stroke();
      }
    });
    ctx.restore();
  },
};

/**
 * Hủy thực thể biểu đồ Chart.js cũ an toàn trước khi vẽ lại.
 * Trả về `null` để có thể gán gọn: `chart = destroyChart(chart);`.
 * @param {any} chartInstance
 * @returns {null}
 */
export function destroyChart(chartInstance) {
  if (chartInstance && typeof chartInstance.destroy === 'function') {
    chartInstance.destroy();
  }
  return null;
}

// ============================================================================
// 3. THÀNH PHẦN GIAO DIỆN & ĐIỀU HƯỚNG DÙNG CHUNG
// ============================================================================

/**
 * Tính danh sách số trang hiển thị gọn kèm dấu rút gọn `...` khi nhiều trang.
 * @param {number} currentPage
 * @param {number} totalPages
 * @returns {(number|string)[]}
 */
export function buildPageWindow(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);

  const result = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push('...');
    }
    result.push(sorted[i]);
  }
  return result;
}

/**
 * Dựng thanh phân trang Bootstrap chuẩn kèm thông tin trang và ô nhảy trang (nếu có).
 * @param {object} params
 * @param {number} params.totalItems Tổng số bản ghi
 * @param {number} params.currentPage Trang hiện tại (1-based)
 * @param {number} params.pageSize Số dòng mỗi trang
 * @param {(nextPage: number) => void} params.onPageChange Callback khi đổi trang
 * @param {string} [params.controlsId='pagination-controls']
 * @param {string} [params.infoId='pagination-info']
 * @param {string} [params.jumpFormId='page-jump-form']
 * @param {string} [params.jumpInputId='page-jump-input']
 * @returns {{ safePage: number, totalPages: number }}
 */
export function renderPagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  controlsId = 'pagination-controls',
  infoId = 'pagination-info',
  jumpFormId = 'page-jump-form',
  jumpInputId = 'page-jump-input',
}) {
  const safeSize = Math.max(1, Number(pageSize) || 10);
  const totalPages = Math.max(1, Math.ceil((Number(totalItems) || 0) / safeSize));
  const safePage = Math.min(Math.max(1, Number(currentPage) || 1), totalPages);

  const infoEl = infoId ? document.getElementById(infoId) : null;
  if (infoEl) {
    infoEl.textContent = `Trang ${formatNumberVi(safePage, 0)} / ${formatNumberVi(totalPages, 0)}`;
  }

  const jumpForm = jumpFormId ? document.getElementById(jumpFormId) : null;
  const jumpInput = jumpInputId ? document.getElementById(jumpInputId) : null;
  if (jumpForm && jumpInput) {
    if (totalPages <= 1) {
      jumpForm.classList.add('d-none');
      jumpForm.onsubmit = null;
    } else {
      jumpForm.classList.remove('d-none');
      jumpInput.max = String(totalPages);
      jumpInput.value = '';
      jumpInput.placeholder = `1–${totalPages}`;

      jumpForm.onsubmit = (e) => {
        e.preventDefault();
        const rawVal = Number(jumpInput.value);
        if (!Number.isFinite(rawVal) || rawVal < 1) {
          jumpInput.focus();
          return;
        }
        const targetPage = Math.min(Math.max(1, Math.trunc(rawVal)), totalPages);
        jumpInput.value = '';
        if (targetPage !== safePage) {
          onPageChange?.(targetPage);
        }
      };
    }
  }

  const controlsEl = controlsId ? document.getElementById(controlsId) : null;
  if (!controlsEl) {
    return { safePage, totalPages };
  }

  if (totalPages <= 1) {
    controlsEl.innerHTML = '';
    return { safePage, totalPages };
  }

  const windowItems = buildPageWindow(safePage, totalPages);
  const itemsHtml = [];

  itemsHtml.push(`
    <li class="page-item ${safePage === 1 ? 'disabled' : ''}">
      <button class="page-link" type="button" data-page="${safePage - 1}" aria-label="Trang trước">«</button>
    </li>
  `);

  for (let i = 0; i < windowItems.length; i += 1) {
    const token = windowItems[i];
    if (token === '...') {
      itemsHtml.push('<li class="page-item disabled"><span class="page-link">…</span></li>');
    } else {
      const activeCls = token === safePage ? 'active' : '';
      itemsHtml.push(`
        <li class="page-item ${activeCls}">
          <button class="page-link" type="button" data-page="${token}">${token}</button>
        </li>
      `);
    }
  }

  itemsHtml.push(`
    <li class="page-item ${safePage === totalPages ? 'disabled' : ''}">
      <button class="page-link" type="button" data-page="${safePage + 1}" aria-label="Trang sau">»</button>
    </li>
  `);

  controlsEl.innerHTML = itemsHtml.join('');

  controlsEl.querySelectorAll('button.page-link[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPage = Number(btn.getAttribute('data-page'));
      if (targetPage >= 1 && targetPage <= totalPages && targetPage !== safePage) {
        onPageChange?.(targetPage);
      }
    });
  });

  return { safePage, totalPages };
}

/**
 * Hiển thị banner trạng thái đang tải dữ liệu trên các trang chuyên đề.
 * @param {string} [message='Đang nạp dữ liệu...']
 * @param {{ bannerId?: string, msgId?: string }} [ids]
 */
export function showTopicBannerLoading(message = 'Đang nạp dữ liệu...', ids = {}) {
  const banner = document.getElementById(ids.bannerId || 'topic-loading-banner');
  const msgEl = document.getElementById(ids.msgId || 'topic-loading-msg');
  if (!banner) return;

  banner.className = 'alert alert-light border d-flex align-items-center gap-2 mt-3 mb-0';
  banner.querySelector('.spinner-border')?.classList.remove('d-none');
  if (msgEl) {
    msgEl.textContent = message;
  }
}

/**
 * Ẩn banner thông báo tải dữ liệu khi trang chuyên đề đã sẵn sàng.
 * @param {{ bannerId?: string }} [ids]
 */
export function hideTopicBanner(ids = {}) {
  const banner = document.getElementById(ids.bannerId || 'topic-loading-banner');
  if (banner) {
    banner.classList.add('d-none');
  }
}

/**
 * Chuyển banner tải dữ liệu sang trạng thái báo lỗi màu đỏ.
 * @param {string} message
 * @param {{ bannerId?: string, msgId?: string }} [ids]
 */
export function showTopicBannerError(message, ids = {}) {
  const banner = document.getElementById(ids.bannerId || 'topic-loading-banner');
  const msgEl = document.getElementById(ids.msgId || 'topic-loading-msg');
  if (!banner) return;

  banner.className = 'alert alert-danger d-flex align-items-center gap-2 mt-3 mb-0';
  banner.querySelector('.spinner-border')?.classList.add('d-none');
  if (msgEl) {
    msgEl.textContent = message;
  } else {
    banner.textContent = message;
  }
}

/**
 * Tạo đường dẫn mở khung Hồ sơ chi tiết của một mục từ tại trang từ điển chính.
 * @param {object} options
 * @param {string} options.word Mặt chữ mục từ
 * @param {'split'|'merged'} [options.mode='split'] Chế độ xem từ loại
 * @param {string|null} [options.pos=null] Mã từ loại (khi `mode === 'split'`)
 * @param {string} [options.rootPrefix='../../'] Đường dẫn tương đối về thư mục gốc `web/`
 * @returns {string}
 */
export function buildMainProfileHref({
  word,
  mode = 'split',
  pos = null,
  rootPrefix = '../../',
}) {
  const params = new URLSearchParams();
  params.set('v', 'profile');
  params.set('w', String(word ?? ''));
  if (mode === 'merged') {
    params.set('m', 'merged');
  } else if (pos) {
    params.set('pos', String(pos));
  }
  const base = rootPrefix.endsWith('/') ? rootPrefix : `${rootPrefix}/`;
  return `${base}?${params.toString()}`;
}