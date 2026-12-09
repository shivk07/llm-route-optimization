import type { ConstraintReview, PlanWorkspaceData, WorkspaceConstraint } from "../../api/types";

export type ReviewState = Record<string, ConstraintReview>;

export function resolvedConstraint(item: WorkspaceConstraint, review?: ConstraintReview) {
  return {
    ...item,
    severity: item.locked ? item.severity : (review?.severity ?? item.severity),
    fields: review?.fields ?? item.fields,
    penalty: review?.penalty ?? item.penalty,
  };
}

function clockMinutes(value: string) {
  const parts = /^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/i.exec(value.trim());
  if (!parts || Number(parts[1]) < 1 || Number(parts[1]) > 12) return NaN;
  return (
    (Number(parts[1]) % 12) * 60 + (parts[3].toUpperCase() === "PM" ? 720 : 0) + Number(parts[2])
  );
}

export function conflictResolution(
  data: PlanWorkspaceData,
  reviews: ReviewState,
): string | undefined {
  if (!data.conflict) return;
  const { serviceId, windowId } = data.conflict;
  if (reviews[serviceId]?.decision === "rejected" || reviews[windowId]?.decision === "rejected") {
    return "A conflicting extraction was rejected.";
  }
  const service = data.constraints.find(({ id }) => id === serviceId);
  const window = data.constraints.find(({ id }) => id === windowId);
  if (!service || !window) return;
  const buffer = resolvedConstraint(service, reviews[serviceId]);
  if (buffer.severity === "Soft")
    return "Receiving cutoff retained. The check-in buffer is now a soft preference.";
  const cutoff = resolvedConstraint(window, reviews[windowId]).fields.find(
    (field) => field.label === "Cutoff",
  );
  const lead = buffer.fields.find((field) => field.label === "Lead time (min)");
  if (
    cutoff &&
    lead &&
    Number(lead.value) <= clockMinutes(cutoff.value) - clockMinutes(data.conflict.referenceArrival)
  ) {
    return "The revised buffer fits before the receiving cutoff.";
  }
}

export function needsReview(item: WorkspaceConstraint, review?: ConstraintReview) {
  const effective = resolvedConstraint(item, review);
  if (review?.decision === "rejected") return false;
  if (effective.severity === "Soft" && !effective.penalty) return true;
  return !review?.decision && (item.confidence < 90 || !!item.warnings?.length);
}

export function optimizationReviewBlocker(data: PlanWorkspaceData, reviews: ReviewState) {
  const pending = data.constraints.filter((item) => needsReview(item, reviews[item.id])).length;
  if (pending)
    return `Resolve ${pending} ${pending === 1 ? "constraint that needs" : "constraints that need"} review first.`;
  if (data.conflict && !conflictResolution(data, reviews)) {
    return "Resolve the open conflict in Constraints.";
  }
  return "";
}

export function optimizerConstraints(data: PlanWorkspaceData, reviews: ReviewState) {
  return data.constraints.flatMap((item) => {
    const review = reviews[item.id];
    if (review?.decision === "rejected") return [];
    const { id, fields, severity, stop, penalty } = resolvedConstraint(item, review);
    return [{ id, fields, severity, stop, penalty: severity === "Soft" ? penalty : undefined }];
  });
}
