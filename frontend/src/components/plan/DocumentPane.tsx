import { ArrowUpRight, ChevronDown, FileText, Highlighter } from "lucide-react";
import type { CSSProperties, ReactNode, Ref } from "react";
import type { PlanWorkspaceData, ShippingDocument } from "../../api/types";
import { features } from "../../config/features";
import { CorrectionFeedback } from "../features/WorkspacePreviews";
import { Badge, Button, Menu, MenuItem } from "../ui/primitives";

function DocumentSwitcher({
  documents,
  id,
  onDocument,
}: {
  documents: PlanWorkspaceData["documents"];
  id: string;
  onDocument: (id: string) => void;
}) {
  if (documents.length < 2) return null;
  return (
    <div className="pw-document-tools">
      <Menu
        align="start"
        label="Shipping documents"
        trigger={
          <Button variant="outline" size="sm" className="pw-document-select">
            <FileText size={14} />
            <span>{documents.find((doc) => doc.id === id)?.name ?? "Choose document"}</span>
            <ChevronDown size={14} />
          </Button>
        }
      >
        {documents.map((item) => (
          <MenuItem key={item.id} checked={item.id === id} onSelect={() => onDocument(item.id)}>
            <FileText size={14} />
            {item.name}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

export function DocumentPane({
  data,
  documentId,
  activeId,
  onDocument,
  onLink,
  paneRef,
  showSwitcher = true,
}: {
  data: PlanWorkspaceData;
  documentId: string;
  activeId: string;
  onDocument: (id: string) => void;
  onLink: (id: string, scroll: boolean) => void;
  paneRef: Ref<HTMLElement>;
  showSwitcher?: boolean;
}) {
  const doc = data.documents.find((item) => item.id === documentId) ?? data.documents[0];
  const linkedCount = data.constraints.filter((item) => item.source.documentId === doc?.id).length;
  return (
    <section className="pw-pane pw-document" ref={paneRef} aria-labelledby="pw-document-title">
      <header className="pw-pane-head">
        <span className="pw-pane-icon">
          <FileText size={17} />
        </span>
        <div>
          <h2 id="pw-document-title">Document</h2>
          <p>Source evidence</p>
        </div>
        <Badge>{data.documents.length}</Badge>
      </header>
      {doc ? (
        <>
          {showSwitcher && (
            <DocumentSwitcher documents={data.documents} id={doc.id} onDocument={onDocument} />
          )}
          <div className="pw-scroll pw-document-scroll">
            <article className="pw-paper" key={doc.id}>
              <div className="pw-paper-head">
                <span className="micro-label">SHIPPING DOCUMENT</span>
                <h3>{doc.title}</h3>
                <p>
                  {doc.id} <span className="inline-dot" /> {doc.caption}
                </p>
              </div>
              {doc.sections.map((section) => (
                <section className="pw-paper-section" key={section.label}>
                  <header>
                    <h4>{section.label}</h4>
                    <span>p. {section.page}</span>
                  </header>
                  {section.passages.map((passage) => {
                    const item = data.constraints.find(({ id }) => id === passage.constraintId);
                    return (
                      <p key={passage.text}>
                        {item ? (
                          <button
                            type="button"
                            className={`pw-highlight pw-cat-${item.category.toLowerCase()}`}
                            style={
                              {
                                "--confidence-strength": `${Math.round(13 + (item.confidence - 75) * 0.65)}%`,
                              } as CSSProperties
                            }
                            aria-pressed={activeId === item.id}
                            title={`${item.category} · ${item.confidence}% confidence`}
                            data-highlight={item.id}
                            onMouseEnter={() => onLink(item.id, false)}
                            onFocus={() => onLink(item.id, false)}
                            onClick={() => onLink(item.id, true)}
                          >
                            {passage.text}
                          </button>
                        ) : (
                          passage.text
                        )}
                      </p>
                    );
                  })}
                </section>
              ))}
            </article>
          </div>
          <footer className="pw-pane-foot">
            <Highlighter size={14} />
            {linkedCount} {linkedCount === 1 ? "linked excerpt" : "linked excerpts"}
            <span className="pw-foot-end">AI extraction</span>
          </footer>
        </>
      ) : (
        <div className="empty-state">No shipping document attached.</div>
      )}
    </section>
  );
}

export function DocumentSidebar({
  data,
  id,
  record,
  onDocument,
  onExcerpt,
  tools,
}: {
  data: PlanWorkspaceData;
  id: string;
  record?: ShippingDocument;
  onDocument: (id: string) => void;
  onExcerpt: (id: string) => void;
  tools?: ReactNode;
}) {
  const document = data.documents.find((doc) => doc.id === id);
  const excerpts = data.constraints.filter(({ source }) => source.documentId === id);
  return (
    <aside className="card pw-document-sidebar" aria-label="Document details and excerpts">
      <header className="section-head">
        <h2>Document details</h2>
      </header>
      <DocumentSwitcher documents={data.documents} id={id} onDocument={onDocument} />
      {tools}
      {document ? (
        <>
          <dl className="pw-document-meta">
            {[
              ["Type", record?.type ?? document.title],
              ["Reference", document.id],
              [
                "Shipper",
                document.caption.startsWith("Alder Freight") ? "Alder Freight" : "Not listed",
              ],
              ["Received date", record?.date ?? "Not listed"],
              [
                "Page count",
                record?.pages ?? Math.max(1, ...document.sections.map(({ page }) => page)),
              ],
              ["Extraction status", <Badge tone="green">Extracted</Badge>],
            ].map(([label, value], index) => (
              <div key={index}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="pw-document-excerpts">
            <h3>
              Linked excerpts <Badge>{excerpts.length}</Badge>
            </h3>
            {excerpts.length ? (
              <ul>
                {excerpts.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`pw-cat-${item.category.toLowerCase()}`}
                      onClick={() => onExcerpt(item.id)}
                    >
                      <span className="pw-excerpt-mark" aria-hidden="true" />
                      <span>
                        <strong>{item.title}</strong>
                        <small>
                          {item.category} · {item.source.label}
                        </small>
                      </span>
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                    {features.modelStatus && <CorrectionFeedback item={item} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No requirements are linked to this document.</p>
            )}
          </div>
        </>
      ) : (
        <p className="empty-state">No document details available.</p>
      )}
    </aside>
  );
}
