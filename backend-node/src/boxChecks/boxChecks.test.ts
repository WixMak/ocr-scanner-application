import { createRaster } from '../shared/raster.js';
import type { TemplateField } from '../shared/schemas.js';
import {
  createFakeBoxClassifier,
  FAKE_TICK_CHECK,
  FAKE_WRITTEN_BOX_CHECK,
} from '../test/fakes.js';
import { checkTemplateBoxes } from './boxChecks.js';

const PAGE = createRaster(400, 300, 3, 255);
const NAME_BOX = { x: 10, y: 20, width: 200, height: 40 };
const YES_BOX = { x: 10, y: 100, width: 20, height: 20 };
const NO_BOX = { x: 60, y: 100, width: 20, height: 20 };

const NAME_FIELD: TemplateField = {
  id: 'name',
  key: 'name',
  label: 'Name',
  fieldType: 'text',
  pageIndex: 0,
  box: NAME_BOX,
  options: [],
};

const CONSENT_FIELD: TemplateField = {
  id: 'consent',
  key: 'consent',
  label: 'Consent',
  fieldType: 'choice',
  pageIndex: 0,
  box: { x: 0, y: 90, width: 100, height: 40 },
  options: [
    { id: 'yes', label: 'Yes', box: YES_BOX },
    { id: 'no', label: 'No', box: NO_BOX },
  ],
};

describe('checkTemplateBoxes', () => {
  it('checks a written field’s box and each tick box of a choice', async () => {
    const classifier = createFakeBoxClassifier();

    const checks = await checkTemplateBoxes(classifier, [NAME_FIELD, CONSENT_FIELD], () => PAGE);

    expect(checks.get('name')).toEqual(FAKE_WRITTEN_BOX_CHECK);
    expect(checks.get('consent')).toEqual({
      kind: 'choice',
      options: [
        { optionId: 'yes', label: 'Yes', tick: FAKE_TICK_CHECK },
        { optionId: 'no', label: 'No', tick: FAKE_TICK_CHECK },
      ],
    });
    expect(classifier.checkedBoxes).toEqual([NAME_BOX, YES_BOX, NO_BOX]);
  });

  it('checks each field on its own page', async () => {
    const pagesAsked: number[] = [];

    await checkTemplateBoxes(createFakeBoxClassifier(), [{ ...NAME_FIELD, pageIndex: 2 }], (pageIndex) => {
      pagesAsked.push(pageIndex);
      return PAGE;
    });

    expect(pagesAsked).toEqual([2]);
  });

  it('leaves every check out when there is no classifier or its model cannot be loaded', async () => {
    const unavailable = createFakeBoxClassifier({ isUnavailable: true });

    expect((await checkTemplateBoxes(undefined, [NAME_FIELD], () => PAGE)).size).toBe(0);
    expect((await checkTemplateBoxes(unavailable, [NAME_FIELD], () => PAGE)).size).toBe(0);
  });

  it('lets any other failure through', async () => {
    const broken = {
      ...createFakeBoxClassifier(),
      checkWrittenBox: async () => {
        throw new Error('bug');
      },
    };

    await expect(checkTemplateBoxes(broken, [NAME_FIELD], () => PAGE)).rejects.toThrow('bug');
  });
});
