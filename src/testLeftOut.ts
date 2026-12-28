import type { Reporter, TestModule, Vitest } from 'vitest/node';

const wanted = ['RZWEB_WASM_DIR', 'RZWEB_NATIVE', 'RZWEB_FIXTURES', 'RZWEB_CONTAINERS', 'RZWEB_TEST_ELF', 'RZWEB_OLDER_WASM_DIR'];

export class LeftOut implements Reporter {
  private filtered = false;

  onInit(vitest: Vitest) { this.filtered = Boolean(vitest.config.testNamePattern); }

  onTestRunEnd(modules: readonly TestModule[]) {
    if (this.filtered) return;
    const lines = modules.flatMap(module => {
      const tests = [...module.children.allTests('skipped')].map(test => ({ title: test.fullName, result: test.result() }));
      const reasons = tests.map(({ title, result }) => result.state === 'skipped' && result.note ? `${title}: ${result.note}` : '').filter(Boolean);
      const silent = tests.length - reasons.length;
      return [...silent ? [`${silent} without a variable above`] : [], ...reasons].map(text => `  ${module.relativeModuleId}: ${text}`);
    });
    if (!lines.length) return;
    const unset = wanted.filter(name => !process.env[name]);
    console.log(['Tests left out:', ...unset.map(name => `  ${name} is not set`), ...lines].join('\n'));
  }
}
