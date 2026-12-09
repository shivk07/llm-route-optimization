import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, FileText, MapPin, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import {
  intakeStages,
  sampleLocation,
  uploadAccept,
  uploadFormat,
  type IntakeEntry,
} from "../../api/documentIntake";
import type { ShippingDocument } from "../../api/types";
import { Badge, Button } from "../ui/primitives";
import { PreviewMap } from "./PreviewMap";

export type IntakeInput = { name: string; format: string };

export function UploadDropzone({
  onFiles,
  compact,
}: {
  onFiles: (files: IntakeInput[]) => void;
  compact?: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  function select(files: FileList) {
    const supported = Array.from(files).flatMap(({ name }) => {
      const format = uploadFormat(name);
      return format ? [{ name, format }] : [];
    });
    setError(
      supported.length === files.length
        ? ""
        : "Some files were skipped. Choose a PDF, image, email, spreadsheet or EDI file.",
    );
    if (supported.length) onFiles(supported);
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    select(event.dataTransfer.files);
  }
  return (
    <div
      className={compact ? "upload-compact" : "card upload-dropzone"}
      data-dragging={dragging}
      onDragOver={
        compact
          ? undefined
          : (event) => {
              event.preventDefault();
              setDragging(true);
            }
      }
      onDragLeave={() => setDragging(false)}
      onDrop={compact ? undefined : drop}
    >
      {!compact && (
        <>
          <span className="feature-icon">
            <Upload size={21} />
          </span>
          <div>
            <h2>Drop shipping documents here</h2>
            <p>
              PDF, image, email, spreadsheet or EDI · Demo extraction only; file content is not
              read.
            </p>
          </div>
        </>
      )}
      <Button
        type="button"
        size={compact ? "sm" : "default"}
        variant={compact ? "outline" : "default"}
        onClick={() => fileInput.current?.click()}
      >
        <Upload size={15} />
        {compact ? "Upload document" : "Choose files"}
      </Button>
      <input
        type="file"
        hidden
        multiple
        ref={fileInput}
        accept={uploadAccept}
        onChange={(event) => {
          if (event.target.files?.length) select(event.target.files);
          event.target.value = "";
        }}
      />
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function IntakeQueue({
  entries,
  onOpen,
  compact,
  busy,
}: {
  entries: IntakeEntry[];
  onOpen?: (entry: IntakeEntry) => void;
  compact?: boolean;
  busy?: boolean;
}) {
  if (compact && !entries.length) return null;
  return (
    <section
      className={compact ? "intake-queue intake-queue-compact" : "card intake-queue"}
      aria-label="Upload queue"
    >
      {!compact && (
        <header className="section-head">
          <div>
            <h2>Upload queue</h2>
            <p>
              Open a ready extraction to review it in a plan. Unassigned files open in a new draft.
            </p>
          </div>
          <Badge>{entries.length}</Badge>
        </header>
      )}
      {entries.length ? (
        <ul>
          {entries.map((entry) => (
            <li key={entry.id}>
              <span className="feature-icon">
                <FileText size={15} />
              </span>
              <div className="intake-name" title={entry.name}>
                <strong>{entry.name}</strong>
                <span>{entry.format} · Demo file</span>
              </div>
              <div className="intake-progress" role="status">
                <Badge
                  tone={
                    entry.stage === "Ready for review"
                      ? "green"
                      : entry.stage === "Failed"
                        ? "hard"
                        : "blue"
                  }
                >
                  {entry.stage}
                </Badge>
                {entry.stage !== "Failed" && entry.stage !== "Ready for review" && (
                  <progress
                    aria-label={`Processing ${entry.name}`}
                    max={intakeStages.length}
                    value={intakeStages.indexOf(entry.stage) + 1}
                  />
                )}
              </div>
              {entry.document && onOpen && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => onOpen(entry)}
                >
                  Open in plan <ArrowUpRight size={14} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="intake-empty">
          Files you add will appear here as they move through the demo extraction.
        </p>
      )}
    </section>
  );
}

export function NewLocations({ document }: { document: ShippingDocument }) {
  const client = useQueryClient();
  const key = ["demo-location-confirmation", document.id];
  const { data: confirmed } = useQuery<boolean>({
    queryKey: key,
    queryFn: skipToken,
    initialData: false,
    gcTime: Infinity,
  });
  return (
    <section className="card new-locations" aria-label="New locations">
      <div className="section-head">
        <div>
          <h2>New locations</h2>
          <p>Confirm the pin before using this address.</p>
        </div>
        <Badge tone={confirmed ? "green" : "soft"}>
          {confirmed ? "Confirmed" : "1 to confirm"}
        </Badge>
      </div>
      <PreviewMap
        focus={document.id}
        label="Extracted location, Lantern Spur Annex"
        pins={[
          {
            id: document.id,
            point: sampleLocation.point,
            label: sampleLocation.name,
            icon: <MapPin size={15} />,
          },
        ]}
      />
      <div className="new-location-details">
        <div>
          <strong>{sampleLocation.name}</strong>
          <p>{sampleLocation.address} · Sample address</p>
        </div>
        <Button
          size="sm"
          variant={confirmed ? "outline" : "default"}
          disabled={confirmed}
          onClick={() => client.setQueryData(key, true)}
        >
          <Check size={14} />
          {confirmed ? "Location confirmed" : "Confirm location"}
        </Button>
      </div>
    </section>
  );
}
