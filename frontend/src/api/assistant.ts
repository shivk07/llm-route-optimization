import { features } from "../config/features";
import { reportedClosure } from "./rerouting";
import {
  type Evidence,
  type Finding,
  type OptimizationProfile,
  type Plan,
  type Priorities,
  type RouteMetrics,
  type ShippingDocument,
  type Trip,
  type WorkspaceDocument,
} from "./types";
import { getRouteComparison } from "./workspace";

export type AssistantContext =
  | {
      kind: "plan";
      plan: Plan;
      editable: boolean;
      findings: Finding[];
      priorities: Priorities;
      document?: WorkspaceDocument;
      routeId?: string;
      step?: import("../components/plan/planFlow").PlanStep;
    }
  | { kind: "document"; document: ShippingDocument }
  | { kind: "trip"; trip: Trip }
  | { kind: "workspace"; label: string };

export type AssistantAction =
  | { kind: "confirm-finding"; target: "plan" | "document"; id: string; findingId: string }
  | { kind: "preview-blockage"; location: string; tripId?: string }
  | { kind: "optimize"; id: string; runId?: string; priorities: Priorities };

export interface ActionProposal {
  action: AssistantAction;
  title: string;
  detail: string;
}

type ComparisonValues = Pick<RouteMetrics, "totalCost" | "co2Kg" | "latePenaltyRisk">;
export type AssistantCard =
  | { kind: "constraint"; finding: Finding }
  | { kind: "confirmation"; proposal: ActionProposal }
  | {
      kind: "comparison";
      route: string;
      option: string;
      before: ComparisonValues;
      after: ComparisonValues;
      source: Evidence;
    };

type AssistantEvent =
  | { type: "tool"; label: string }
  | { type: "text"; chunk: string }
  | { type: "source"; source: Evidence; confidence?: number }
  | { type: "card"; card: AssistantCard };

interface Reply {
  text: string;
  source?: Evidence;
  confidence?: number;
  cards?: AssistantCard[];
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const confirms = /^(?:(?:please|can you)\s+)*(?:confirm|accept|mark .+ as reviewed)\b/i;
const optimizes =
  /^(?:(?:please|can you)\s+)*(?:(?:run|start|rerun|re-run)\b.*\boptimi[sz]\w*|(?:re-?)?optimi[sz]e)\b/i;

export function proposeFinding(
  context: AssistantContext,
  finding: Finding,
): ActionProposal | undefined {
  if (context.kind === "plan" && context.editable) {
    return {
      action: {
        kind: "confirm-finding",
        target: "plan",
        id: context.plan.id,
        findingId: finding.id,
      },
      title: `Accept ${finding.title.toLowerCase()}?`,
      detail: `Mark this constraint as accepted for ${context.plan.id}. Its rule and priority will not change.`,
    };
  }
  if (context.kind === "document") {
    return {
      action: {
        kind: "confirm-finding",
        target: "document",
        id: context.document.id,
        findingId: finding.id,
      },
      title: `Confirm ${finding.title.toLowerCase()}?`,
      detail: `Mark this extraction as reviewed in ${context.document.id}. No plan constraints will change.`,
    };
  }
}

function pickFinding(prompt: string, findings: Finding[]) {
  return (
    findings.find(({ id, title }) =>
      [id, title.toLowerCase()].some((name) => prompt.includes(name)),
    ) ||
    (/\b(hard|dock|clearance|height)\b/.test(prompt) &&
      (findings.find((item) => item.category === "Physical" && item.severity === "Hard") ??
        findings.find((item) => item.severity === "Hard"))) ||
    (/\b(temperature|cold.chain|refrigeration)\b/.test(prompt) &&
      findings.find((item) => item.category === "Cargo")) ||
    (/\b(window|late|risk|slack|stop 4)\b/.test(prompt) &&
      findings.find((item) => item.category === "Time"))
  );
}

function findingReply(context: AssistantContext, finding: Finding, confirm: boolean): Reply {
  const proposal = confirm ? proposeFinding(context, finding) : undefined;
  const classification =
    finding.severity === "Hard"
      ? "A hard constraint must be satisfied by any feasible route."
      : "A soft constraint can be missed, but the optimizer weighs the resulting trade-off.";
  return {
    text: confirm
      ? proposal
        ? "Review the source and confirm below if it matches the rule you want to accept."
        : "This view is read-only. No review status was changed."
      : `${finding.title} is marked ${finding.severity.toLowerCase()}. ${classification} ${finding.text}`,
    cards: [
      { kind: "constraint", finding },
      ...(proposal ? [{ kind: "confirmation" as const, proposal }] : []),
    ],
  };
}

async function previewRoutes(
  context: Extract<AssistantContext, { kind: "plan" }>,
  prompt: string,
  emissions: boolean,
): Promise<Reply> {
  const { plan } = context;
  const route =
    plan.routes.find(({ id, name }) =>
      [id, name].some((label) => prompt.includes(label.toLowerCase())),
    ) ??
    plan.routes.find(({ id }) => id === context.routeId) ??
    plan.routes.find(({ stops }) => stops.some((stop) => stop.atRisk)) ??
    plan.routes[0];
  const before = plan.result?.routes.find(({ routeId }) => routeId === route?.id);
  if (!route || !before) {
    return { text: "This plan has no route results to compare yet. Run an optimization first." };
  }
  const comparison = await getRouteComparison(plan, route.id);
  const picks = comparison.profiles.flatMap((profile) => {
    const candidate = comparison.candidates.find(({ id }) => id === profile.candidateId);
    return candidate ? [{ profile, candidate }] : [];
  });
  const pick = emissions
    ? picks.find(({ profile }) => profile.id === "emissions")
    : picks.sort((a, b) => a.candidate.metrics.totalCost - b.candidate.metrics.totalCost)[0];
  if (!pick) return { text: "There is no matching candidate for this route." };
  const { candidate, profile } = pick;
  return {
    text: emissions
      ? `The ${profile.name} candidate for ${route.name} models lower CO₂. These are estimates, and the plan hasn't changed.`
      : `${profile.name} has the lowest estimated total cost among the profile picks for ${route.name}. Compare the penalty risk before choosing it.`,
    cards: [
      {
        kind: "comparison",
        route: route.name,
        option: profile.name,
        before,
        after: candidate.metrics,
        source: {
          label: `${comparison.runId} · ${candidate.id}`,
          runId: comparison.runId,
          excerpt: candidate.rationale,
        },
      },
    ],
  };
}

export async function* streamAssistant(
  question: string,
  context: AssistantContext,
  profiles: OptimizationProfile[],
  signal?: AbortSignal,
): AsyncGenerator<AssistantEvent> {
  const prompt = question.trim().toLowerCase();
  const wantsConfirm = confirms.test(prompt);
  const wantsOptimize = optimizes.test(prompt);
  const emissions = /\b(emissions|co2|co₂|carbon)\b/.test(prompt);
  let reply: Reply;
  const closure = features.liveRerouting ? reportedClosure(question) : undefined;

  if (closure) {
    yield { type: "tool", label: "Preparing blockage review…" };
    reply = {
      text: "Review the marked area on the Live trips map before calculating a demo bypass. Confirming below opens the report; it won’t change any trip.",
      cards: [
        {
          kind: "confirmation",
          proposal: {
            action: {
              kind: "preview-blockage",
              location: closure,
              tripId: context.kind === "trip" ? context.trip.id : undefined,
            },
            title: `Review blockage near ${closure}?`,
            detail:
              "The map uses a sample location estimate. Adjust it if needed, then preview the reroute.",
          },
        },
      ],
    };
  } else if (context.kind === "plan") {
    const { plan, document } = context;
    if (wantsOptimize) {
      yield { type: "tool", label: "Checking plan readiness…" };
      if (!context.editable) {
        reply = { text: "Open an editable plan to request optimization. No job was started." };
      } else {
        const profile = profiles.find(
          ({ id, name }) =>
            (emissions && id === "emissions") || prompt.includes(name.toLowerCase()),
        );
        const priorities = profile?.priorities ?? context.priorities;
        reply = {
          text: "I can request a new demo optimization with the reviewed constraints. It will not send anything to a carrier.",
          cards: [
            {
              kind: "confirmation",
              proposal: {
                action: { kind: "optimize", id: plan.id, runId: plan.result?.id, priorities },
                title: "Run optimization?",
                detail: `Run ${plan.id} with ${profile ? `the ${profile.name} weights` : "the current priority weights"}. A completed run replaces the current plan result.`,
              },
            },
          ],
        };
      }
    } else if (
      context.step &&
      /\b(?:this|current|which|what) step\b|\bwhat should i do next\b/.test(prompt)
    ) {
      reply = {
        text: {
          document:
            "You’re on Document. Read the shipping document and check its linked excerpts before continuing to Constraints.",
          constraints:
            "You’re on Constraints. Resolve open conflicts and clear the items that need review before optimizing.",
          optimize:
            "You’re on Optimize. Set the priority weights, run the optimizer, and check the resulting routes and arrival times.",
          compare:
            "You’re on Compare. Review the trade-offs and select a table row or chart point to carry that option into Dispatch.",
          dispatch:
            "You’re on Dispatch. Check the selected route and the carrier tender, or print the driver sheet.",
        }[context.step],
      };
    } else if (emissions || /\b(cheapest|lowest cost|least expensive|compare)\b/.test(prompt)) {
      yield { type: "tool", label: "Comparing route candidates…" };
      reply = await previewRoutes(context, prompt, emissions);
    } else {
      const aboutDocument = /\b(document|excerpt|bill of lading|manifest)\b/.test(prompt);
      const documentFindings = context.findings.filter(
        (item) => item.source.documentId === document?.id,
      );
      const available = aboutDocument && document ? documentFindings : context.findings;
      const finding =
        pickFinding(prompt, available) ||
        (wantsConfirm && available.length === 1 ? available[0] : undefined) ||
        (!wantsConfirm && aboutDocument && document ? available[0] : undefined);
      yield { type: "tool", label: finding || document ? "Reading document…" : "Reading plan…" };
      if (finding) reply = findingReply(context, finding, wantsConfirm);
      else if (wantsConfirm)
        reply = {
          text: "Which constraint would you like to confirm? Use its name as shown in Constraints.",
        };
      else if (aboutDocument && document) {
        const excerpt = document.sections[0]?.passages[0]?.text;
        reply = {
          text: `${document.name} has ${document.sections.length} sections and no linked constraints in this view.`,
          source: excerpt ? { label: document.id, documentId: document.id, excerpt } : undefined,
        };
      } else {
        reply = plan.summary ?? {
          text: `${plan.name} is ${plan.status.toLowerCase()} and has no optimization result yet.`,
        };
      }
    }
  } else if (context.kind === "document") {
    const { document } = context;
    yield { type: "tool", label: "Reading document…" };
    const finding = pickFinding(prompt, document.findings) || document.findings[0];
    reply = finding
      ? findingReply(context, finding, wantsConfirm)
      : {
          text: `There are no extracted constraints for ${document.name}. Here’s what the available excerpt says: ${document.text}`,
          source: { label: document.id, documentId: document.id, excerpt: document.text },
        };
  } else if (context.kind === "trip") {
    const { trip } = context;
    yield { type: "tool", label: "Checking trip feed…" };
    const excerpt = `${trip.route} · ${trip.delivered}/${trip.total} delivered · ${trip.eta} ETA · ${trip.status}`;
    reply = {
      text: `${trip.route} is ${trip.status.toLowerCase()}. ${trip.delivered} of ${trip.total} stops are delivered, with ${trip.total - trip.delivered} remaining. The feed lists ${trip.eta} as the ETA for ${trip.truck}.${trip.status === "At risk" ? " The feed flags a risk but doesn't specify the cause." : ""}`,
      source: { label: `${trip.id} · Mock dispatch feed`, excerpt },
    };
  } else {
    reply = {
      text: "Open a plan, document, or live trip so I can answer using that record’s data.",
    };
  }

  await pause(260);
  signal?.throwIfAborted();
  const chunks = reply.text.match(/(?:\S+\s*){1,3}/g) ?? [];
  for (const chunk of chunks) {
    signal?.throwIfAborted();
    yield { type: "text", chunk };
    await pause(38);
  }
  signal?.throwIfAborted();
  if (reply.source) yield { type: "source", source: reply.source, confidence: reply.confidence };
  for (const card of reply.cards ?? []) yield { type: "card", card };
}
