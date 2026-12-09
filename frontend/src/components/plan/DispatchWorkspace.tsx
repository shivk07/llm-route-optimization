import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  CircleCheck,
  Clock3,
  Code2,
  LoaderCircle,
  PackageCheck,
  Printer,
  Route,
  Send,
  Truck,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { CarrierDispatch, DispatchPayload, Plan } from "../../api/types";
import { Badge, Button, Menu, MenuItem } from "../ui/primitives";
import { DriverSheet } from "./DriverSheet";
import "./dispatch.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const acceptedDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

function ConfirmationCard({ receipt }: { receipt: CarrierDispatch }) {
  return (
    <section className="card dsp-confirmation" aria-labelledby="dsp-confirmation-title">
      <header className="dsp-card-head">
        <span className="dsp-card-icon dsp-success-icon">
          <PackageCheck size={18} />
        </span>
        <div>
          <h3 id="dsp-confirmation-title">Carrier confirmation</h3>
          <p>Response to the selected route request</p>
        </div>
        <Badge tone="green">
          <span className="status-dot" />
          {receipt.status}
        </Badge>
      </header>
      <dl className="dsp-confirmation-fields">
        <div>
          <dt>Carrier name</dt>
          <dd>{receipt.carrier}</dd>
        </div>
        <div>
          <dt>Confirmation number</dt>
          <dd className="dsp-confirmation-id">{receipt.confirmationNumber}</dd>
        </div>
        <div>
          <dt>Accepted rate</dt>
          <dd>
            {money.format(receipt.acceptedRate.amount)}{" "}
            <small>{receipt.acceptedRate.currency}</small>
          </dd>
        </div>
        <div>
          <dt>Accepted at</dt>
          <dd>{acceptedDate.format(new Date(receipt.acceptedAt))} ET</dd>
        </div>
      </dl>
      <details className="dsp-payload">
        <summary>
          <Code2 size={15} />
          Raw payload sent <Badge>JSON</Badge>
          <ChevronDown size={15} className="dsp-payload-arrow" />
        </summary>
        <pre aria-label="Raw JSON request">{JSON.stringify(receipt.payload, null, 2)}</pre>
      </details>
    </section>
  );
}

function RouteSummary({
  packet,
  atRisk,
  onPrint,
}: {
  packet: DispatchPayload;
  atRisk: number;
  onPrint: () => void;
}) {
  return (
    <section className="card dsp-summary" aria-labelledby="dsp-summary-title">
      <header className="dsp-card-head">
        <span className="dsp-card-icon">
          <Route size={18} />
        </span>
        <div>
          <h3 id="dsp-summary-title">Route summary</h3>
          <p>
            {packet.route.name} · {packet.option?.name ?? "Run result"}
          </p>
        </div>
        <div className="dsp-summary-tools">
          {atRisk > 0 && (
            <Badge tone="soft">
              <span className="status-dot" />
              {atRisk} {atRisk === 1 ? "stop" : "stops"} at risk
            </Badge>
          )}
          <Button variant="outline" size="sm" onClick={onPrint}>
            <Printer size={15} /> Print driver sheet
          </Button>
        </div>
      </header>
      <dl className="dsp-route-metrics">
        <div>
          <dt>Vehicle</dt>
          <dd>{packet.route.vehicle}</dd>
        </div>
        <div>
          <dt>Stops</dt>
          <dd>{packet.route.stops.length}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>
            {packet.route.miles.toFixed(1)} <small>mi</small>
          </dd>
        </div>
        <div>
          <dt>Departure</dt>
          <dd>
            {packet.route.departure} <small>ET</small>
          </dd>
        </div>
      </dl>
      <div className="dsp-sequence-heading">
        <h4>Stop sequence</h4>
        <span>All times Eastern</span>
      </div>
      <div className="table-scroll dsp-stops">
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Stop / address</th>
              <th scope="col">Time window</th>
              <th scope="col">Planned arrival</th>
            </tr>
          </thead>
          <tbody>
            {packet.route.stops.map((stop) => (
              <tr key={stop.stopId}>
                <td>
                  <span className="dsp-stop-number">{stop.sequence}</span>
                </td>
                <td>
                  <strong>{stop.name}</strong>
                  <small>{stop.address}</small>
                  <ul className="dsp-stop-instructions">
                    {stop.instructions.map((instruction) => (
                      <li key={instruction}>{instruction}</li>
                    ))}
                  </ul>
                </td>
                <td>{stop.timeWindow}</td>
                <td>{stop.plannedArrival}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function DispatchWorkspace({
  plan,
  route,
  packet,
  receipt,
  isError,
  refetch,
  onRouteSelect,
  blocked,
  pending,
  failedRouteId,
  onSend,
  backTo,
}: {
  plan: Plan;
  route?: Plan["routes"][number];
  packet?: DispatchPayload;
  receipt?: CarrierDispatch;
  isError: boolean;
  refetch: () => void;
  onRouteSelect: (id: string) => void;
  blocked: string;
  pending: DispatchPayload | null;
  failedRouteId?: string;
  onSend: (payload: DispatchPayload) => void;
  backTo: string;
}) {
  const runId = plan.result?.id ?? "";
  const routes = plan.routes.filter(({ id }) =>
    plan.dispatches?.some(({ payload }) => payload.route.id === id),
  );
  const sending = !!pending && pending.planId === plan.id && pending.route.id === route?.id;
  const reason = pending && !sending ? "Another carrier request is in progress." : blocked;
  const atRisk =
    plan.result?.routes
      .find((item) => item.routeId === route?.id)
      ?.arrivals.filter((stop) => stop.status !== "On time").length ?? 0;
  const [printOpen, setPrintOpen] = useState(false);

  return (
    <section className="dispatch-workspace" aria-labelledby="dsp-title">
      <header className="dsp-heading">
        <div>
          <h2 id="dsp-title">Dispatch route</h2>
          <p>
            Review the selected route, send it to the assigned carrier, and prepare the driver
            sheet.
          </p>
        </div>
        {route && routes.length > 1 && (
          <div className="dsp-heading-tools">
            <Menu
              label="Delivery route"
              trigger={
                <Button variant="outline" aria-label={`Dispatch route: ${route.name}`}>
                  <Route size={15} />
                  {route.name}
                  <ChevronDown size={14} />
                </Button>
              }
            >
              {routes.map((item) => (
                <MenuItem
                  key={item.id}
                  checked={route.id === item.id}
                  onSelect={() => onRouteSelect(item.id)}
                >
                  <span className={`route-dot ${item.color}`} />
                  {item.name}
                </MenuItem>
              ))}
            </Menu>
          </div>
        )}
      </header>
      {!route ? (
        <div className="card empty-state">
          <Truck size={24} />
          <strong>No route ready to dispatch</strong>
          <p>Choose an option before preparing a carrier request or driver sheet.</p>
          <Button asChild variant="outline" size="sm">
            <Link to={backTo}>
              <ArrowLeft size={14} /> Back to Compare
            </Link>
          </Button>
        </div>
      ) : !packet ? (
        isError ? (
          <div className="card empty-state" role="alert">
            <strong>Could not load the dispatch packet</strong>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="card empty-state" role="status">
            Preparing route details…
          </div>
        )
      ) : (
        <div className="dsp-grid">
          <RouteSummary packet={packet} atRisk={atRisk} onPrint={() => setPrintOpen(true)} />
          <div className="dsp-side">
            {receipt ? (
              <ConfirmationCard receipt={receipt} />
            ) : (
              <section className="card dsp-handoff" aria-labelledby="dsp-handoff-title">
                <header className="dsp-card-head">
                  <span className="dsp-card-icon">
                    <Send size={17} />
                  </span>
                  <div>
                    <h3 id="dsp-handoff-title">Carrier tender</h3>
                    <p>Simulated carrier request</p>
                  </div>
                  <Badge>{runId}</Badge>
                </header>
                <dl className="dsp-handoff-fields">
                  <div>
                    <dt>Assigned carrier</dt>
                    <dd>{packet.carrier}</dd>
                  </div>
                  <div>
                    <dt>Offered rate</dt>
                    <dd>
                      {money.format(packet.offeredRate.amount)}{" "}
                      <small>{packet.offeredRate.currency}</small>
                    </dd>
                  </div>
                </dl>
                <div className="dsp-summary-foot">
                  <Truck size={15} />
                  <div>
                    <strong>Equipment requirements</strong>
                    <p>{packet.route.equipmentRequirements.join(" · ")}</p>
                  </div>
                </div>
                <div className="dsp-handoff-status">
                  <CalendarDays size={14} />
                  Service date{" "}
                  <strong>
                    {new Date(`${packet.serviceDate}T12:00:00`).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </strong>
                </div>
                {!receipt && !sending && reason && (
                  <div className="dsp-send-note">
                    <AlertTriangle size={15} />
                    <div>
                      <strong>Not ready to send</strong>
                      <p>{reason}</p>
                    </div>
                  </div>
                )}
                {failedRouteId === route.id && !receipt && !sending && (
                  <p className="form-error dsp-send-error" role="alert">
                    The carrier request failed. Try sending again.
                  </p>
                )}
                <div className="dsp-send-actions">
                  <Button
                    disabled={!!receipt || sending || !!reason}
                    onClick={() => onSend(packet)}
                  >
                    {receipt ? (
                      <CircleCheck size={16} />
                    ) : sending ? (
                      <LoaderCircle size={16} className="pw-spinner" />
                    ) : (
                      <Send size={15} />
                    )}
                    {receipt
                      ? "Sent to carrier"
                      : sending
                        ? "Sending to carrier…"
                        : "Send to carrier"}
                  </Button>
                  {receipt ? (
                    <span>
                      <CircleCheck size={13} />
                      Carrier accepted
                    </span>
                  ) : (
                    <span>
                      <Clock3 size={13} />
                      Demo only · No live carrier contacted
                    </span>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
      {printOpen && packet && (
        <DriverSheet
          packet={packet}
          receipt={receipt}
          planName={plan.name}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </section>
  );
}
