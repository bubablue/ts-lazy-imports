const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const typescriptDir = path.resolve(process.argv[2] ?? path.join(root, 'node_modules/typescript'));
const typescriptVersion = JSON.parse(fs.readFileSync(path.join(typescriptDir, 'package.json'), 'utf8')).version;
const fixture = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ts-lazy-imports-smoke-')));
const TIMEOUT_MS = 60_000;

const FILES = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      jsx: 'react-jsx',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      noEmit: true,
      types: [],
      paths: { '~/*': ['./src/*'] },
      plugins: [{ name: 'ts-lazy-imports' }],
    },
    include: ['src'],
  }),
  'node_modules/next/package.json': '{"name":"next"}',
  'node_modules/next/dynamic.d.ts':
    'declare const dynamic: <P = {}>(loader: () => Promise<any>, options?: object) => (props: P) => null;\nexport default dynamic;\n',
  'src/widgets/banner.tsx': 'export default function Banner() {\n  return null;\n}\n',
  'src/pages/home.tsx': [
    "import dynamic from 'next/dynamic';",
    "const LazyBanner = dynamic(() => import('~/widgets/banner'));",
    'export const Home = () => <LazyBanner />;',
    '',
  ].join('\n'),
};

const EXPECTED = {
  references: ['src/pages/home.tsx:2:41', 'src/pages/home.tsx:3:28', 'src/widgets/banner.tsx:1:25'],
  definitions: ['src/widgets/banner.tsx:1:25'],
};

function createFixture() {
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.js'))) {
    throw new Error('dist/index.js is missing, run npm run build first');
  }
  for (const [relative, content] of Object.entries(FILES)) {
    const file = path.join(fixture, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const pluginDir = path.join(fixture, 'node_modules/ts-lazy-imports');
  fs.cpSync(typescriptDir, path.join(fixture, 'node_modules/typescript'), { recursive: true });
  fs.cpSync(dist, path.join(pluginDir, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(pluginDir, 'package.json'));
}

function startServer() {
  const child = spawn(process.execPath, [path.join(fixture, 'node_modules/typescript/lib/tsserver.js')], {
    cwd: fixture,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const pending = new Map();
  let buffer = Buffer.alloc(0);
  let seq = 0;
  child.stdout.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const header = buffer.toString('latin1').match(/Content-Length: (\d+)\r\n\r\n/);
      if (header === null) {
        return;
      }
      const start = header.index + header[0].length;
      const end = start + Number(header[1]);
      if (buffer.length < end) {
        return;
      }
      const message = JSON.parse(buffer.subarray(start, end).toString('utf8'));
      buffer = buffer.subarray(end);
      const resolve = message.type === 'response' ? pending.get(message.request_seq) : undefined;
      if (resolve !== undefined) {
        pending.delete(message.request_seq);
        resolve(message);
      }
    }
  });
  const send = (command, args) => {
    seq += 1;
    child.stdin.write(`${JSON.stringify({ seq, type: 'request', command, arguments: args })}\n`);
    return seq;
  };
  const request = (command, args) => new Promise((resolve) => pending.set(send(command, args), resolve));
  return { send, request, stop: () => child.kill() };
}

const location = (entry) => `${path.relative(fixture, entry.file).split(path.sep).join('/')}:${entry.start.line}:${entry.start.offset}`;

async function main() {
  createFixture();
  const server = startServer();
  const timer = setTimeout(() => {
    console.error(`tsserver ${typescriptVersion}: timed out after ${TIMEOUT_MS} ms`);
    server.stop();
    process.exit(1);
  }, TIMEOUT_MS);
  try {
    const banner = path.join(fixture, 'src/widgets/banner.tsx');
    const home = path.join(fixture, 'src/pages/home.tsx');
    server.send('open', { file: banner });
    server.send('open', { file: home });
    const references = await server.request('references', { file: banner, line: 1, offset: 25 });
    const definition = await server.request('definitionAndBoundSpan', { file: home, line: 3, offset: 29 });
    const actual = {
      references: (references.body?.refs ?? []).map(location).sort(),
      definitions: (definition.body?.definitions ?? []).map(location).sort(),
    };
    let failed = false;
    for (const key of Object.keys(EXPECTED)) {
      const ok = JSON.stringify(actual[key]) === JSON.stringify(EXPECTED[key]);
      failed ||= !ok;
      console.log(`tsserver ${typescriptVersion} ${key}: ${ok ? 'ok' : `expected ${EXPECTED[key].join(', ')} but got ${actual[key].join(', ') || 'nothing'}`}`);
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    clearTimeout(timer);
    server.stop();
  }
}

process.on('exit', () => fs.rmSync(fixture, { recursive: true, force: true }));
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
