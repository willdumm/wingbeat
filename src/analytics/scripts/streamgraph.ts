import { STREAM_BAND_OPACITY, STREAM_DEFAULT_OPTIONS } from '@wingbeat/core/streamgraph';

export function analyticsScriptsStreamgraphRender(): string {
  return `
    // ── Stream graph rendering ────────────────────────────────────────────────
    // Draws flights passed in rather than reading page state, so the docs-site showcase
    // (src/showcase/) renders the same chart from sample data.

    // Draws the stream graph of flights into container, sized to it. opts: { mode: 'time' |
    // 'stops', normalized, interval: 'auto' | 'day' | 'week' | 'month', showHomeBase }. The
    // model, colors, band paths, ticks and a bucket's values come from @wingbeat/core/streamgraph.
    function renderStreamGraph(container, flights, opts) {
      if (!container) return;

      const model = streamGraphIn(REGIONS, flights, opts);
      if (model.empty) { container.innerHTML = '<div class="sg-empty">' + model.empty + '</div>'; return; }
      const { series } = model;

      // Chart chrome (background/gridlines/text) follows the active theme, read live from
      // the same CSS custom properties the rest of the page uses (shared/theme.ts) — region
      // band colors themselves stay fixed (series colors) regardless of theme.
      const themeVars = getComputedStyle(document.documentElement);
      const cssVar = name => themeVars.getPropertyValue(name).trim();
      const sgBg = cssVar('--bg-base');
      const sgPlotBg = cssVar('--surface-0');
      const sgGridline = cssVar('--border-subtle');
      const sgAxisLine = cssVar('--border');
      const sgAxisText = cssVar('--text-faint');
      const sgLegendText = cssVar('--text-secondary');

      // ── Layout ────────────────────────────────────────────────────────────────
      const W = Math.max(400, container.clientWidth || 800);
      const H = Math.max(240, container.clientHeight || 320);
      const IPR = Math.max(2, Math.min(5, Math.floor((W - 72) / 130)));
      const LEGEND_H = Math.ceil(series.length / IPR) * 20 + 10;
      const MT = 14, MR = 16, MB = 44 + LEGEND_H, ML = 52;
      const PW = W - ML - MR, PH = H - MT - MB;
      if (PW < 40 || PH < 40) { container.innerHTML = '<div class="sg-empty">Chart area too small</div>'; return; }
      const plot = { left: ML, top: MT, width: PW, height: PH };

      // ── SVG ───────────────────────────────────────────────────────────────────
      const sv = [];
      sv.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" style="display:block">');
      sv.push('<rect width="' + W + '" height="' + H + '" fill="' + sgBg + '"/>');
      sv.push('<rect x="' + ML + '" y="' + MT + '" width="' + PW + '" height="' + PH + '" fill="' + sgPlotBg + '" rx="1"/>');

      // Y-axis gridlines
      for (const tick of streamYTicks(model, opts, plot)) {
        const gy = tick.at.toFixed(1);
        sv.push('<line x1="' + ML + '" y1="' + gy + '" x2="' + (ML + PW) + '" y2="' + gy + '" stroke="' + sgGridline + '" stroke-width="1"/>');
        sv.push('<text x="' + (ML - 5) + '" y="' + (parseFloat(gy) + 4).toFixed(1) + '" text-anchor="end" fill="' + sgAxisText + '" font-size="10" font-family="var(--font-body)">' + tick.label + '</text>');
      }

      // Clip path prevents smoothed curves from rendering outside the plot area
      sv.push('<defs><clipPath id="sg-plot"><rect x="' + ML + '" y="' + MT + '" width="' + PW + '" height="' + PH + '"/></clipPath></defs>');

      // Band paths — one <path> per region per run
      sv.push('<g clip-path="url(#sg-plot)">');
      streamBandPaths(model, opts.normalized, plot).forEach((paths, ri) => {
        for (const d of paths) sv.push('<path d="' + d + '" fill="' + series[ri].color + '" fill-opacity="${STREAM_BAND_OPACITY}"/>');
      });
      sv.push('</g>');

      // Axes
      sv.push('<line x1="' + ML + '" y1="' + MT + '" x2="' + ML + '" y2="' + (MT + PH) + '" stroke="' + sgAxisLine + '" stroke-width="1"/>');
      sv.push('<line x1="' + ML + '" y1="' + (MT + PH) + '" x2="' + (ML + PW) + '" y2="' + (MT + PH) + '" stroke="' + sgAxisLine + '" stroke-width="1"/>');

      // X-axis labels
      for (const tick of streamXTicks(model, plot)) {
        const tx = tick.at.toFixed(1);
        sv.push('<line x1="' + tx + '" y1="' + (MT + PH) + '" x2="' + tx + '" y2="' + (MT + PH + 4) + '" stroke="' + sgAxisLine + '" stroke-width="1"/>');
        sv.push('<text x="' + tx + '" y="' + (MT + PH + 15) + '" text-anchor="middle" fill="' + sgAxisText + '" font-size="10" font-family="var(--font-body)">' + tick.label + '</text>');
      }

      // Legend (in stacking order, colors are stable per region name)
      const itemW = Math.floor(PW / IPR);
      const legendTop = MT + PH + 34;
      series.forEach((sr, ri) => {
        const lx2 = ML + (ri % IPR) * itemW;
        const ly = legendTop + Math.floor(ri / IPR) * 20;
        sv.push('<rect x="' + lx2 + '" y="' + (ly - 9) + '" width="11" height="11" rx="2" fill="' + sr.color + '" fill-opacity="0.85"/>');
        sv.push('<text x="' + (lx2 + 14) + '" y="' + ly + '" fill="' + sgLegendText + '" font-size="11" font-family="var(--font-body)">' + escHtml(sr.name) + '</text>');
      });

      sv.push('</svg>');
      sv.push('<div id="sg-tooltip" style="display:none;position:absolute;pointer-events:none"></div>');
      container.innerHTML = sv.join('');

      // Hover tooltip
      const svg = container.querySelector('svg');
      const tooltip = container.querySelector('#sg-tooltip');
      svg.addEventListener('mousemove', evt => {
        const svgRect = svg.getBoundingClientRect();
        const j = streamBucketAt(model, plot, (evt.clientX - svgRect.left) * W / svgRect.width);
        const bucket = j === null ? null : streamBucketValues(model, j, opts);
        if (!bucket || !bucket.values.length) { tooltip.style.display = 'none'; return; }
        let html = '<div class="sg-tt-header">' + bucket.label + '</div>';
        for (const { name, color, value } of bucket.values) {
          html += '<div class="sg-tt-row"><span class="sg-tt-dot" style="background:' + color + '"></span><span class="sg-tt-name">' + escHtml(name) + '</span><span class="sg-tt-val">' + value + '</span></div>';
        }
        tooltip.innerHTML = html;
        tooltip.style.display = 'block';
        const cRect = container.getBoundingClientRect();
        let tx = evt.clientX - cRect.left + 14;
        const ttW = tooltip.offsetWidth || 150;
        if (tx + ttW > container.clientWidth - 8) tx = evt.clientX - cRect.left - ttW - 14;
        tooltip.style.left = tx + 'px';
        tooltip.style.top = Math.max(0, evt.clientY - cRect.top - 12) + 'px';
      });
      svg.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; });
    }

    // Wires the Mode / Scale / Interval / home base buttons in toolbar (#streamgraph-toolbar):
    // each click updates opts (see renderStreamGraph) and calls onChange().
    function wireStreamGraphToolbar(toolbar, opts, onChange) {
      function group(attr, apply) {
        const btns = toolbar.querySelectorAll('.sg-toggle[' + attr + ']');
        btns.forEach(btn => {
          btn.addEventListener('click', () => {
            apply(btn);
            btns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            onChange();
          });
        });
      }
      group('data-sg-mode', btn => { opts.mode = btn.dataset.sgMode; });
      group('data-sg-norm', btn => { opts.normalized = btn.dataset.sgNorm === 'pct'; });
      group('data-sg-iv',   btn => { opts.interval = btn.dataset.sgIv; });
      // The home base toggle is labeled with the base's name when there's one, and hidden
      // when there are none. REGIONS must already be loaded.
      const baseLabel = streamHomeBaseLabel(REGIONS);
      toolbar.querySelectorAll('[data-sg-home-base]').forEach(el => { if (!baseLabel) el.style.display = 'none'; });
      const homeLabel = toolbar.querySelector('#sg-home-base-label');
      if (homeLabel && baseLabel) homeLabel.textContent = baseLabel;
      const homeBtn = toolbar.querySelector('#sg-home-base-btn');
      if (homeBtn) {
        homeBtn.addEventListener('click', () => {
          opts.showHomeBase = !opts.showHomeBase;
          homeBtn.classList.toggle('active', opts.showHomeBase);
          homeBtn.textContent = opts.showHomeBase ? 'On' : 'Off';
          onChange();
        });
      }
    }
  `;
}

export function analyticsScriptsStreamgraph(): string {
  return `
    // ── Stream graph state ────────────────────────────────────────────────────
    const sgOpts = ${JSON.stringify(STREAM_DEFAULT_OPTIONS)};

    function updateStreamGraph() {
      if (document.getElementById('streamgraph-container').style.display === 'none') return;
      renderStreamGraph(document.getElementById('streamgraph-chart'),
        filteredFlights.length ? filteredFlights : allFlights, sgOpts);
    }

    function wireSgControls() {
      wireStreamGraphToolbar(document.getElementById('streamgraph-toolbar'), sgOpts, updateStreamGraph);
      const chart = document.getElementById('streamgraph-chart');
      if (chart && window.ResizeObserver) {
        new ResizeObserver(() => updateStreamGraph()).observe(chart);
      }
      // The chart's background/gridlines/text are drawn as literal SVG colors (not CSS),
      // so a theme toggle needs an explicit redraw to pick up the new custom-property values.
      if (window.MutationObserver) {
        new MutationObserver(() => updateStreamGraph())
          .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      }
    }
  `;
}
