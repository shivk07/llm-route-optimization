import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CornerDownRight,
  MapPin,
  Maximize,
  Route,
  Truck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import {
  areaBetween,
  estimateArea,
  simulateReroutes,
  snapToPath,
  tripMapData,
  type AcceptedDetour,
  type Area,
  type Blockage,
  type BlockageRequest,
  type Reroute,
} from "../../api/rerouting";
import type { Point, Trip } from "../../api/types";
import { Badge, Button, Dialog } from "../ui/primitives";
import { PreviewMap, type MapLine, type MapPin as PreviewPin } from "./PreviewMap";

type Draft = {
  area?: Area;
  anchor?: Point;
  method: "road" | "area";
  reason: string;
  minutes: string;
  vehicles: string[];
  reportedNear?: string;
};
const choose = (trip: Trip, request?: BlockageRequest): Draft => ({
  method: "road",
  reason: request ? "Reported road closure" : "",
  minutes: "45",
  vehicles: [trip.id],
  ...(request && { area: estimateArea(trip, request.location), reportedNear: request.location }),
});
const signed = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  signDisplay: "exceptZero",
});

export function LiveTripsPreview({
  trips,
  trip,
  accepted,
  request,
  onAccept,
  onClearRequest,
}: {
  trips: Trip[];
  trip?: Trip;
  accepted: Record<string, AcceptedDetour>;
  request?: BlockageRequest;
  onAccept: (detour: AcceptedDetour) => void;
  onClearRequest: () => void;
}) {
  const driving = trips.filter(({ status }) => status !== "Completed");
  const [focusedId, setFocusedId] = useState(request?.tripId ?? driving[0]?.id);
  const selected = trip ?? driving.find(({ id }) => id === focusedId) ?? driving[0];
  const [draft, setDraft] = useState(() =>
    request && selected ? choose(selected, request) : undefined,
  );
  const [result, setResult] = useState<{ blockage: Blockage; options: Reroute[] }>();
  const [optionIndex, setOptionIndex] = useState(0);
  const [alternatives, setAlternatives] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const selectedDetour = selected ? accepted[selected.id] : undefined;
  const option = result?.options[optionIndex];
  const overlay = result?.blockage ?? (draft ? undefined : selectedDetour?.blockage);
  const visible = trip ? [trip] : driving;
  const selectedData = selected ? tripMapData(selected) : undefined;
  const upcoming = selectedData?.next;
  const pins: PreviewPin[] = visible.map((item) => ({
    id: item.id,
    label: `${item.truck} · ${item.route}`,
    point: tripMapData(item).position,
    icon: <Truck size={15} />,
    muted: selected?.id !== item.id,
    onClick: !trip && !draft && !result ? () => setFocusedId(item.id) : undefined,
  }));
  if (trip && selectedData)
    selectedData.stops.forEach((stop, i) =>
      pins.push({
        id: stop.id,
        label: `${i + 1}. ${stop.name}${i < trip.delivered ? " · delivered" : ""}`,
        point: stop.coordinates,
        icon: i < trip.delivered ? <Check size={13} /> : <span>{i + 1}</span>,
        muted: i < trip.delivered,
      }),
    );
  if (draft?.anchor)
    pins.push({
      id: "corner",
      label: "First area corner",
      point: draft.anchor,
      icon: <MapPin size={14} />,
    });
  const lines: MapLine[] = visible.flatMap((item) => {
    const change =
      option?.changes.find(({ tripId }) => tripId === item.id) ??
      accepted[item.id]?.option.changes.find(({ tripId }) => tripId === item.id);
    const path = tripMapData(item).remaining;
    return change
      ? [
          { id: `${item.id}-old`, points: change.before, color: "#667384", dashed: true },
          { id: item.id, points: change.after, color: "#087b6d" },
        ]
      : [{ id: item.id, points: path, color: item.id === selected?.id ? "#087b6d" : "#597cb3" }];
  });

  function pick(point: Point) {
    if (!draft || !selectedData) return;
    setMessage("");
    if (draft.method === "road") {
      const snapped = snapToPath(point, selectedData.remaining);
      setDraft({ ...draft, reportedNear: undefined, area: areaBetween(snapped, snapped) });
    } else if (draft.anchor) {
      setDraft({
        ...draft,
        area: areaBetween(draft.anchor, point),
        anchor: undefined,
        reportedNear: undefined,
      });
    } else {
      setDraft({ ...draft, area: undefined, anchor: point, reportedNear: undefined });
    }
  }
  function clear() {
    setDraft(undefined);
    setResult(undefined);
    setMessage("");
    setAlternatives(false);
    if (request) onClearRequest();
  }
  function preview(event: FormEvent) {
    event.preventDefault();
    if (!draft?.area || !draft.vehicles.length || !draft.reason.trim() || Number(draft.minutes) < 1)
      return;
    const blockage = {
      area: draft.area,
      reason: draft.reason.trim(),
      minutes: Number(draft.minutes),
      vehicles: draft.vehicles,
    };
    const options = simulateReroutes(trips, blockage);
    if (!options.length) {
      setMessage(
        "No bypass was found for the selected vehicles. Try marking a segment ahead of a moving truck.",
      );
      return;
    }
    setMessage("");
    setOptionIndex(0);
    setAlternatives(false);
    setResult({ blockage, options });
  }

  const panel = (
    <section className="card fleet-map-panel" aria-label={trip ? "Trip map" : "Fleet map"}>
      <header className="section-head">
        <div>
          <h2>{trip ? "Trip map" : "Fleet map"}</h2>
          <p>
            {trip
              ? `${trip.truck} · ${trip.driver}`
              : `${driving.length} vehicles on the road · simulated positions`}
          </p>
        </div>
        <div className="feature-actions">
          {selected && selected.status !== "Completed" && !draft && !result && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDraft(choose(selected));
                setMessage("");
              }}
            >
              <AlertTriangle size={15} /> Report blockage
            </Button>
          )}
          {!expanded && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Expand map"
              title="Expand map"
              onClick={() => setExpanded(true)}
            >
              <Maximize size={16} />
            </Button>
          )}
        </div>
      </header>
      {draft && !result && (
        <div className="fleet-pick-tools">
          <div className="feature-segment" role="group" aria-label="How to mark the blockage">
            <button
              type="button"
              aria-pressed={draft.method === "road"}
              onClick={() => setDraft({ ...draft, method: "road", anchor: undefined })}
            >
              Click road
            </button>
            <button
              type="button"
              aria-pressed={draft.method === "area"}
              onClick={() => setDraft({ ...draft, method: "area", anchor: undefined })}
            >
              Draw area
            </button>
          </div>
          <span>
            {draft.method === "road"
              ? "Click near the highlighted route to mark a segment."
              : draft.anchor
                ? "Click the opposite corner of the area."
                : "Click two opposite corners on the map."}
          </span>
        </div>
      )}
      <PreviewMap
        lines={lines}
        pins={pins}
        area={overlay?.area ?? draft?.area}
        onPick={draft && !result ? pick : undefined}
        label={trip ? "Truck position and remaining route" : "Fleet positions in Columbus"}
        focus={selected?.id ?? "fleet"}
      />
      <div className="fleet-map-legend">
        <span>
          <i /> {option || selectedDetour ? "Proposed / active route" : "Remaining route"}
        </span>
        {(option || selectedDetour) && (
          <span>
            <i className="old" /> Previous route
          </span>
        )}
        {(overlay || draft?.area) && (
          <span>
            <i className="zone" /> Blocked area
          </span>
        )}
        <Badge>Approximate path</Badge>
      </div>
      {result && option ? (
        <div className="fleet-flow-panel">
          <div className="feature-kicker">
            <Route size={16} />
            <div>
              <h3>{option.label}</h3>
              <p>
                Simulation · {result.blockage.reason} · {result.blockage.minutes} min ·{" "}
                {option.changes.length} affected{" "}
                {option.changes.length === 1 ? "vehicle" : "vehicles"}
              </p>
            </div>
          </div>
          <dl className="fleet-deltas">
            {[
              ["Miles", `${signed.format(option.miles)} mi`],
              ["Time", `${signed.format(option.minutes)} min`],
              ["Cost", money.format(option.cost)],
              ["CO₂", `${signed.format(option.co2)} kg`],
              ["Stops now at risk", option.risk],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {option.risk > 0 && (
            <p className="fleet-risk">
              <AlertTriangle size={14} /> {option.changes.flatMap(({ risk }) => risk).join(" · ")}
            </p>
          )}
          <div className="feature-actions">
            <Button
              size="sm"
              onClick={() => {
                onAccept({ blockage: result.blockage, option });
                clear();
              }}
            >
              <Check size={15} /> Accept
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-expanded={alternatives}
              onClick={() => setAlternatives(!alternatives)}
            >
              {alternatives ? "Hide alternatives" : "Show alternatives"}
            </Button>
            <Button size="sm" variant="ghost" onClick={clear}>
              Cancel
            </Button>
          </div>
          {alternatives && (
            <div className="fleet-options">
              {result.options.length > 1 ? (
                result.options.map((item, i) => (
                  <button
                    type="button"
                    key={item.label}
                    aria-pressed={i === optionIndex}
                    onClick={() => setOptionIndex(i)}
                  >
                    <strong>{item.label}</strong>
                    <span>
                      {signed.format(item.miles)} mi · {signed.format(item.minutes)} min
                    </span>
                  </button>
                ))
              ) : (
                <p>No distinct alternative is available for this mock blockage.</p>
              )}
            </div>
          )}
        </div>
      ) : draft ? (
        <form className="fleet-flow-panel feature-form" onSubmit={preview}>
          <div className="feature-kicker">
            <AlertTriangle size={17} />
            <div>
              <h3>Report blockage</h3>
              <p>
                {draft.reportedNear
                  ? `Assistant report near ${draft.reportedNear}. The marked area is estimated—check it before previewing.`
                  : draft.area
                    ? "Blocked area marked. Review it before previewing a bypass."
                    : "Mark a blocked segment or area on the map."}
              </p>
            </div>
          </div>
          {selected && upcoming && !draft.area && (
            <div>
              <Button
                size="sm"
                variant="outline"
                type="button"
                onClick={() =>
                  setDraft({ ...draft, area: estimateArea(selected), anchor: undefined })
                }
              >
                Use next route segment
              </Button>
            </div>
          )}
          <div className="feature-form-grid">
            <label>
              Reason{" "}
              <input
                required
                maxLength={120}
                value={draft.reason}
                onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
                placeholder="e.g. Road closure"
              />
            </label>
            <label>
              Expected duration (min){" "}
              <input
                required
                type="number"
                min="1"
                max="1440"
                value={draft.minutes}
                onChange={(event) => setDraft({ ...draft, minutes: event.target.value })}
              />
            </label>
          </div>
          <fieldset className="fleet-vehicles">
            <legend>Affected vehicles</legend>
            {driving.map((item) => (
              <label key={item.id}>
                <input
                  type="checkbox"
                  checked={draft.vehicles.includes(item.id)}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      vehicles: event.target.checked
                        ? [...draft.vehicles, item.id]
                        : draft.vehicles.filter((id) => id !== item.id),
                    })
                  }
                />
                {item.truck}
              </label>
            ))}
          </fieldset>
          {message && (
            <p className="form-error" role="alert">
              {message}
            </p>
          )}
          <div className="feature-actions">
            <Button
              size="sm"
              type="submit"
              disabled={!draft.area || !draft.vehicles.length || !draft.reason.trim()}
            >
              Preview reroute
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={clear}>
              Cancel
            </Button>
          </div>
        </form>
      ) : selectedDetour ? (
        <p className="fleet-accepted" role="status">
          <Check size={15} /> {selectedDetour.option.label} accepted in this demo session.
        </p>
      ) : null}
    </section>
  );

  return (
    <div className="page feature-page">
      <header className="page-heading">
        <div>
          {trip && (
            <Link to="/trips" className="plans-back">
              <ArrowLeft size={14} /> All trips
            </Link>
          )}
          <h1>{trip?.route ?? "Live trips"}</h1>
          <p>
            {trip
              ? `${trip.id} · ${trip.delivered} of ${trip.total} stops delivered`
              : "Monitor vehicles and preview alternate routes around road blockages."}
          </p>
        </div>
        <Badge tone="soft">Simulation</Badge>
      </header>
      <div className="fleet-layout">
        <section
          className="card fleet-list"
          aria-label={trip ? "Stop progression" : "Vehicles on the road"}
        >
          <header className="section-head">
            <h2>{trip ? "Stop progression" : "Vehicles on the road"}</h2>
            <Badge>{trip ? `${trip.delivered}/${trip.total}` : driving.length}</Badge>
          </header>
          {trip && selectedData ? (
            <ol className="fleet-stops">
              {selectedData.stops.map((stop, i) => (
                <li key={stop.id} data-complete={i < trip.delivered}>
                  <span className="fleet-stop-number">
                    {i < trip.delivered ? <Check size={13} /> : i + 1}
                  </span>
                  <div>
                    <strong>{stop.name}</strong>
                    <small>
                      {i < trip.delivered
                        ? "Delivered"
                        : `${i === trip.delivered ? "Next stop · " : ""}${stop.eta}`}
                    </small>
                  </div>
                  {i === trip.delivered && <CornerDownRight size={15} />}
                </li>
              ))}
            </ol>
          ) : driving.length ? (
            driving.map((item) => (
              <article
                key={item.id}
                className="fleet-vehicle"
                data-focused={item.id === selected?.id}
              >
                <button
                  type="button"
                  disabled={!!draft || !!result}
                  onClick={() => setFocusedId(item.id)}
                  aria-pressed={item.id === selected?.id}
                >
                  <Truck size={16} />
                  <strong>{item.truck}</strong>
                  <Badge tone={item.status === "At risk" ? "soft" : "blue"}>
                    {accepted[item.id] ? "Detour active" : item.status}
                  </Badge>
                </button>
                <p>
                  {item.driver} · {item.route}
                </p>
                <p>
                  <strong>{tripMapData(item).next?.name ?? "Depot"}</strong> · {item.eta} ETA
                </p>
                <Link to={`/trips/${item.id}`}>
                  View trip <CornerDownRight size={13} />
                </Link>
              </article>
            ))
          ) : (
            <p className="empty-state">No vehicles are on the road.</p>
          )}
        </section>
        {!expanded && panel}
      </div>
      <Dialog
        title="Dispatch map"
        description="Simulated truck positions and road blockages"
        className="feature-map-dialog"
        open={expanded}
        onOpenChange={setExpanded}
      >
        {expanded && panel}
      </Dialog>
    </div>
  );
}
