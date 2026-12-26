(function () {
  'use strict';

  const { LIMIT, CONTEXT_META, score, riskBand, suggestFix, sampleAlert } = window.SpeedRisk;

  const state = {
    segments: [],
    filtered: [],
    selectedId: null,
    bandFilter: 'all',
    contextFilter: 'all',
    isCustomData: false,
    sourceLabel: 'Illustrative Corridor'
  };

  // DOM references
  const dom = {
    subtitle: document.getElementById('dataset-subtitle'),
    kpiTotal: document.getElementById('kpi-total'),
    kpiCritical: document.getElementById('kpi-critical'),
    kpiHigh: document.getElementById('kpi-high'),
    kpiAvg: document.getElementById('kpi-avg'),
    btnReset: document.getElementById('btn-reset'),
    fileImport: document.getElementById('file-import'),
    listCount: document.getElementById('list-count'),
    priorityList: document.getElementById('priority-list'),
    contextFilter: document.getElementById('context-filter'),
    filterPills: Array.from(document.querySelectorAll('.pill[data-band]')),
    btnFit: document.getElementById('btn-fit'),
    loadBanner: document.getElementById('load-banner'),
    loadBannerTitle: document.getElementById('load-banner-title'),
    loadBannerBody: document.getElementById('load-banner-body'),
    btnDismissBanner: document.getElementById('btn-dismiss-banner'),
    detailEmpty: document.getElementById('detail-empty'),
    detailContent: document.getElementById('detail-content')
  };

  // Initialize Leaflet map with OpenStreetMap tiles (attribution kept visible)
  const map = L.map('map', {
    zoomControl: true,
    scrollWheelZoom: true
  }).setView([13.33, 77.685], 12);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  const segmentLayerGroup = L.layerGroup().addTo(map);
  const layerById = new Map();

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[ch]);
  }

  function extractLatLngs(geometry) {
    if (!geometry) return [];
    if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      return [geometry.coordinates.map(([lng, lat]) => [lat, lng])];
    }
    if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
      return geometry.coordinates.map((line) => line.map(([lng, lat]) => [lat, lng]));
    }
    return [];
  }

  function lineMidpoint(lines) {
    const line = lines[0];
    if (!line || line.length === 0) return null;
    if (line.length === 1) return line[0];

    let totalLen = 0;
    const segLens = [];
    for (let i = 0; i < line.length - 1; i++) {
      const dLat = line[i + 1][0] - line[i][0];
      const dLng = line[i + 1][1] - line[i][1];
      const len = Math.hypot(dLat, dLng);
      segLens.push(len);
      totalLen += len;
    }

    if (totalLen === 0) return line[0];
    const target = totalLen / 2;
    let walked = 0;
    for (let i = 0; i < segLens.length; i++) {
      if (walked + segLens[i] >= target) {
        const t = segLens[i] === 0 ? 0 : (target - walked) / segLens[i];
        return [
          line[i][0] + (line[i + 1][0] - line[i][0]) * t,
          line[i][1] + (line[i + 1][1] - line[i][1]) * t
        ];
      }
      walked += segLens[i];
    }
    return line[Math.floor(line.length / 2)];
  }

  function buildSegments(geojson) {
    if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
      throw new Error('GeoJSON must be a FeatureCollection with a features array.');
    }

    const parsed = [];
    geojson.features.forEach((feature, idx) => {
      const lines = extractLatLngs(feature.geometry);
      if (!lines.length || !lines[0].length) return;

      const raw = feature.properties || {};
      const context = raw.context in LIMIT ? raw.context : 'open';
      const props = {
        id: String(raw.id ?? idx + 1),
        name: raw.name ? String(raw.name) : '',
        context,
        v85: Number(raw.v85) || 0,
        radius: Number(raw.radius) > 0 ? Number(raw.radius) : null,
        crashes: Math.max(0, Number(raw.crashes) || 0),
        darkness: Math.min(1, Math.max(0, Number(raw.darkness) || 0))
      };

      const scored = score(props);
      const band = riskBand(scored.total);
      const fix = suggestFix(props, scored);
      const alert = sampleAlert(props, scored);

      parsed.push({
        props,
        scored,
        band,
        fix,
        alert,
        lines,
        midpoint: lineMidpoint(lines),
        rank: 0
      });
    });

    if (!parsed.length) {
      throw new Error('No LineString or MultiLineString road segments found.');
    }

    parsed.sort((a, b) => {
      if (b.scored.totalRaw !== a.scored.totalRaw) return b.scored.totalRaw - a.scored.totalRaw;
      return b.props.crashes - a.props.crashes;
    });

    parsed.forEach((seg, i) => {
      seg.rank = i + 1;
    });

    return parsed;
  }

  function updateKPIs() {
    const segs = state.segments;
    const total = segs.length;
    const critical = segs.filter((s) => s.band.key === 'critical').length;
    const high = segs.filter((s) => s.band.key === 'high').length;
    const avg = total
      ? Math.round(segs.reduce((acc, s) => acc + s.scored.total, 0) / total)
      : 0;

    dom.kpiTotal.textContent = String(total);
    dom.kpiCritical.textContent = String(critical);
    dom.kpiHigh.textContent = String(high);
    dom.kpiAvg.textContent = String(avg);
    dom.subtitle.textContent = `Rural Road Safety \u00B7 ${state.sourceLabel} (${total})`;
    dom.btnReset.hidden = !state.isCustomData;
  }

  function applyFilters() {
    state.filtered = state.segments.filter((s) => {
      if (state.bandFilter !== 'all' && s.band.key !== state.bandFilter) return false;
      if (state.contextFilter !== 'all' && s.props.context !== state.contextFilter) return false;
      return true;
    });

    renderList();
    renderMapLayers();

    if (state.selectedId && !state.segments.some((s) => s.props.id === state.selectedId)) {
      state.selectedId = null;
    }

    if (state.selectedId) {
      highlightSegmentOnMap(state.selectedId);
      renderDetails(state.selectedId);
    } else if (state.filtered.length) {
      selectSegment(state.filtered[0].props.id, { fly: false });
    } else {
      dom.detailContent.hidden = true;
      dom.detailEmpty.hidden = false;
    }
  }

  function renderList() {
    const list = state.filtered;
    const total = state.segments.length;
    dom.listCount.textContent = list.length === total
      ? `${total} segment${total === 1 ? '' : 's'} ranked`
      : `Showing ${list.length} of ${total} segments`;

    if (!list.length) {
      dom.priorityList.innerHTML = '<li class="list-empty">No segments match the current filters.</li>';
      return;
    }

    dom.priorityList.innerHTML = list.map((seg) => {
      const title = seg.props.name || `Segment ${seg.props.id}`;
      const isSelected = seg.props.id === state.selectedId;
      const contextLabel = CONTEXT_META[seg.props.context].label;
      return `
        <li>
          <button type="button" class="seg-card ${isSelected ? 'selected' : ''}" data-id="${escapeHtml(seg.props.id)}">
            <div class="rank-col">
              <span class="rank-num">#${seg.rank}</span>
              <span class="seg-id-dot" style="background:${seg.band.color}">${escapeHtml(seg.props.id)}</span>
            </div>
            <div class="seg-main">
              <div class="seg-title">${escapeHtml(title)}</div>
              <div class="seg-meta">
                <span>${escapeHtml(contextLabel)}</span>
                <span class="mono">${seg.props.v85}&rarr;${seg.scored.safe} km/h</span>
                <span>${seg.props.crashes} crash${seg.props.crashes === 1 ? '' : 'es'}</span>
              </div>
            </div>
            <div class="seg-score-col">
              <div class="seg-score-num" style="color:${seg.band.color}">${seg.scored.total}</div>
              <div class="seg-band-label" style="color:${seg.band.color}">${seg.band.label}</div>
            </div>
            <div class="seg-bar" aria-hidden="true">
              <div class="seg-bar-fill" style="width:${Math.min(100, seg.scored.total)}%;background:${seg.band.color}"></div>
            </div>
          </button>
        </li>
      `;
    }).join('');
  }

  function renderMapLayers() {
    segmentLayerGroup.clearLayers();
    layerById.clear();

    const filteredIds = new Set(state.filtered.map((s) => s.props.id));

    state.segments.forEach((seg) => {
      const inFilter = filteredIds.has(seg.props.id);
      const opacity = inFilter ? 0.92 : 0.22;
      const weight = inFilter ? 6 : 4;

      const halo = L.polyline(seg.lines, {
        color: '#ffffff',
        weight: weight + 4,
        opacity: inFilter ? 0.85 : 0.2,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(segmentLayerGroup);

      const line = L.polyline(seg.lines, {
        color: seg.band.color,
        weight,
        opacity,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(segmentLayerGroup);

      const hit = L.polyline(seg.lines, {
        color: '#000000',
        weight: 18,
        opacity: 0,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(segmentLayerGroup);

      const tooltipHtml = `
        <div class="seg-tooltip">
          <strong>#${seg.rank} ${escapeHtml(seg.props.name || 'Segment ' + seg.props.id)}</strong><br>
          Score: <strong style="color:${seg.band.color}">${seg.scored.total}</strong> (${seg.band.label}) &middot;
          Safe ${seg.scored.safe} km/h vs v85 ${seg.props.v85} km/h
        </div>
      `;

      hit.bindTooltip(tooltipHtml, { sticky: true, opacity: 1, className: 'leaflet-tooltip-reset' });

      let marker = null;
      if (seg.midpoint) {
        const icon = L.divIcon({
          className: '',
          html: `<div class="seg-marker-badge" style="background:${seg.band.color};opacity:${inFilter ? 1 : 0.35}">${escapeHtml(seg.props.id)}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12]
        });
        marker = L.marker(seg.midpoint, { icon, zIndexOffset: inFilter ? 100 - seg.rank : -50 }).addTo(segmentLayerGroup);
        marker.bindTooltip(tooltipHtml, { direction: 'top', offset: [0, -10], opacity: 1 });
        marker.on('click', () => selectSegment(seg.props.id, { fly: true }));
      }

      hit.on('click', () => selectSegment(seg.props.id, { fly: true }));
      hit.on('mouseover', () => {
        if (state.selectedId !== seg.props.id) {
          line.setStyle({ weight: weight + 2, opacity: 1 });
        }
      });
      hit.on('mouseout', () => {
        if (state.selectedId !== seg.props.id) {
          line.setStyle({ weight, opacity });
        }
      });

      layerById.set(seg.props.id, { halo, line, hit, marker, seg, inFilter });
    });
  }

  function highlightSegmentOnMap(id) {
    layerById.forEach((entry, segId) => {
      const selected = segId === id;
      const baseWeight = entry.inFilter ? 6 : 4;
      const baseOpacity = entry.inFilter ? 0.92 : 0.22;

      entry.line.setStyle({
        weight: selected ? 8 : baseWeight,
        opacity: selected ? 1 : baseOpacity
      });
      entry.halo.setStyle({
        color: selected ? '#1d4ed8' : '#ffffff',
        weight: selected ? 13 : baseWeight + 4,
        opacity: selected ? 0.55 : (entry.inFilter ? 0.85 : 0.2)
      });

      if (selected) {
        entry.halo.bringToFront();
        entry.line.bringToFront();
        entry.hit.bringToFront();
      }

      if (entry.marker) {
        const el = entry.marker.getElement();
        if (el) {
          const badge = el.querySelector('.seg-marker-badge');
          if (badge) badge.classList.toggle('selected', selected);
        }
        entry.marker.setZIndexOffset(selected ? 1000 : (entry.inFilter ? 100 - entry.seg.rank : -50));
      }
    });
  }

  function fitAllSegments() {
    const allCoords = state.segments.flatMap((s) => s.lines.flat());
    if (!allCoords.length) return;
    map.fitBounds(L.latLngBounds(allCoords), { padding: [44, 44], maxZoom: 15 });
  }

  function selectSegment(id, opts = { fly: false }) {
    const seg = state.segments.find((s) => s.props.id === id);
    if (!seg) return;

    state.selectedId = id;

    // Update list selection state without losing scroll unnecessarily
    document.querySelectorAll('.seg-card').forEach((card) => {
      const active = card.dataset.id === id;
      card.classList.toggle('selected', active);
      if (active) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    highlightSegmentOnMap(id);
    renderDetails(id);

    if (opts.fly) {
      const bounds = L.latLngBounds(seg.lines.flat());
      map.fitBounds(bounds, { padding: [80, 80], maxZoom: 15, animate: true });
    }
  }

  function renderDetails(id) {
    const seg = state.segments.find((s) => s.props.id === id);
    if (!seg) {
      dom.detailContent.hidden = true;
      dom.detailEmpty.hidden = false;
      return;
    }

    const { props, scored, band, fix, alert, rank } = seg;
    const totalSegs = state.segments.length;
    const title = props.name || `Segment ${props.id}`;
    const contextInfo = CONTEXT_META[props.context];

    const scaleMax = Math.max(90, props.v85 + 10, scored.safe + 10);
    const safePct = Math.min(100, (scored.safe / scaleMax) * 100);
    const v85Pct = Math.min(100, (props.v85 / scaleMax) * 100);
    const excessStart = safePct;
    const excessWidth = Math.max(0, v85Pct - safePct);

    const governText = scored.governedBy === 'curve'
      ? `Limited by curve radius (${props.radius} m &rarr; ${scored.curveSpeed} km/h vs ${contextInfo.label.toLowerCase()} ${scored.limitSpeed} km/h).`
      : `Limited by ${contextInfo.label.toLowerCase()} speed limit (${scored.limitSpeed} km/h${scored.curveSpeed ? `; curve allows ${scored.curveSpeed} km/h` : ''}).`;

    const breakdownRows = [
      { label: 'Speed gap (vs safe speed)', pts: scored.breakdown.speed, max: 45, color: '#b91c1c' },
      { label: 'Crash history', pts: scored.breakdown.crashes, max: 25, color: '#c2410c' },
      { label: 'Context exposure', pts: scored.breakdown.exposure, max: 15, color: '#1d4ed8' },
      { label: 'Darkness factor', pts: scored.breakdown.darkness, max: 15, color: '#475569' }
    ];

    const prevSeg = rank > 1 ? state.segments[rank - 2] : null;
    const nextSeg = rank < totalSegs ? state.segments[rank] : null;

    dom.detailEmpty.hidden = true;
    dom.detailContent.hidden = false;
    dom.detailContent.innerHTML = `
      <div class="detail-nav">
        <span class="rank-pill">Priority #${rank} of ${totalSegs}</span>
        <div class="nav-btns">
          <button type="button" class="icon-btn" id="btn-prev" ${prevSeg ? `data-target="${escapeHtml(prevSeg.props.id)}"` : 'disabled'}>&larr; Prev</button>
          <button type="button" class="icon-btn" id="btn-next" ${nextSeg ? `data-target="${escapeHtml(nextSeg.props.id)}"` : 'disabled'}>Next &rarr;</button>
        </div>
      </div>

      <div class="detail-hero">
        <div class="detail-title-group">
          <h2>${escapeHtml(title)}</h2>
          <div class="detail-tags">
            <span class="tag mono">ID ${escapeHtml(props.id)}</span>
            <span class="tag">${escapeHtml(contextInfo.label)}</span>
            <span class="tag">${escapeHtml(fix.urgency)}</span>
          </div>
        </div>
        <div class="score-box" style="color:${band.color};background:${band.bg};border-color:${band.border}">
          <div class="num">${scored.total}</div>
          <div class="lbl">${band.label}</div>
        </div>
      </div>

      <div class="section-card">
        <h3 class="section-title">
          <span>Speed vs Safe Speed</span>
          <span class="mono" style="color:${scored.gap > 0 ? '#b91c1c' : '#15803d'}">
            ${scored.gap > 0 ? `+${scored.gap} km/h over` : 'Within safe speed'}
          </span>
        </h3>
        <div class="speed-stats">
          <div class="stat-mini">
            <span>85th %ile (v85)</span>
            <strong>${props.v85} km/h</strong>
          </div>
          <div class="stat-mini">
            <span>Safe speed</span>
            <strong style="color:#15803d">${scored.safe} km/h</strong>
          </div>
          <div class="stat-mini">
            <span>Speed gap</span>
            <strong style="color:${scored.gap > 0 ? '#b91c1c' : '#17202a'}">${scored.gap} km/h</strong>
          </div>
        </div>
        <div class="gauge-track" aria-hidden="true">
          <div class="gauge-safe" style="width:${safePct.toFixed(1)}%"></div>
          ${excessWidth > 0 ? `<div class="gauge-excess" style="left:${excessStart.toFixed(1)}%;width:${excessWidth.toFixed(1)}%"></div>` : ''}
          <div class="gauge-marker" style="left:calc(${v85Pct.toFixed(1)}% - 1.5px)" title="v85 speed: ${props.v85} km/h"></div>
        </div>
        <p class="gauge-caption">${governText}</p>
      </div>

      <div class="section-card">
        <h3 class="section-title">Recommended Fix</h3>
        <p class="fix-primary">${escapeHtml(fix.primary)}</p>
        <p class="fix-rationale">${escapeHtml(fix.rationale)}</p>
        <ul class="fix-actions">
          ${fix.actions.map((action) => `<li>${escapeHtml(action)}</li>`).join('')}
        </ul>
      </div>

      <div class="section-card">
        <h3 class="section-title">Score Breakdown</h3>
        <div class="breakdown-list">
          ${breakdownRows.map((row) => `
            <div>
              <div class="bd-row-head">
                <span>${row.label}</span>
                <strong>${row.pts.toFixed(1)} / ${row.max}</strong>
              </div>
              <div class="bd-track">
                <div class="bd-fill" style="width:${((row.pts / row.max) * 100).toFixed(1)}%;background:${row.color}"></div>
              </div>
            </div>
          `).join('')}
        </div>
        <div class="bd-total-note">
          <span>Formula sum (rounded)</span>
          <span class="mono"><strong>${scored.totalRaw.toFixed(1)} &rarr; ${scored.total} / 100</strong></span>
        </div>
      </div>

      <div class="section-card">
        <h3 class="section-title">Sample Alert Message</h3>
        <div class="alert-box" id="sample-alert-text">${escapeHtml(alert)}</div>
        <div class="alert-footer">
          <span class="v2-note">Sample advisory &middot; V2 automates live alerts</span>
          <button type="button" class="copy-btn" id="btn-copy-alert">Copy alert</button>
        </div>
      </div>

      <div class="section-card">
        <h3 class="section-title">Segment Inputs</h3>
        <div class="attr-grid">
          <div class="attr-item"><span>Context</span><strong>${escapeHtml(props.context)}</strong></div>
          <div class="attr-item"><span>v85 speed</span><strong>${props.v85} km/h</strong></div>
          <div class="attr-item"><span>Curve radius</span><strong>${props.radius ? `${props.radius} m` : 'Straight'}</strong></div>
          <div class="attr-item"><span>Crashes</span><strong>${props.crashes}</strong></div>
          <div class="attr-item"><span>Darkness</span><strong>${props.darkness.toFixed(2)}</strong></div>
          <div class="attr-item"><span>Context limit</span><strong>${scored.limitSpeed} km/h</strong></div>
        </div>
      </div>
    `;

    const prevBtn = document.getElementById('btn-prev');
    const nextBtn = document.getElementById('btn-next');
    if (prevBtn && prevBtn.dataset.target) {
      prevBtn.addEventListener('click', () => selectSegment(prevBtn.dataset.target, { fly: true }));
    }
    if (nextBtn && nextBtn.dataset.target) {
      nextBtn.addEventListener('click', () => selectSegment(nextBtn.dataset.target, { fly: true }));
    }

    const copyBtn = document.getElementById('btn-copy-alert');
    copyBtn.addEventListener('click', () => copyText(alert, copyBtn));
  }

  function copyText(text, btn) {
    const done = () => {
      btn.textContent = 'Copied';
      btn.classList.add('copied');
      window.setTimeout(() => {
        btn.textContent = 'Copy alert';
        btn.classList.remove('copied');
      }, 1600);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      cb();
    } catch (_) {
      // Ignore silently
    }
    document.body.removeChild(ta);
  }

  function showLoadBanner(title, body) {
    dom.loadBannerTitle.textContent = title;
    dom.loadBannerBody.innerHTML = body;
    dom.loadBanner.hidden = false;
  }

  function hideLoadBanner() {
    dom.loadBanner.hidden = true;
  }

  function loadGeoJSON(geojson, sourceLabel, isCustom) {
    state.segments = buildSegments(geojson);
    state.sourceLabel = sourceLabel;
    state.isCustomData = isCustom;
    state.selectedId = null;
    state.bandFilter = 'all';
    state.contextFilter = 'all';

    dom.filterPills.forEach((p) => p.classList.toggle('active', p.dataset.band === 'all'));
    dom.contextFilter.value = 'all';

    hideLoadBanner();
    updateKPIs();
    applyFilters();
    fitAllSegments();
  }

  async function loadDefaultDemo() {
    try {
      const response = await fetch('data/segments.geojson', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      loadGeoJSON(data, 'Illustrative Corridor', false);
    } catch (err) {
      if (!state.segments.length) {
        dom.listCount.textContent = 'No dataset loaded';
        showLoadBanner(
          'Could not load data/segments.geojson',
          'Opening <code>index.html</code> directly blocks <code>fetch()</code>. Serve via GitHub Pages or a local HTTP server, or import a GeoJSON file.'
        );
      } else {
        showLoadBanner(
          'Could not re-fetch data/segments.geojson',
          'Showing your currently loaded data. To reload from disk, run this app over HTTP or import the file again.'
        );
      }
      console.error('Failed to load data/segments.geojson:', err);
    }
  }

  // Event listeners
  dom.priorityList.addEventListener('click', (e) => {
    const card = e.target.closest('.seg-card');
    if (card && card.dataset.id) {
      selectSegment(card.dataset.id, { fly: true });
    }
  });

  dom.filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      state.bandFilter = pill.dataset.band;
      dom.filterPills.forEach((p) => p.classList.toggle('active', p === pill));
      applyFilters();
    });
  });

  dom.contextFilter.addEventListener('change', () => {
    state.contextFilter = dom.contextFilter.value;
    applyFilters();
  });

  dom.btnFit.addEventListener('click', fitAllSegments);

  dom.btnReset.addEventListener('click', loadDefaultDemo);

  dom.btnDismissBanner.addEventListener('click', hideLoadBanner);

  dom.fileImport.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const label = file.name.replace(/\.(geo)?json$/i, '') || 'Custom GeoJSON';
        loadGeoJSON(parsed, label, true);
      } catch (err) {
        showLoadBanner(
          'Invalid GeoJSON file',
          escapeHtml(err.message || 'Check that your file is a valid GeoJSON FeatureCollection.')
        );
      }
    };
    reader.readAsText(file);
    dom.fileImport.value = '';
  });

  // Keyboard navigation through ranked priority list
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (!state.segments.length || !state.selectedId) return;

    const idx = state.segments.findIndex((s) => s.props.id === state.selectedId);
    if (idx === -1) return;

    if (e.key === 'ArrowDown' || e.key === ']') {
      const next = state.segments[Math.min(state.segments.length - 1, idx + 1)];
      if (next.props.id !== state.selectedId) {
        e.preventDefault();
        selectSegment(next.props.id, { fly: true });
      }
    } else if (e.key === 'ArrowUp' || e.key === '[') {
      const prev = state.segments[Math.max(0, idx - 1)];
      if (prev.props.id !== state.selectedId) {
        e.preventDefault();
        selectSegment(prev.props.id, { fly: true });
      }
    }
  });

  loadDefaultDemo();
})();
