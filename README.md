# Speed-Risk Triage Map

A lightweight HTML, CSS, and JavaScript web app that helps **road engineers** and **district road safety committees** triage rural road stretches. It combines operating speed (`v85`), curve radius, crash history, context exposure, and night-time darkness into a single ranked priority list and suggests practical fixes.

No backend, database, Python runtime, or API key is required.

## What's included (MVP)

- **Interactive map** (Leaflet + OpenStreetMap tiles with visible attribution) showing 10 colour-coded sample segments
- **Risk score (0–100)** with full formula breakdown
- **Click-to-inspect details panel** with safe speed vs `v85` gauge, governing factor (curve vs context limit), and recommended engineering fix
- **Ranked priority list** with risk-band and context filters (`open`, `village`, `school`) and keyboard navigation (`↑` / `↓` or `[` / `]`)
- **Sample driver alert message** with one-click copy
- **Import GeoJSON** button to load your own corridor drawn in [geojson.io](https://geojson.io)

> **V2 (left for later):** Real phone GPS collection, live driver alerts, login and database, machine learning model, automatic junction detection.

## Project structure

```text
speed-risk-map/
├── index.html
├── style.css
├── js/
│   ├── score.js          # safe speed, risk score, suggested fix, sample alert
│   └── app.js            # Leaflet map, clicks, filters, ranked list, GeoJSON import
├── data/
│   └── segments.geojson  # road geometry and segment properties
└── README.md
```

## Run locally

Because browsers block `fetch()` for local files opened via `file://`, serve the `speed-risk-map/` folder over HTTP (or use the **Import GeoJSON** button):

```bash
# Option 1: Node
npx serve speed-risk-map

# Option 2: Python (only used as a static file server)
python -m http.server 8000 --directory speed-risk-map
```

Then open `http://localhost:8000` (or the URL printed by `serve`).

## Scoring formula (`js/score.js`)

```js
const LIMIT = { open: 80, village: 40, school: 30 };
const EXPOSURE = { open: 0, village: 0.8, school: 1 };

const curve = 3.6 * Math.sqrt(9.81 * p.radius * 0.19);
const safe = Math.min(curve, LIMIT[p.context]);
const gap = Math.max(0, p.v85 - safe);
const total = 45 * Math.min(gap / 30, 1)
            + 25 * Math.min(p.crashes / 6, 1)
            + 15 * EXPOSURE[p.context]
            + 15 * p.darkness;
```

Example — **Segment B** (`context: "open"`, `v85: 78`, `radius: 90`, `crashes: 3`, `darkness: 0.8`):
- Curve speed: `46.6 km/h` → **Safe speed: `47 km/h`**
- Speed gap: `31.4 km/h` → capped at `30` (`45.0` pts)
- Crashes: `3 / 6` (`12.5` pts)
- Exposure: `open` (`0.0` pts)
- Darkness: `0.8` (`12.0` pts)
- Total: `69.5` → **Score: `70`** (`High`)

### Risk bands

| Score | Band | Action window |
|---:|---|---|
| 75–100 | Critical | Immediate (0–30 days) |
| 55–74 | High | Short-term (1–3 months) |
| 35–54 | Medium | Planned (3–6 months) |
| 0–34 | Low | Routine maintenance |

## Using your own road data

1. Open [geojson.io](https://geojson.io) and draw `LineString` segments along your rural road.
2. Add these properties to each feature (optional `name` is used for display labels):

```json
{
  "id": "B",
  "name": "Karahalli Bend",
  "context": "open",
  "v85": 78,
  "radius": 90,
  "crashes": 3,
  "darkness": 0.8
}
```

   - `context`: `"open"`, `"village"`, or `"school"`
   - `v85`: 85th percentile operating speed (`km/h`)
   - `radius`: horizontal curve radius (`m`; use a large number like `500` or `null` for a straight road)
   - `crashes`: recent crash count (scaled against 6)
   - `darkness`: night-time unlit factor from `0` (well lit) to `1` (completely dark)

3. Save the file as `data/segments.geojson` (or test it live with the **Import GeoJSON** button in the top bar).

> Note: The bundled 10-segment corridor in `data/segments.geojson` is **illustrative demo data** for demonstrating the triage workflow.

## Deploy free on GitHub Pages

1. Push the contents of `speed-risk-map/` to a GitHub repository (or place it in the root of your repo).
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, pick `main` and `/ (root)` (or `/speed-risk-map` if nested? Note: GitHub Pages supports `/` or `/docs`, so put `index.html` at the repo root or in `/docs`).
4. Save and open the published `https://<username>.github.io/<repo>/` URL.
