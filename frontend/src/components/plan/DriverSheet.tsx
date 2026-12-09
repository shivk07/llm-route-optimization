import { FileText, Printer } from "lucide-react";
import type { CarrierDispatch, DispatchPayload } from "../../api/types";
import { Button, Dialog } from "../ui/primitives";

export function DriverSheet({
  packet,
  receipt,
  planName,
  onClose,
}: {
  packet: DispatchPayload;
  receipt?: CarrierDispatch;
  planName: string;
  onClose: () => void;
}) {
  const date = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(packet.serviceDate));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Driver sheet preview"
      description="Print the driver sheet or save it as a PDF from your browser."
      className="driver-sheet-dialog"
    >
      <article className="driver-sheet-paper" aria-label="Printable driver sheet">
        <header className="driver-sheet-head">
          <div>
            <div className="driver-sheet-kicker">
              <FileText size={15} /> DRIVER SHEET
            </div>
            <h2>{packet.route.name}</h2>
            <p>
              {planName} · {packet.planId} / {packet.route.id}
            </p>
          </div>
          <div className="driver-sheet-reference">
            <strong>{receipt?.confirmationNumber ?? "Not sent"}</strong>
            <span>{receipt ? "Carrier confirmation" : "Dispatch preview"}</span>
          </div>
        </header>
        <dl className="driver-sheet-fields">
          <div>
            <dt>Carrier</dt>
            <dd>{packet.carrier}</dd>
          </div>
          <div>
            <dt>Service date</dt>
            <dd>{date}</dd>
          </div>
          <div>
            <dt>Assigned vehicle</dt>
            <dd>{packet.route.vehicle}</dd>
          </div>
          <div>
            <dt>Departure</dt>
            <dd>{packet.route.departure} ET</dd>
          </div>
        </dl>
        <section className="driver-sheet-equipment">
          <h3>Equipment requirements</h3>
          <ul>
            {packet.route.equipmentRequirements.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
        <section className="driver-sheet-stops">
          <h3>
            Stop sequence <span>{packet.route.stops.length} stops · All times Eastern</span>
          </h3>
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Stop / address</th>
                <th scope="col">Time window</th>
                <th scope="col">Special instructions</th>
              </tr>
            </thead>
            <tbody>
              {packet.route.stops.map((stop) => (
                <tr key={stop.stopId}>
                  <td>{stop.sequence}</td>
                  <td>
                    <strong>{stop.name}</strong>
                    <span>{stop.address}</span>
                  </td>
                  <td>{stop.timeWindow}</td>
                  <td>
                    {stop.instructions.map((note) => (
                      <span key={note}>{note}</span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <footer>Wayline · Demo driver sheet · {packet.runId}</footer>
      </article>
      <div className="dialog-actions driver-print-actions">
        <Button variant="outline" onClick={onClose}>
          Close preview
        </Button>
        <Button onClick={() => window.print()}>
          <Printer size={16} />
          Print
        </Button>
      </div>
    </Dialog>
  );
}
