import {
  Activity,
  Bell,
  Building2,
  ChevronDown,
  KeyRound,
  MessageSquarePlus,
  Plug,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Finding } from "../../api/types";
import { Badge, Button, Dialog, Menu, MenuItem, MenuSeparator } from "../ui/primitives";

const modelVersion = "0.4.0-demo";
const rawStatus = import.meta.env.VITE_DEMO_MODEL_STATUS;
const modelStatus = rawStatus === "Online" || rawStatus === "Offline" ? rawStatus : "Fallback";

export function ModelStatusPopover() {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (
        details.current?.open &&
        event.target instanceof Node &&
        !details.current.contains(event.target)
      )
        details.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  return (
    <details
      className="model-popover"
      ref={details}
      onKeyDown={(event) => {
        if (event.key === "Escape" && details.current?.open) {
          event.stopPropagation();
          details.current.open = false;
          details.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary className="model-badge" data-model-status={modelStatus}>
        <span className="status-dot" />
        <span>
          Wayline AI <small>v{modelVersion}</small>
        </span>
        <span className="model-status-label">{modelStatus}</span>
        <ChevronDown size={12} />
      </summary>
      <section className="feature-popover" aria-label="Model status details">
        <div className="feature-kicker">
          <Activity size={18} />
          <div>
            <h2>Wayline AI</h2>
            <p>Simulated model health</p>
          </div>
          <Badge
            tone={modelStatus === "Online" ? "green" : modelStatus === "Offline" ? "hard" : "soft"}
          >
            {modelStatus}
          </Badge>
        </div>
        <dl>
          {[
            ["Version", modelVersion],
            ["Last updated", "May 19, 2026 · 9:15 AM ET"],
            ["Response time", modelStatus === "Offline" ? "Unavailable" : "420 ms · sample"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p>No live model is connected. This badge previews how model status will appear.</p>
      </section>
    </details>
  );
}

export function CorrectionFeedback({ item }: { item: Finding }) {
  const client = useQueryClient();
  const key = ["demo-extraction-feedback", item.source.documentId ?? item.source.label, item.id];
  const { data: saved } = useQuery<{ text: string; savedAt: string } | null>({
    queryKey: key,
    queryFn: skipToken,
    initialData: null,
    gcTime: Infinity,
  });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  return (
    <div className="correction-feedback">
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) setText(saved?.text ?? "");
          setOpen(next);
        }}
        title="Suggest correction"
        description="Save feedback for this extraction in the demo session. This will not edit the document or its constraints."
        trigger={
          <Button type="button" variant="ghost" size="sm">
            <MessageSquarePlus size={14} />
            {saved ? "View or edit feedback" : "Suggest correction"}
          </Button>
        }
      >
        <div className="document-excerpt">
          <span className="micro-label">{item.title}</span>
          <p>{item.text}</p>
        </div>
        <form
          className="feature-form correction-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim()) return;
            client.setQueryData(key, { text: text.trim(), savedAt: new Date().toISOString() });
            setOpen(false);
          }}
        >
          <label>
            Suggested correction{" "}
            <textarea
              required
              maxLength={1200}
              rows={4}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="What should this extraction say instead?"
            />
          </label>
          <div className="dialog-actions">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!text.trim()}>
              Save feedback
            </Button>
          </div>
        </form>
      </Dialog>
      {saved && <span role="status">Feedback saved</span>}
    </div>
  );
}

export const organizations = ["Alder Freight", "Juniper Ridge Transport"] as const;
export type Organization = (typeof organizations)[number];

export function OrganizationControls({
  organization,
  onOrganization,
  onSettings,
}: {
  organization: Organization;
  onOrganization: (name: Organization) => void;
  onSettings: () => void;
}) {
  return (
    <>
      <Menu
        label="Preview organizations"
        trigger={
          <Button
            size="sm"
            variant="outline"
            className="feature-org-trigger"
            aria-label={`Switch organization: ${organization}`}
          >
            <Building2 size={15} />
            <span>{organization}</span>
            <ChevronDown size={12} />
          </Button>
        }
      >
        {organizations.map((name) => (
          <MenuItem
            key={name}
            checked={name === organization}
            onSelect={() => onOrganization(name)}
          >
            <Building2 size={14} />
            {name}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem disabled>Demo · shared sample data</MenuItem>
      </Menu>
      <Menu
        label="Demo user"
        trigger={
          <button className="user-trigger" aria-label="User menu">
            <span>RV</span>
            <ChevronDown size={13} />
          </button>
        }
      >
        <MenuItem disabled>
          <UserRound size={15} /> Riley Vale · Planner
        </MenuItem>
        <MenuItem onSelect={onSettings}>
          <Settings size={15} /> Workspace settings
        </MenuItem>
      </Menu>
    </>
  );
}

export function OrganizationSettings({ organization }: { organization: Organization }) {
  const sections = [
    {
      title: "Team",
      icon: Users,
      text: "Invite teammates and manage workspace roles.",
      rows: [
        ["Riley Vale", "Planner · demo user"],
        ["Invitations and permissions", "Not available in the preview"],
      ],
    },
    {
      title: "Integrations",
      icon: Plug,
      text: "Connect carriers, dispatch feeds, and document sources.",
      rows: [
        ["Carrier tendering", "Simulated"],
        ["Dispatch and EDI connections", "Not connected"],
      ],
    },
    {
      title: "Notifications",
      icon: Bell,
      text: "Choose how to hear about trip exceptions and document reviews.",
      rows: [
        ["Trip alerts", "In-app preview only"],
        ["Email delivery", "Not connected"],
      ],
    },
    {
      title: "API keys",
      icon: KeyRound,
      text: "Manage workspace credentials for approved clients.",
      rows: [
        ["Workspace keys", "No keys issued"],
        ["Key creation and rotation", "Not available in the preview"],
      ],
    },
  ];
  return (
    <section className="org-settings" aria-label={`Settings for ${organization}`}>
      <div className="org-settings-heading">
        <ShieldCheck size={16} />
        <div>
          <h2>{organization}</h2>
          <p>Organization preview · sample data is shared between demo organizations.</p>
        </div>
      </div>
      <div className="org-settings-grid">
        {sections.map(({ title, icon: Icon, text, rows }) => (
          <article className="card org-setting" key={title}>
            <header className="feature-kicker">
              <Icon size={19} />
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
              <Badge>Coming soon</Badge>
            </header>
            <dl>
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}
