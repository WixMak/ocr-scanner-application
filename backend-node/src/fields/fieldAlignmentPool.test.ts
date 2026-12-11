import type { BoundingBox } from '../shared/schemas.js';
import { makeBlankForm, NAME_ANSWER_BOX, shiftPage } from '../test/forms.js';
import { CRASHING_AREA_X } from '../test/workers/workerBehaviour.js';
import { alignFieldArea } from './fieldAlignment.js';
import {
  createWorkerFieldAligner,
  FieldAlignerClosedError,
  inProcessFieldAligner,
  type FieldAligner,
} from './fieldAlignmentPool.js';

const BENT_PAGE_SHIFT: [number, number] = [9, -7];
const OTHER_AREAS: BoundingBox[] = [
  { x: 100, y: 380, width: 900, height: 60 },
  { x: 100, y: 500, width: 900, height: 60 },
  { x: 100, y: 620, width: 900, height: 60 },
];
const CRASHING_AREA: BoundingBox = { x: CRASHING_AREA_X, y: 100, width: 50, height: 50 };

const testWorkerUrl = (fileName: string): URL =>
  new URL(`../test/workers/${fileName}`, import.meta.url);

const blankPage = makeBlankForm();
const filledPage = shiftPage(blankPage, BENT_PAGE_SHIFT);

const openAligners: FieldAligner[] = [];

const openWorkerAligner = (...options: Parameters<typeof createWorkerFieldAligner>) => {
  const aligner = createWorkerFieldAligner(...options);
  openAligners.push(aligner);
  return aligner;
};

afterEach(async () => {
  await Promise.all(openAligners.splice(0).map((aligner) => aligner.close()));
});

describe('inProcessFieldAligner', () => {
  it('lines a field up on the calling thread', async () => {
    await inProcessFieldAligner.start();

    const fieldArea = await inProcessFieldAligner.align(filledPage, blankPage, NAME_ANSWER_BOX);

    expect(fieldArea).toEqual(alignFieldArea(filledPage, blankPage, NAME_ANSWER_BOX));
    await expect(inProcessFieldAligner.close()).resolves.toBeUndefined();
  });
});

describe('createWorkerFieldAligner', () => {
  it('lines fields up on worker threads exactly as on the calling thread', async () => {
    const aligner = openWorkerAligner({ workerCount: 2 });
    const areas = [NAME_ANSWER_BOX, ...OTHER_AREAS];

    const fieldAreas = await Promise.all(
      areas.map((area) => aligner.align(filledPage, blankPage, area)),
    );

    expect(fieldAreas).toEqual(areas.map((area) => alignFieldArea(filledPage, blankPage, area)));
  });

  it('starts its workers once, however often it is asked to', async () => {
    const aligner = openWorkerAligner({ workerCount: 1 });

    await Promise.all([aligner.start(), aligner.start()]);

    await expect(aligner.align(filledPage, blankPage, NAME_ANSWER_BOX)).resolves.toEqual(
      alignFieldArea(filledPage, blankPage, NAME_ANSWER_BOX),
    );
  });

  it('fails a field that cannot be lined up and keeps lining up the others', async () => {
    const aligner = openWorkerAligner({ workerCount: 1 });
    const areaBeyondPage = { x: blankPage.width + 100, y: 0, width: 10, height: 10 };

    await expect(aligner.align(filledPage, blankPage, areaBeyondPage)).rejects.toThrow(
      /Invalid bounding box/,
    );
    await expect(aligner.align(filledPage, blankPage, NAME_ANSWER_BOX)).resolves.toBeDefined();
  });

  it('replaces a worker that crashes, failing only the field it was lining up', async () => {
    const aligner = openWorkerAligner({
      workerCount: 1,
      workerUrl: testWorkerUrl('crashingAlignmentWorker.ts'),
    });

    const crashed = aligner.align(filledPage, blankPage, CRASHING_AREA);
    const queuedBehindCrash = aligner.align(filledPage, blankPage, NAME_ANSWER_BOX);

    await expect(crashed).rejects.toThrow('The worker crashed');
    await expect(queuedBehindCrash).resolves.toEqual(
      alignFieldArea(filledPage, blankPage, NAME_ANSWER_BOX),
    );
  });

  it('fails every field with the reason when the workers cannot start', async () => {
    const aligner = openWorkerAligner({
      workerCount: 2,
      workerUrl: testWorkerUrl('failingStartWorker.ts'),
    });

    const waiting = aligner.align(filledPage, blankPage, NAME_ANSWER_BOX);

    await expect(waiting).rejects.toThrow('OpenCV could not be loaded');
    await expect(aligner.start()).rejects.toThrow('OpenCV could not be loaded');
    await expect(aligner.align(filledPage, blankPage, NAME_ANSWER_BOX)).rejects.toThrow(
      'OpenCV could not be loaded',
    );
  });

  it('fails a field whose worker sends a reply it does not understand', async () => {
    const aligner = openWorkerAligner({
      workerCount: 1,
      workerUrl: testWorkerUrl('unexpectedReplyWorker.ts'),
    });

    await expect(aligner.align(filledPage, blankPage, NAME_ANSWER_BOX)).rejects.toThrow(
      /Unexpected worker reply/,
    );
  });

  it('fails fields still being lined up or waiting, and any later ones, once closed', async () => {
    const aligner = createWorkerFieldAligner({ workerCount: 1 });
    await aligner.start();

    const running = aligner.align(filledPage, blankPage, NAME_ANSWER_BOX);
    const waiting = aligner.align(filledPage, blankPage, NAME_ANSWER_BOX);
    const runningFails = expect(running).rejects.toThrow(FieldAlignerClosedError);
    const waitingFails = expect(waiting).rejects.toThrow(FieldAlignerClosedError);
    await aligner.close();

    await runningFails;
    await waitingFails;
    await expect(aligner.align(filledPage, blankPage, NAME_ANSWER_BOX)).rejects.toThrow(
      FieldAlignerClosedError,
    );
  });
});
