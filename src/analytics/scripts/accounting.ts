import { icon } from '../../shared/icons';

export function analyticsScriptsAccounting(): string {
  const chevronIconHtml = icon('chevron-right', { size: 14 });
  return `
    const ACCOUNTING_CHEVRON_HTML = ${JSON.stringify(chevronIconHtml)};
    // The accounting tables over the page's REGIONS (@wingbeat/core/accounting).
    function renderRegionRows(totals) {
      let html = '';
      for (const row of accountingRegionRowsIn(REGIONS, totals)) {
        html += '<div class="region-row">';
        html += '<span class="region-name">' + escHtml(row.region) + '</span>';
        html += '<span class="region-hours">' + (row.hours === null ? '–' : accountingHoursLabel(row.hours)) +
          '<span class="region-pct">' + (row.hoursPct === null ? '' : row.hoursPct + '%') + '</span></span>';
        html += '<span class="region-stops">' + row.stops +
          '<span class="region-pct">' + (row.stopsPct === null ? '' : row.stopsPct + '%') + '</span></span>';
        html += '</div>';
      }
      return html;
    }

    // Renders overall totals (across all filtered flights) into container.
    function renderOverallTotals(container, flights) {
      if (!container) return;
      const totals = accountingOverallIn(REGIONS, flights);
      if (totals.empty) {
        container.innerHTML = '<div class="empty-msg">' + escHtml(totals.empty) + '</div>';
        return;
      }
      let html = '<div class="totals-total">';
      html += '<span>Total</span>';
      html += '<span>' + accountingHoursLabel(totals.totalHours) + '</span>';
      html += '<span class="totals-stops">' + totals.totalStops + ' stops</span>';
      html += '</div>';
      html += renderRegionRows(totals);
      container.innerHTML = html;
    }

    // Month rows, newest first; selectedKey's month is expanded into its region rows.
    function renderAccountingTable(flights, selectedKey) {
      let html = '';
      for (const month of accountingMonthsIn(REGIONS, flights)) {
        const isSel = month.key === selectedKey;
        html += '<div class="month-row' + (isSel ? ' selected' : '') + '" data-month="' + month.key + '">';
        html += '<span class="chevron" data-open="' + (isSel ? 'true' : 'false') + '">' + ACCOUNTING_CHEVRON_HTML + '</span>';
        html += '<span class="month-label">' + accountingMonthLabel(month.key) + '</span>';
        html += '<span class="month-hours">' + accountingHoursLabel(month.totalHours) + '</span>';
        html += '<span class="month-stops">' + month.totalStops + ' stops</span>';
        html += '</div>';
        if (isSel) html += renderRegionRows(month);
      }
      return html || '<div class="empty-msg">' + ACCOUNTING_NO_FLIGHTS + '</div>';
    }

    // Renders the month table into container; clicking a month row calls onToggleMonth(key).
    function renderAccountingInto(container, flights, selectedKey, onToggleMonth) {
      container.innerHTML = renderAccountingTable(flights, selectedKey);
      container.querySelectorAll('.month-row').forEach(row => {
        row.addEventListener('click', () => onToggleMonth(row.dataset.month));
      });
    }
  `;
}
