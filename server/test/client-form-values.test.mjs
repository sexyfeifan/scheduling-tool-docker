import fs from 'fs/promises';

import { describe, expect, it } from 'vitest';

const modulePath = new URL('../../client/js/modules/formValues.js', import.meta.url);
const moduleSource = await fs.readFile(modulePath, 'utf8');
const {
  mergeOptionsWithStored,
  parseStoredOptionValues,
  serializeOptionValues
} = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);

describe('project personnel form values', () => {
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
