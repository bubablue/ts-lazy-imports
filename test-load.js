const ts = require('typescript');
const init = require('./dist/index.js');
const plugin = init({ typescript: ts });
console.log('init returned keys:', Object.keys(plugin));

const fakeLS = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getProgram') return () => null;
    return () => {};
  },
  ownKeys() {
    return ['getProgram', 'findReferences', 'getReferencesAtPosition',
            'getDefinitionAtPosition', 'getQuickInfoAtPosition',
            'getCompletionsAtPosition'];
  },
  getOwnPropertyDescriptor(target, prop) {
    return { configurable: true, enumerable: true, value: () => {} };
  }
});

const logs = [];
const fakeProject = {
  getProjectName: () => 'test-project',
  projectService: { logger: { info: (msg) => logs.push(msg) } }
};

const fakeHost = {
  fileExists: () => false,
  readFile: () => undefined,
  getCurrentDirectory: () => '/tmp',
  getScriptVersion: () => '0',
};

try {
  const result = plugin.create({
    languageService: fakeLS,
    languageServiceHost: fakeHost,
    project: fakeProject,
    config: {},
    serverHost: {},
  });

  console.log('create() succeeded');
  console.log('proxy keys:', Object.keys(result));
  console.log('typeof findReferences:', typeof result.findReferences);
  console.log('typeof getReferencesAtPosition:', typeof result.getReferencesAtPosition);
  console.log('\nLogs:');
  logs.forEach(l => console.log(' ', l));
} catch (e) {
  console.error('create() threw:', e.message);
  console.log('\nLogs before crash:');
  logs.forEach(l => console.log(' ', l));
}
