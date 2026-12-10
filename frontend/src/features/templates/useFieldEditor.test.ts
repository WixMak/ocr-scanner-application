import { act, renderHook } from '@testing-library/react';
import type { TemplateField } from '../../api/schemas';
import {
  accountTypeField,
  memberAccountFormat,
  nameField,
  phoneField,
  signatureField,
} from '../../test/fixtures';
import { useFieldEditor } from './useFieldEditor';

describe('useFieldEditor', () => {
  it('shows the page of the selected field and stays there for an unknown field', () => {
    const { result } = renderHook(() => useFieldEditor([nameField, signatureField], []));

    act(() => result.current.actions.select(signatureField.id));
    expect(result.current.currentPageIndex).toBe(1);

    act(() => result.current.actions.select('removed-field'));
    expect(result.current.currentPageIndex).toBe(1);
  });
});

const renderEditorWithChoice = () => renderHook(() => useFieldEditor([accountTypeField], []));

describe('useFieldEditor — choice fields', () => {
  it('keeps the existing options when Choice is chosen again', () => {
    const { result } = renderEditorWithChoice();

    act(() => result.current.actions.update(accountTypeField.id, { fieldType: 'choice' }));

    expect(result.current.fields[0]?.options).toEqual(accountTypeField.options);
  });

  it('never removes the last remaining option', () => {
    const { result } = renderEditorWithChoice();
    const [personal, joint] = accountTypeField.options;

    act(() => {
      result.current.actions.removeOption(accountTypeField.id, personal?.id ?? '');
      result.current.actions.removeOption(accountTypeField.id, joint?.id ?? '');
    });

    expect(result.current.fields[0]?.options).toEqual([joint]);
    expect(result.current.fields[0]?.box).toEqual(joint?.box);
  });
});

describe('useFieldEditor — form formats', () => {
  const usingMemberAccount = { kind: 'form', formFormatId: memberAccountFormat.id } as const;
  const phoneUsingFormat: TemplateField = { ...phoneField, format: usingMemberAccount };
  const nameFollowingChoice: TemplateField = {
    ...nameField,
    format: {
      kind: 'followsChoice',
      choiceFieldId: accountTypeField.id,
      formatsByOption: {
        'option-personal': { kind: 'common', name: 'hkid' },
        'option-joint': usingMemberAccount,
      },
    },
  };
  const renderEditorWithFormat = () =>
    renderHook(() =>
      useFieldEditor(
        [phoneUsingFormat, nameFollowingChoice, accountTypeField],
        [memberAccountFormat],
      ),
    );

  it('adds a pattern format and remembers it to focus', () => {
    const { result } = renderHook(() => useFieldEditor([nameField], []));

    act(() => result.current.formFormatActions.add());

    const [added] = result.current.formFormats;
    expect(added).toMatchObject({ name: '', kind: 'pattern', pattern: '' });
    expect(result.current.addedFormFormatId).toBe(added?.id);
  });

  it('drops a removed format from every field and option that used it', () => {
    const { result } = renderEditorWithFormat();

    act(() => result.current.formFormatActions.remove(memberAccountFormat.id));

    expect(result.current.formFormats).toEqual([]);
    expect(result.current.fields[0]?.format).toBeUndefined();
    expect(result.current.fields[1]?.format).toEqual({
      kind: 'followsChoice',
      choiceFieldId: accountTypeField.id,
      formatsByOption: { 'option-personal': { kind: 'common', name: 'hkid' } },
    });
  });

  it('drops a format from fields whose type its new kind does not suit', () => {
    const { result } = renderEditorWithFormat();

    act(() =>
      result.current.formFormatActions.update({
        id: memberAccountFormat.id,
        name: memberAccountFormat.name,
        kind: 'dateWindow',
        allowsFutureDates: false,
      }),
    );

    expect(result.current.fields[0]?.format).toBeUndefined();
  });

  it('keeps a format whose rule changes but still suits the field', () => {
    const { result } = renderEditorWithFormat();

    act(() => result.current.formFormatActions.update({ ...memberAccountFormat, maxLength: 12 }));

    expect(result.current.formFormats[0]).toMatchObject({ maxLength: 12 });
    expect(result.current.fields[0]?.format).toEqual(usingMemberAccount);
  });

  it('drops a form format the field’s new type does not suit', () => {
    const { result } = renderEditorWithFormat();

    act(() => result.current.actions.update(phoneField.id, { fieldType: 'date' }));

    expect(result.current.fields[0]?.format).toBeUndefined();
  });

  it('forgets the format to focus once it is removed', () => {
    const { result } = renderHook(() => useFieldEditor([nameField], []));
    act(() => result.current.formFormatActions.add());

    act(() => result.current.formFormatActions.remove(result.current.addedFormFormatId ?? ''));

    expect(result.current.addedFormFormatId).toBeNull();
  });
});
