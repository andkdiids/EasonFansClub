/* Full typecheck, split into fresh processes to bound peak memory.
 * The compiler itself enumerates the canonical tsconfig roots. Every root is
 * checked, with ambient declarations and global/module augmentations shared
 * across shards. Imports remain unrestricted: tsc follows all dependencies.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative, resolve } from 'node:path'
import ts from 'typescript'

const root = process.cwd()
const config = resolve(root, 'tsconfig.json')
const read = ts.readConfigFile(config, ts.sys.readFile)
if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'))
const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root)
if (parsed.errors.length) {
  throw new Error(parsed.errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('\n'))
}

const files = [...new Set(parsed.fileNames)].sort()
const shared = []
const ordinary = []
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  // Keep ambient globals, ambient modules and augmentations in the same
  // compilation context even when they are not transitively imported.
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false)
  if (syntax.isDeclarationFile || !ts.isExternalModule(syntax) ||
      /\bdeclare\s+(?:global\b|module\s+['"])/.test(source)) {
    shared.push(file)
  } else {
    ordinary.push(file)
  }
}

const count = 5
const size = Math.ceil(ordinary.length / count)
const shards = Array.from({ length: count }, (_, index) =>
  ordinary.slice(index * size, (index + 1) * size))
const roots = [...shared, ...shards.flat()]
if (new Set(roots).size !== files.length || roots.length !== files.length ||
    files.some(file => !roots.includes(file)) || shards.some(shard => !shard.length)) {
  throw new Error('TypeScript root coverage mismatch')
}

console.log('TypeScript full root coverage:', files.length, 'shared:', shared.length,
  'partition:', shards.map(shard => shard.length).join(', '))
if (process.argv.includes('--plan')) {
  for (const [index, shard] of shards.entries()) {
    console.log('Shard', index + 1, relative(root, shard[0]), '→', relative(root, shard.at(-1)))
  }
  process.exit(0)
}

const require = createRequire(import.meta.url)
const tsc = require.resolve('typescript/bin/tsc')
for (const [index, shard] of shards.entries()) {
  console.log('Checking TypeScript shard', index + 1, 'of', count)
  const temporaryConfig = resolve(root, '.typecheck-shard-' + process.pid + '-' + index + '.json')
  writeFileSync(temporaryConfig, JSON.stringify({
    extends: './tsconfig.json',
    compilerOptions: { incremental: false },
    files: [...shared, ...shard],
    include: [],
    exclude: [],
  }), { flag: 'wx' })
  let result
  try {
    result = spawnSync(process.execPath, [tsc, '--noEmit', '--project', temporaryConfig], {
      cwd: root, stdio: 'inherit', env: process.env,
    })
  } finally {
    unlinkSync(temporaryConfig)
  }
  if (result.status !== 0) {
    console.error('TypeScript failed:', result.error ?? result.signal ?? result.status)
    process.exit(result.status ?? 1)
  }
}
console.log('Full TypeScript root coverage passed.')
