import { expect, test } from 'vitest';
import { forRizin } from '../../../../mcp/src/foreignProject';
import { readSection } from '../../../../mcp/src/revision';

test('a project for rizin names its binary as it is, also with a dollar sign', () => {
  const rzdb = new TextEncoder().encode("/\ntype=rizin rz-db project\n\n/core/file\nabsolute=/work/0\nraw=/work/0\nrelative=0\n\n/core/config\nasm.bits=64\n");
  for (const name of ['a$&b$$c.exe', "d$'e$`f.dll", 'Main$1.class']) {
    const { binary, rzdb: saved } = forRizin({ rzdb, name, unsaved: false } as Parameters<typeof forRizin>[0]);
    expect(binary).toBe(name);
    expect(readSection(saved, '/core/file')?.trimEnd()).toBe(`/core/file\nraw=${name}\nrelative=${name}`);
    expect(readSection(saved, '/core/config')).toBe(readSection(rzdb, '/core/config'));
  }
});
