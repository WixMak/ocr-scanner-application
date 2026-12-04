import { makeBlankForm, NAME_ANSWER_BOX, shiftPage } from '../test/forms.js';
import { alignFieldArea } from './fieldAlignment.js';
import { runAlignmentTask, UNKNOWN_TASK_ID } from './fieldAlignmentMessages.js';

const BENT_PAGE_SHIFT: [number, number] = [9, -7];

describe('runAlignmentTask', () => {
  it('lines the field up exactly as alignFieldArea does on the calling thread', () => {
    const blankPage = makeBlankForm();
    const filledPage = shiftPage(blankPage, BENT_PAGE_SHIFT);

    const reply = runAlignmentTask({ taskId: 7, filledPage, blankPage, area: NAME_ANSWER_BOX });

    expect(reply).toEqual({
      kind: 'aligned',
      taskId: 7,
      fieldArea: alignFieldArea(filledPage, blankPage, NAME_ANSWER_BOX),
    });
  });

  it('reports a field area that cannot be lined up', () => {
    const blankPage = makeBlankForm();
    const areaBeyondPage = { x: blankPage.width + 100, y: 0, width: 10, height: 10 };

    const reply = runAlignmentTask({
      taskId: 3,
      filledPage: blankPage,
      blankPage,
      area: areaBeyondPage,
    });

    expect(reply).toMatchObject({ kind: 'failed', taskId: 3 });
  });

  it('reports a message that is not a task', () => {
    expect(runAlignmentTask({ taskId: 'first' })).toMatchObject({
      kind: 'failed',
      taskId: UNKNOWN_TASK_ID,
    });
  });
});
