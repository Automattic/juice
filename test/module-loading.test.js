import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const __dirname = import.meta.dirname;
const entry = pathToFileURL(path.join(__dirname, '..', 'index.js')).href;

it('imports and runs without require(esm)', function() {
  const script = `
    import juice from ${JSON.stringify(entry)};
    process.stdout.write(juice('<style>p { color: red; }</style><p>Hi</p>'));
  `;
  const result = spawnSync(process.execPath, [
    '--no-experimental-require-module',
    '--input-type=module',
    '--eval',
    script
  ], { encoding: 'utf8' });

  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('<p style="color: red;">Hi</p>');
});