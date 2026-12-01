import fs from 'fs/promises';

import { describe, expect, it } from 'vitest';

const modulePath = new URL('../../client/js/modules/formValues.js', import.meta.url);
const moduleSource = (await fs.readFile(modulePath, 'utf8')).replace('../../../shared/personnel.mjs', new URL('../../shared/personnel.mjs', import.meta.url).href);
const {
  mergeOptionsWithStored,
  getStoredRoleValue,
  mergeProjectRoleValues,
  parseStoredOptionValues,
  serializeOptionValues
} = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);

describe('project personnel form values', () => {
  it('updates custom personnel without reviving legacy values or dropping unknown fields', () => {
    expect(getStoredRoleValue({ director: '', customFields: { director: '旧人员' } }, 'director')).toBe('旧人员');
    expect(getStoredRoleValue(mergeProjectRoleValues({ director: '', customFields: { director: '旧人员' } }, { director: '' }), 'director')).toBe('');
    const original = { director: '张三', customFields: { makeup: '旧成员', other: '保留' }, legacyFields: { makeup: '更旧成员', unknown: { note: '保留' } } };
    const saved = mergeProjectRoleValues(original, { director: '李四', makeup: '新成员' });
    expect(saved.director).toBe('李四');
    expect(getStoredRoleValue(saved, 'makeup')).toBe('新成员');
    expect(saved.customFields.other).toBe('保留');
    expect(saved.legacyFields.unknown).toEqual({ note: '保留' });
    expect(getStoredRoleValue(mergeProjectRoleValues(saved, { makeup: '' }), 'makeup')).toBe('');
    expect(original.customFields.makeup).toBe('旧成员');
  });
  it('restores personnel stored with every supported historical separator', () => {
    const options = ['张三', '李四', '王五', '赵六'];

    expect(parseStoredOptionValues('张三、李四', options)).toEqual(['张三', '李四']);
    expect(parseStoredOptionValues('张三, 李四，王五/赵六', options)).toEqual(options);
  });

  it('does not split an option whose own name contains a separator', () => {
    expect(parseStoredOptionValues('A/B组', ['A/B组'])).toEqual(['A/B组']);
  });

  it('keeps historical project personnel visible when absent from current settings', () => {
    expect(mergeOptionsWithStored(['张三'], '张三、旧成员')).toEqual(['张三', '旧成员']);
  });

  it('serializes selections using the server canonical separator', () => {
    expect(serializeOptionValues(['张三', '李四', '张三'])).toBe('张三、李四');
  });
});
