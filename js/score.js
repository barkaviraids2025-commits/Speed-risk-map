/**
 * Rural Road Speed-Risk Scoring Module
 *
 * Core formula:
 *   curve = 3.6 * sqrt(9.81 * radius * 0.19)
 *   safe  = min(curve, LIMIT[context])
 *   gap   = max(0, v85 - safe)
 *   total = 45 * min(gap / 30, 1)
 *         + 25 * min(crashes / 6, 1)
 *         + 15 * EXPOSURE[context]
 *         + 15 * darkness
 */

const LIMIT = { open: 80, village: 40, school: 30 };
const EXPOSURE = { open: 0, village: 0.8, school: 1 };

const CONTEXT_META = {
  open: { label: 'Open road', limit: 80 },
  village: { label: 'Village zone', limit: 40 },
  school: { label: 'School zone', limit: 30 }
};

function score(p) {
  const context = p.context in LIMIT ? p.context : 'open';
  const limitSpeed = LIMIT[context];
  const radius = Number(p.radius);
  const curve = Number.isFinite(radius) && radius > 0
    ? 3.6 * Math.sqrt(9.81 * radius * 0.19)
    : Infinity;

  const safeRaw = Math.min(curve, limitSpeed);
  const v85 = Number(p.v85) || 0;
  const crashes = Math.max(0, Number(p.crashes) || 0);
  const darkness = Math.min(1, Math.max(0, Number(p.darkness) || 0));

  const gapRaw = Math.max(0, v85 - safeRaw);

  const speedPts = 45 * Math.min(gapRaw / 30, 1);
  const crashPts = 25 * Math.min(crashes / 6, 1);
  const exposurePts = 15 * EXPOSURE[context];
  const darknessPts = 15 * darkness;

  const totalRaw = speedPts + crashPts + exposurePts + darknessPts;

  return {
    safe: Math.round(safeRaw),
    gap: Math.round(gapRaw),
    total: Math.round(totalRaw),
    totalRaw: Number(totalRaw.toFixed(1)),
    curveSpeed: Number.isFinite(curve) ? Math.round(curve) : null,
    limitSpeed,
    governedBy: curve < limitSpeed ? 'curve' : 'context',
    breakdown: {
      speed: Number(speedPts.toFixed(1)),
      crashes: Number(crashPts.toFixed(1)),
      exposure: Number(exposurePts.toFixed(1)),
      darkness: Number(darknessPts.toFixed(1))
    }
  };
}

function riskBand(total) {
  if (total >= 75) {
    return {
      key: 'critical',
      label: 'Critical',
      color: '#b91c1c',
      bg: '#fef2f2',
      border: '#fecaca',
      urgency: 'Immediate (0–30 days)'
    };
  }
  if (total >= 55) {
    return {
      key: 'high',
      label: 'High',
      color: '#c2410c',
      bg: '#fff7ed',
      border: '#fed7aa',
      urgency: 'Short-term (1–3 months)'
    };
  }
  if (total >= 35) {
    return {
      key: 'medium',
      label: 'Medium',
      color: '#b45309',
      bg: '#fffbeb',
      border: '#fde68a',
      urgency: 'Planned (3–6 months)'
    };
  }
  return {
    key: 'low',
    label: 'Low',
    color: '#15803d',
    bg: '#f0fdf4',
    border: '#bbf7d0',
    urgency: 'Routine maintenance'
  };
}

function roundAdvisorySpeed(safe) {
  return Math.max(20, Math.floor(safe / 5) * 5);
}

function suggestFix(p, s) {
  const context = p.context in LIMIT ? p.context : 'open';
  const band = riskBand(s.total);
  const advisory = roundAdvisorySpeed(s.safe);
  const actions = [];

  if (s.total < 35) {
    return {
      primary: 'Routine signage & marking upkeep',
      actions: [
        'Verify existing speed-limit and curve warning signs are unobstructed.',
        'Repaint faded centreline and edge markings during annual maintenance.',
        'Re-check spot speeds (v85) after 12 months or any land-use change.'
      ],
      rationale: 'Current operating speed is close to safe speed with limited crash exposure.',
      urgency: band.urgency
    };
  }

  let primary = '';

  if (context === 'school' && s.gap >= 10) {
    primary = `School zone traffic calming (${s.limitSpeed} km/h)`;
    actions.push(`Install raised table-top zebra crossing and ${s.limitSpeed} km/h gateway signs.`);
    actions.push('Add solar flashing school-ahead beacon and guardrail separating footpath.');
  } else if (context === 'village' && s.gap >= 10) {
    primary = `Village entry gateway & speed calming (${s.limitSpeed} km/h)`;
    actions.push(`Paint optical speed bars / rumble strips on approach to enforce ${s.limitSpeed} km/h.`);
    actions.push('Provide raised pedestrian crossing refuge near bus stop or shops.');
  } else if (s.governedBy === 'curve' && s.gap >= 15) {
    primary = `Curve warning chevrons & ${advisory} km/h advisory`;
    actions.push(`Install high-contrast chevron boards along the outer curve (radius ${p.radius} m).`);
    actions.push(`Post ${advisory} km/h advisory speed plate with curve-ahead sign 100 m prior.`);
    actions.push('Add transverse rumble strips and check superelevation / shoulder drop-off.');
  } else if (s.gap >= 10) {
    primary = `Speed-limit enforcement & approach rumble strips`;
    actions.push(`Post repeater ${s.safe} km/h speed signage and install approach rumble strips.`);
  }

  if (p.crashes >= 3) {
    actions.push('Conduct focused crash-site safety audit; add W-beam guardrail at run-off hazards.');
  } else if (p.crashes >= 1) {
    actions.push('Clear roadside vegetation to restore stopping sight distance on both approaches.');
  }

  if (p.darkness >= 0.7) {
    const lightNote = 'Install solar LED streetlights at key conflict points and retro-reflective road studs.';
    actions.push(lightNote);
    if (!primary) primary = 'Solar lighting & night-time delineation';
  } else if (p.darkness >= 0.5) {
    actions.push('Add retro-reflective cat’s eyes and thermoplastic edge lines for night visibility.');
  }

  if (!primary) {
    primary = 'Targeted delineation & warning signage';
  }

  const drivers = [];
  if (s.breakdown.speed >= 20) drivers.push(`excess speed (+${s.gap} km/h over safe speed)`);
  if (s.breakdown.crashes >= 12) drivers.push(`recent crashes (${p.crashes})`);
  if (s.breakdown.exposure >= 12) drivers.push(`${CONTEXT_META[context].label.toLowerCase()} exposure`);
  if (s.breakdown.darkness >= 9) drivers.push(`poor night lighting (${Math.round(p.darkness * 100)}%)`);

  const rationale = drivers.length
    ? `Driven primarily by ${drivers.join(', ')}.`
    : 'Combined moderate risk factors warrant preventive engineering treatment.';

  return {
    primary,
    actions: actions.slice(0, 4),
    rationale,
    urgency: band.urgency
  };
}

function sampleAlert(p, s) {
  const context = p.context in LIMIT ? p.context : 'open';
  const name = p.name ? `${p.name} (Seg ${p.id})` : `Segment ${p.id}`;
  const advisory = roundAdvisorySpeed(s.safe);
  const hazards = [];

  if (s.governedBy === 'curve') hazards.push(`sharp bend (${p.radius} m radius)`);
  if (context === 'school') hazards.push('school zone');
  if (context === 'village') hazards.push('village pedestrian area');
  if (p.darkness >= 0.65) hazards.push('low lighting');
  if (p.crashes >= 3) hazards.push('high-crash stretch');

  const hazardText = hazards.length ? hazards.join(', ') : 'rural stretch';

  if (s.total < 35) {
    return `ROAD ADVISORY: ${name} — ${hazardText}. Maintain posted limit of ${s.limitSpeed} km/h and watch for local traffic.`;
  }

  return `SLOW DOWN: Approaching ${name} — ${hazardText}. Reduce speed to ${advisory} km/h (safe speed ${s.safe} km/h; typical traffic ${p.v85} km/h).`;
}

// Export for browser globals and Node.js testing
const SpeedRisk = {
  LIMIT,
  EXPOSURE,
  CONTEXT_META,
  score,
  riskBand,
  suggestFix,
  sampleAlert
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SpeedRisk;
}
if (typeof window !== 'undefined') {
  window.SpeedRisk = SpeedRisk;
}
