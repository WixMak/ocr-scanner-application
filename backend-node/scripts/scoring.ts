import type { CropReader } from '../src/reading/types.js';
import type { TemplateField } from '../src/shared/schemas.js';
import { scoreDetection, type DetectionScore } from '../src/scoring/evaluation.js';
import { openCvFieldDetector } from '../src/templates/fieldDetection.js';
import { detectTemplateFields } from '../src/flows/formProcessing.js';
import { TemplateStore } from '../src/templates/templateStore.js';

export type TemplateScore = {
  templateId: string;
  score: DetectionScore;
  detected: TemplateField[];
};

export class NoTemplatesError extends Error {
  constructor() {
    super('No saved templates yet. Save one from the app first.');
    this.name = 'NoTemplatesError';
  }
}

/** Detect fields on each saved blank form again and score them against what was saved. */
export const evaluateTemplates = async (
  dataDir: string,
  templateIds: readonly string[],
  printedTextReader: CropReader,
  onScored: (templateName: string) => void,
): Promise<TemplateScore[]> => {
  const store = new TemplateStore(dataDir);
  const ids =
    templateIds.length > 0
      ? templateIds
      : (await store.listSummaries()).map((summary) => summary.id);
  if (ids.length === 0) {
    throw new NoTemplatesError();
  }
  const scores: TemplateScore[] = [];
  for (const templateId of ids) {
    const template = await store.get(templateId);
    const detected = await detectTemplateFields(await store.loadBlankPages(template), {
      detector: openCvFieldDetector,
      printedTextReader,
    });
    scores.push({
      templateId,
      score: scoreDetection(template.name, { expected: template.fields, detected }),
      detected,
    });
    onScored(template.name);
  }
  return scores;
};

export const toReportField = ({ key, label, fieldType, pageIndex, box }: TemplateField) => ({
  key,
  label,
  fieldType,
  pageIndex,
  box,
});
