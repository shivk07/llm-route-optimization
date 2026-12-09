import {
  ArrowLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  MapPin,
  Moon,
  Sun,
  Truck,
  Upload,
} from "lucide-react";
import { Link } from "react-router";
import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Evidence, ShippingDocument, Trip } from "../api/types";
import { FindingCard } from "./assistant/ReplyCards";
import { Badge, Button } from "./ui/primitives";

export function DocumentsPage({
  documents,
  onImport,
  onDocument,
  intake,
}: {
  documents: ShippingDocument[];
  onImport?: () => void;
  onDocument: (doc: ShippingDocument) => void;
  intake?: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <h1>Documents</h1>
          <p>Review shipping documents and verify AI-extracted instructions.</p>
        </div>
        {onImport && (
          <Button onClick={onImport}>
            <Upload size={16} />
            Preview sample extraction
          </Button>
        )}
      </header>
      {intake}
      <section className="card">
        <div className="section-head">
          <div className="table-title">
            <h2>Shipping documents</h2>
            <Badge>{documents.length}</Badge>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Added</th>
                <th>AI extractions</th>
                <th>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {documents.map((doc) => (
                <tr key={doc.id} className="interactive-row" onClick={() => onDocument(doc)}>
                  <td>
                    <div className="route-name">
                      <span className="table-route-icon teal">
                        <FileText size={15} />
                      </span>
                      <div>
                        <strong>{doc.name}</strong>
                        <span>
                          {doc.id} · {doc.pages} {doc.pages === 1 ? "page" : "pages"}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{doc.type}</td>
                  <td>{doc.date}</td>
                  <td>
                    <Badge tone={doc.findings.length ? "soft" : "neutral"}>
                      {doc.findings.length ? `${doc.findings.length} suggested` : "None"}
                    </Badge>
                  </td>
                  <td>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Open ${doc.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDocument(doc);
                      }}
                    >
                      <ChevronRight size={16} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function DocumentDetail({
  document,
  confirmed,
  onConfirm,
  onEvidence,
  locations,
}: {
  document: ShippingDocument;
  confirmed: Set<string>;
  onConfirm: (id: string) => void;
  onEvidence: (source: Evidence) => void;
  locations?: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <Link className="plans-back" to="/documents">
            <ArrowLeft size={14} /> All documents
          </Link>
          <h1>{document.name}</h1>
          <p>
            {document.id} · {document.type} · {document.pages}{" "}
            {document.pages === 1 ? "page" : "pages"}
          </p>
        </div>
      </header>
      <section className="card" aria-labelledby="open-document-title">
        <div className="section-head">
          <h2 id="open-document-title">Document excerpt</h2>
        </div>
        <div className="px-4 pb-4">
          <div className="document-excerpt">
            <span className="micro-label">
              {document.sample ? "SAMPLE EXCERPT" : "SOURCE TEXT"}
            </span>
            <p>{document.text}</p>
          </div>
        </div>
      </section>
      {locations}
      <section className="card" aria-labelledby="open-document-extractions">
        <div className="section-head">
          <h2 id="open-document-extractions">AI extractions</h2>
        </div>
        <div className="review-list px-4 pb-4">
          {document.findings.length ? (
            document.findings.map((item) => (
              <FindingCard
                key={item.id}
                item={item}
                confirmed={confirmed.has(item.id)}
                reviewLabel="Confirm extraction"
                onConfirm={() => onConfirm(item.id)}
                onEvidence={onEvidence}
              />
            ))
          ) : (
            <p>No suggestions were extracted from this document.</p>
          )}
        </div>
      </section>
    </div>
  );
}

function TripBadge({ status }: { status: Trip["status"] }) {
  return (
    <Badge tone={status === "At risk" ? "soft" : status === "Completed" ? "green" : "blue"}>
      <span className="status-dot" />
      {status}
    </Badge>
  );
}

export function TripDetail({ trip }: { trip: Trip }) {
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <Link className="plans-back" to="/trips">
            <ArrowLeft size={14} /> All trips
          </Link>
          <h1>{trip.route}</h1>
          <p>{trip.id} · Mock dispatch feed</p>
        </div>
        <TripBadge status={trip.status} />
      </header>
      <section className="card" aria-labelledby="open-trip-title">
        <div className="section-head">
          <h2 id="open-trip-title">Trip activity</h2>
        </div>
        <dl className="grid grid-cols-2 gap-3 px-4 pb-4">
          {[
            ["Driver", trip.driver],
            ["Vehicle", trip.truck],
            ["Stops delivered", `${trip.delivered} of ${trip.total}`],
            ["Reported ETA", trip.eta],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-[var(--muted)]">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export function TripsPage({ trips }: { trips: Trip[] }) {
  const chart = trips.map((trip) => ({
    name: trip.route,
    delivered: trip.delivered,
    remaining: trip.total - trip.delivered,
  }));
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <h1>Live trips</h1>
          <p>Track in-progress routes and watch for delivery exceptions.</p>
        </div>
        <Badge tone="green">
          <span className="status-dot" />
          Mock dispatch feed
        </Badge>
      </header>
      <div className="metrics trip-metrics">
        {[
          {
            label: "In progress",
            count: trips.filter((trip) => trip.status !== "Completed").length,
            icon: Truck,
            tone: "teal",
          },
          {
            label: "Stops delivered",
            count: trips.reduce((count, trip) => count + trip.delivered, 0),
            icon: MapPin,
            tone: "blue",
          },
          {
            label: "Trips at risk",
            count: trips.filter((trip) => trip.status === "At risk").length,
            icon: ClipboardCheck,
            tone: "amber",
          },
        ].map(({ label, count, icon: Icon, tone }) => (
          <article className="card metric" key={label}>
            <div className="metric-top">
              <span className={`metric-icon metric-${tone}`}>
                <Icon size={15} />
              </span>
              <h2>{label}</h2>
            </div>
            <div className="metric-value">{count}</div>
          </article>
        ))}
      </div>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Stop completion</h2>
            <p>Delivered and remaining stops by trip</p>
          </div>
          <div className="chart-legend">
            <span>
              <i />
              Delivered
            </span>
            <span>
              <i />
              Remaining
            </span>
          </div>
        </div>
        <div
          className="trip-chart"
          aria-label="Stacked bar chart of stops delivered and remaining by trip"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chart}
              layout="vertical"
              margin={{ top: 3, right: 25, bottom: 0, left: 22 }}
              barSize={17}
            >
              <CartesianGrid horizontal={false} stroke="var(--line)" strokeDasharray="3 3" />
              <XAxis
                type="number"
                allowDecimals={false}
                tick={{ fontSize: 11, fill: "var(--muted)" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={102}
                tick={{ fontSize: 11, fill: "var(--muted)" }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: "var(--surface)" }}
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--line)",
                  borderRadius: 8,
                }}
              />
              <Bar name="Delivered" dataKey="delivered" stackId="stops" fill="var(--accent)" />
              <Bar
                name="Remaining"
                dataKey="remaining"
                stackId="stops"
                fill="var(--chart-muted)"
                radius={[0, 3, 3, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Trip activity</h2>
            <p>Latest simulated dispatch updates</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Trip</th>
                <th>Driver</th>
                <th>Vehicle</th>
                <th>Stops</th>
                <th>ETA</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {trips.map((trip) => (
                <tr key={trip.id}>
                  <td>
                    <div className="route-name">
                      <span className="table-route-icon teal">
                        <Truck size={15} />
                      </span>
                      <Link className="trip-detail-link" to={`/trips/${trip.id}`}>
                        <strong>{trip.route}</strong>
                        <span>{trip.id}</span>
                      </Link>
                    </div>
                  </td>
                  <td>{trip.driver}</td>
                  <td>{trip.truck}</td>
                  <td>
                    {trip.delivered}/{trip.total}
                  </td>
                  <td>{trip.eta}</td>
                  <td>
                    <TripBadge status={trip.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function SettingsPage({
  dark,
  onTheme,
  organizationSettings,
}: {
  dark: boolean;
  onTheme: (dark: boolean) => void;
  organizationSettings?: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-heading">
        <div>
          <h1>Settings</h1>
          <p>Manage the way your planning workspace looks and behaves.</p>
        </div>
      </header>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Appearance</h2>
            <p>Choose your preferred theme.</p>
          </div>
        </div>
        <div className="theme-options">
          <button aria-pressed={!dark} onClick={() => onTheme(false)}>
            <Sun size={18} />
            <div>
              <strong>Light</strong>
              <span>Bright surfaces and dark text</span>
            </div>
          </button>
          <button aria-pressed={dark} onClick={() => onTheme(true)}>
            <Moon size={18} />
            <div>
              <strong>Dark</strong>
              <span>Muted surfaces and light text</span>
            </div>
          </button>
        </div>
      </section>
      {organizationSettings ?? (
        <section className="card">
          <div className="section-head">
            <div>
              <h2>Integrations</h2>
              <p>This workspace is running in demo mode.</p>
            </div>
          </div>
          <div className="settings-row">
            <div>
              <strong>Optimization engine</strong>
              <p>Optimization requests return a simulated job and precomputed routes.</p>
            </div>
            <Badge>Mock</Badge>
          </div>
          <div className="settings-row">
            <div>
              <strong>Document assistant</strong>
              <p>Answers and extractions use sample data, not uploaded file content.</p>
            </div>
            <Badge>Mock</Badge>
          </div>
          <div className="settings-row">
            <div>
              <strong>User accounts</strong>
              <p>Authentication and organization management are not connected.</p>
            </div>
            <Badge>Not connected</Badge>
          </div>
        </section>
      )}
    </div>
  );
}
