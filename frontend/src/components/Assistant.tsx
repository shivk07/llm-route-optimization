import {
  ArrowUpRight,
  Bot,
  ClipboardList,
  FileText,
  ListChecks,
  LoaderCircle,
  MessageSquare,
  PanelRightClose,
  Send,
  Truck,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  proposeFinding,
  streamAssistant,
  type AssistantAction,
  type AssistantCard,
  type AssistantContext,
} from "../api/assistant";
import type { Evidence, Finding, OptimizationProfile } from "../api/types";
import { features } from "../config/features";
import {
  ConfirmationCard,
  FindingCard,
  RoutePreview,
  SourceLink,
  type ExecuteAction,
} from "./assistant/ReplyCards";
import { Badge, Button } from "./ui/primitives";
import { stepLabels } from "./plan/planFlow";

interface Turn {
  id: string;
  question: string;
  text: string;
  tool?: string;
  evidence?: Evidence;
  confidence?: number;
  cards: AssistantCard[];
  failed?: boolean;
}

function contextDisplay(context: AssistantContext) {
  switch (context.kind) {
    case "plan":
      return { icon: ClipboardList, id: context.plan.id, name: context.plan.name, type: "Plan" };
    case "document":
      return {
        icon: FileText,
        id: context.document.id,
        name: context.document.name,
        type: "Document",
      };
    case "trip":
      return { icon: Truck, id: context.trip.id, name: context.trip.route, type: "Live trip" };
    case "workspace":
      return { icon: ClipboardList, name: context.label, type: "Workspace" };
  }
}

function suggestedPrompts(context: AssistantContext) {
  if (context.kind === "plan") {
    return [
      "Why is this stop a hard constraint?",
      "What if we prioritize emissions?",
      "Explain the cheapest option",
      ...(context.editable ? ["Run optimization"] : []),
    ];
  }
  if (context.kind === "document")
    return ["Summarize this document", "What constraints were extracted?"];
  if (context.kind === "trip")
    return [
      "How many stops are left?",
      "What’s the latest trip status?",
      ...(features.liveRerouting && context.trip.status !== "Completed"
        ? ["Road closed near the next stop"]
        : []),
    ];
  if (features.liveRerouting && context.label === "Live trips")
    return ["Road closed near the next stop"];
  return ["What can you help with?"];
}

export function Assistant({
  context,
  profiles,
  open,
  confirmed,
  rejected,
  actionBlocker,
  onAction,
  onEvidence,
  onClose,
}: {
  context: AssistantContext;
  profiles: OptimizationProfile[];
  open: boolean;
  confirmed: Set<string>;
  rejected: Set<string>;
  actionBlocker: (action: AssistantAction) => string;
  onAction: ExecuteAction;
  onEvidence: (source: Evidence) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"insights" | "chat">("chat");
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<Turn[]>([]);
  const [responding, setResponding] = useState(false);
  const stream = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const follow = useRef(true);

  useEffect(() => () => stream.current?.abort(), []);
  useEffect(() => {
    if (open && tab === "chat" && body.current && follow.current) {
      body.current.scrollTop = body.current.scrollHeight;
    }
  }, [history, open, tab]);

  function openChat() {
    follow.current = true;
    setTab("chat");
  }

  async function send(prompt: string) {
    const message = prompt.trim();
    if (!message || stream.current) return;
    const controller = new AbortController();
    stream.current = controller;
    const id = crypto.randomUUID();
    const updateTurn = (update: (turn: Turn) => Turn) =>
      setHistory((items) => items.map((turn) => (turn.id === id ? update(turn) : turn)));
    openChat();
    setQuestion("");
    setResponding(true);
    setHistory((items) => [...items, { id, question: message, text: "", cards: [] }]);
    try {
      for await (const event of streamAssistant(message, context, profiles, controller.signal)) {
        if (controller.signal.aborted) break;
        updateTurn((turn) => {
          switch (event.type) {
            case "tool":
              return { ...turn, tool: event.label };
            case "text":
              return { ...turn, tool: undefined, text: turn.text + event.chunk };
            case "source":
              return { ...turn, evidence: event.source, confidence: event.confidence };
            case "card":
              return { ...turn, cards: [...turn.cards, event.card] };
          }
        });
      }
    } catch {
      if (!controller.signal.aborted)
        updateTurn((turn) => ({ ...turn, tool: undefined, failed: true }));
    } finally {
      stream.current = null;
      if (!controller.signal.aborted) setResponding(false);
    }
  }

  function requestReview(finding: Finding) {
    const proposal = proposeFinding(context, finding);
    if (!proposal) return;
    openChat();
    setHistory((items) => [
      ...items,
      {
        id: crypto.randomUUID(),
        question: `Review ${finding.title.toLowerCase()}`,
        text: "Check the source before confirming this review.",
        cards: [
          { kind: "constraint", finding },
          { kind: "confirmation", proposal },
        ],
      },
    ]);
  }

  const current = contextDisplay(context);
  const ContextIcon = current.icon;
  const summary = context.kind === "plan" ? context.plan.summary : undefined;
  const findings =
    context.kind === "plan"
      ? context.findings
      : context.kind === "document"
        ? context.document.findings
        : [];
  const reviewCount = findings.filter(({ id }) => !confirmed.has(id) && !rejected.has(id)).length;
  const submittedReply = history.at(-1);

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(question);
  }

  return (
    <aside
      className="assistant"
      id="planning-assistant"
      aria-label="Planning assistant"
      hidden={!open}
    >
      <header className="assistant-head">
        <span className="assistant-avatar">
          <Bot size={20} aria-hidden="true" />
        </span>
        <div>
          <h2>Assistant</h2>
          <p>Route planning copilot</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Collapse assistant"
          title="Collapse assistant"
          onClick={onClose}
        >
          <PanelRightClose size={17} aria-hidden="true" />
        </Button>
      </header>
      <div className="assistant-tabs" role="group" aria-label="Assistant view">
        <button type="button" aria-pressed={tab === "chat"} onClick={openChat}>
          <MessageSquare size={14} aria-hidden="true" /> Chat
        </button>
        <button type="button" aria-pressed={tab === "insights"} onClick={() => setTab("insights")}>
          <ListChecks size={15} aria-hidden="true" /> Insights
        </button>
      </div>
      <div
        className="assistant-scope"
        aria-label={`Current context: ${current.type}, ${current.name}`}
      >
        <ContextIcon size={15} aria-hidden="true" />
        <div>
          <div className="assistant-scope-label">
            {current.type}
            {current.id && ` · ${current.id}`}
          </div>
          <strong title={current.name}>{current.name}</strong>
          {context.kind === "plan" && context.step && (
            <small title={context.document?.name}>
              {stepLabels[context.step]} step{context.document ? ` · ${context.document.name}` : ""}
            </small>
          )}
        </div>
      </div>
      <div
        className="assistant-body"
        ref={body}
        onScroll={(event) => {
          const area = event.currentTarget;
          if (tab === "chat")
            follow.current = area.scrollHeight - area.scrollTop - area.clientHeight < 48;
        }}
      >
        {tab === "insights" && (
          <>
            {summary && (
              <article className="ai-summary">
                <div className="summary-head">
                  <span className="summary-icon">
                    <ListChecks size={16} aria-hidden="true" />
                  </span>
                  <h3>Plan summary</h3>
                </div>
                <p>{summary.text}</p>
                <div className="summary-meta">
                  <SourceLink source={summary.source} onClick={onEvidence} />
                  <span className="confidence">{summary.confidence}% confidence</span>
                </div>
              </article>
            )}
            {findings.length > 0 ? (
              <>
                <div className="review-head">
                  <h3>Constraint review</h3>
                  <Badge tone={reviewCount ? "soft" : "green"}>{reviewCount} to review</Badge>
                </div>
                <div className="review-list">
                  {findings.map((item) => {
                    const proposal = proposeFinding(context, item);
                    return (
                      <FindingCard
                        key={item.id}
                        item={item}
                        confirmed={confirmed.has(item.id)}
                        rejected={rejected.has(item.id)}
                        reviewLabel="Review"
                        onConfirm={
                          proposal && !actionBlocker(proposal.action)
                            ? () => requestReview(item)
                            : undefined
                        }
                        onEvidence={onEvidence}
                      />
                    );
                  })}
                </div>
              </>
            ) : (
              !summary && (
                <div className="assistant-empty">
                  <strong>No suggestions to review</strong>
                  <p>Use Chat to ask about the current view.</p>
                </div>
              )
            )}
          </>
        )}
        <div hidden={tab !== "chat"}>
          {!history.length && (
            <div className="assistant-empty assistant-start">
              <span className="assistant-start-icon">
                <MessageSquare size={18} aria-hidden="true" />
              </span>
              <strong>
                {context.kind === "workspace"
                  ? "Ask about your workspace"
                  : `Ask about this ${context.kind}`}
              </strong>
              <p>
                {context.kind === "workspace"
                  ? "Open a record for answers grounded in its data."
                  : "Explore the record and check the sources behind each answer."}
              </p>
              <div className="assistant-suggestions" aria-label="Suggested prompts">
                {suggestedPrompts(context).map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="chat-suggestion"
                    onClick={() => {
                      void send(prompt);
                      input.current?.focus();
                    }}
                  >
                    {prompt} <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
          {history.map((turn) => (
            <div key={turn.id} className="chat-entry">
              <p className="chat-user">
                <span className="sr-only">You: </span>
                {turn.question}
              </p>
              {turn.tool && (
                <p className="assistant-tool" role="status">
                  <LoaderCircle size={12} className="assistant-spinner" aria-hidden="true" />
                  {turn.tool}
                </p>
              )}
              {turn.text && (
                <article className="chat-answer">
                  <div className="summary-head">
                    <Bot size={15} aria-hidden="true" />
                    <h3>Assistant</h3>
                  </div>
                  <p>{turn.text}</p>
                  {turn.evidence && (
                    <div className="summary-meta">
                      <SourceLink source={turn.evidence} onClick={onEvidence} />
                      {turn.confidence !== undefined && (
                        <span className="confidence">{turn.confidence}% confidence</span>
                      )}
                    </div>
                  )}
                </article>
              )}
              {turn.cards.map((card, index) => {
                const key = `${card.kind}-${index}`;
                if (card.kind === "constraint")
                  return (
                    <FindingCard
                      key={key}
                      item={card.finding}
                      confirmed={confirmed.has(card.finding.id)}
                      rejected={rejected.has(card.finding.id)}
                      onEvidence={onEvidence}
                    />
                  );
                if (card.kind === "comparison")
                  return <RoutePreview key={key} card={card} onEvidence={onEvidence} />;
                return (
                  <ConfirmationCard
                    key={key}
                    proposal={card.proposal}
                    blocked={actionBlocker(card.proposal.action)}
                    onAction={onAction}
                  />
                );
              })}
              {turn.failed && (
                <p className="form-error" role="alert">
                  Could not finish the response. Please try again.
                </p>
              )}
            </div>
          ))}
          <span className="sr-only" role="status">
            {!responding && submittedReply && !submittedReply.failed
              ? "Assistant reply ready."
              : ""}
          </span>
        </div>
      </div>
      <footer className="assistant-footer">
        <form onSubmit={submit} className="compose">
          <input
            ref={input}
            aria-label="Ask the assistant"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={1000}
            placeholder={
              context.kind === "workspace"
                ? "Ask a planning question…"
                : `Ask about this ${context.kind}…`
            }
          />
          <Button
            size="icon"
            type="submit"
            aria-label="Send message"
            disabled={!question.trim() || responding}
          >
            <Send size={15} aria-hidden="true" />
          </Button>
        </form>
        <p>Demo assistant · Changes require confirmation</p>
      </footer>
    </aside>
  );
}
