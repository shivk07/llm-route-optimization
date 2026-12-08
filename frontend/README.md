# Frontend

Placeholder for the new front end.

The backend (`../backend/app.py`) already exposes a JSON API the new UI can call:

| Method | Path | Purpose |
|---|---|---|
| GET  | `/api/scenarios` | List canned freight scenarios |
| GET  | `/api/scenario/<scenario_id>` | One scenario's document text |
| GET  | `/api/stops` | Stops / geography for the map |
| GET  | `/api/profiles` | Retailer optimization profiles |
| POST | `/api/extract` | LLM constraint extraction |
| POST | `/api/normalize` | HCO normalization -> CSD |
| POST | `/api/solve` | Single-route solve |
| POST | `/api/solve_portfolio` | One route per retailer profile |
| POST | `/api/tender` | Submit a route to the carrier broker |

Until this front end replaces it, the current UI is still served by Flask from
`backend/templates/` and `backend/static/` at `http://localhost:5000/`.

When developing on a separate dev server (e.g. Vite on :5173), either proxy
`/api` to `http://localhost:5000` in the dev-server config, or enable CORS
in the backend.
