"""
Flask app — wires together the five pipeline stages behind a small JSON API.

Endpoints:
  GET  /                      - serve the single-page UI
  GET  /api/scenarios         - list synthetic demo documents
  GET  /api/scenario/<id>     - return one document's raw text + metadata
  GET  /api/stops             - geography (stops + vehicles)
  POST /api/extract           - body: {scenario_id}         -> raw LLM extraction
  POST /api/normalize         - body: {extraction, scenario_id} -> CSD
  POST /api/solve             - body: {csd, weights}        -> primary + alternatives

Run:  python app.py   then open http://localhost:5000
"""

from __future__ import annotations
import os
from flask import Flask, jsonify, request, render_template, send_from_directory

import geography
import synthetic_docs
import extractor
import hco
import solver


app = Flask(__name__, static_folder="static", template_folder="templates")


@app.route("/")
def index():
    return render_template("index.html",
                           has_api_key=bool(os.environ.get("ANTHROPIC_API_KEY")))


@app.route("/api/scenarios")
def api_scenarios():
    return jsonify(synthetic_docs.list_scenarios())


@app.route("/api/scenario/<scenario_id>")
def api_scenario(scenario_id):
    s = synthetic_docs.get_scenario(scenario_id)
    if not s:
        return jsonify({"error": "not found"}), 404
    return jsonify(s)


@app.route("/api/stops")
def api_stops():
    return jsonify({
        "stops": geography.stops_as_dicts(),
        "vehicles": geography.vehicles_as_dicts(),
    })


@app.route("/api/extract", methods=["POST"])
def api_extract():
    data = request.get_json(force=True)
    scenario_id = data.get("scenario_id")
    scenario = synthetic_docs.get_scenario(scenario_id)
    if not scenario:
        return jsonify({"error": "unknown scenario"}), 400
    result = extractor.extract_constraints(scenario["text"], scenario_id)
    return jsonify(result)


@app.route("/api/normalize", methods=["POST"])
def api_normalize():
    data = request.get_json(force=True)
    extraction = data.get("extraction", {})
    scenario_id = data.get("scenario_id")
    scenario = synthetic_docs.get_scenario(scenario_id)
    if not scenario:
        return jsonify({"error": "unknown scenario"}), 400
    instances = hco.normalize_extraction(extraction.get("constraints", []))
    conflicts = hco.detect_conflicts(instances)
    csd = hco.build_csd(instances, conflicts, scenario_id, scenario["stop_ids"])
    return jsonify(csd)


@app.route("/api/solve", methods=["POST"])
def api_solve():
    data = request.get_json(force=True)
    csd = data["csd"]
    weights = data.get("weights", {})
    # Normalize weights to sum to 1.0 (defensive)
    total = sum(v for v in weights.values() if isinstance(v, (int, float))) or 1.0
    weights = {k: v / total for k, v in weights.items()}
    results = solver.solve_scenarios(csd, weights)
    return jsonify({"runs": results})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
