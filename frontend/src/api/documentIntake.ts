import type { PlanWorkspaceData, Point, ShippingDocument } from "./types";
import { importDocument } from "./workspace";

const formats: Record<string, string> = {
  pdf: "PDF",
  png: "Image",
  jpg: "Image",
  jpeg: "Image",
  webp: "Image",
  tif: "Image",
  tiff: "Image",
  heic: "Image",
  eml: "Email",
  msg: "Email",
  xls: "Spreadsheet",
  xlsx: "Spreadsheet",
  csv: "Spreadsheet",
  edi: "EDI",
  x12: "EDI",
  edifact: "EDI",
};
export const uploadAccept = Object.keys(formats)
  .map((format) => `.${format}`)
  .join(",");
export const uploadFormat = (name: string) => formats[name.split(".").at(-1)?.toLowerCase() ?? ""];
export const intakeStages = ["Uploading", "Reading", "Extracting", "Ready for review"] as const;
export type IntakeStage = (typeof intakeStages)[number];
export type IntakeEntry = {
  id: string;
  name: string;
  format: string;
  stage: IntakeStage | "Failed";
  document?: ShippingDocument;
  planId?: string;
};
export const sampleLocation = {
  name: "Lantern Spur Annex",
  address: "812 Lantern Spur Way, Columbus, OH",
  point: [-83.072, 40.028] as Point,
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function* simulateIntake(
  name: string,
  format: string,
): AsyncGenerator<{ stage: IntakeStage; document?: ShippingDocument }> {
  yield { stage: "Uploading" };
  await delay(310);
  yield { stage: "Reading" };
  await delay(440);
  yield { stage: "Extracting" };
  const sample = await importDocument(name);
  yield {
    stage: "Ready for review",
    document: {
      ...sample,
      type: `${format} · demo extraction`,
      text: `${sample.text} New delivery location: ${sampleLocation.name}, ${sampleLocation.address}.`,
    },
  };
}

export function attachSampleDocument(
  data: PlanWorkspaceData,
  file: ShippingDocument,
): PlanWorkspaceData {
  if (data.documents.some(({ id }) => id === file.id)) return data;
  const findings = file.findings.map((item) => ({
    ...item,
    stop: `New location · ${sampleLocation.name}`,
    fields: [
      { label: "Opens", value: "9:00 AM" },
      { label: "Cutoff", value: "10:00 AM" },
    ],
    penalty: "Rebooking fee may apply",
  }));
  return {
    ...data,
    documents: [
      ...data.documents,
      {
        id: file.id,
        name: file.name,
        title: file.name,
        caption: "Demo extraction · File contents were not read",
        sections: [
          {
            label: "Sample receiving instructions",
            page: 1,
            passages: [
              ...findings.map((item) => ({ text: item.source.excerpt, constraintId: item.id })),
              { text: `New delivery location: ${sampleLocation.name}, ${sampleLocation.address}.` },
            ],
          },
        ],
      },
    ],
    constraints: [...data.constraints, ...findings],
  };
}
