import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { parseArguments } from './cli.mjs'
import { buildStaticPage, bundleAndValidateOpenApi, renderStaticHtml } from './lib.mjs'

const validOpenApi = `openapi: 3.1.0
info:
  title: Test API
  version: 1.0.0
paths: {}
`

const cliPath = fileURLToPath(new URL('./cli.mjs', import.meta.url))

const runCommand = (command, argumentsList) =>
  new Promise((resolveCommand, rejectCommand) => {
    const child = spawn(command, argumentsList, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    let stdout = ''

    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk
    })
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk
    })
    child.once('error', rejectCommand)
    child.once('close', (code) => resolveCommand({ code, stderr, stdout }))
  })

const withTemporaryDirectory = async (callback) => {
  const directory = await mkdtemp(join(tmpdir(), 'scalar-openapi-static-'))

  try {
    await callback(directory)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
}

test('parseArguments accepts exactly one OpenAPI path', () => {
  assert.deepEqual(parseArguments(['openapi.yaml']), { inputPath: 'openapi.yaml' })
  assert.throws(() => parseArguments([]), /Usage: api2scalar <openapi\.yaml-or-json>/)
  assert.throws(() => parseArguments(['openapi.yaml', '--theme', 'moon']), /Usage: api2scalar <openapi\.yaml-or-json>/)
})

test('api2scalar executes when installed through a symbolic link', async () => {
  await withTemporaryDirectory(async (directory) => {
    const executablePath = join(directory, 'api2scalar')
    await symlink(cliPath, executablePath)

    const result = await runCommand(executablePath, ['--help'])

    assert.equal(result.code, 0)
    assert.equal(result.stderr, '')
    assert.match(result.stdout, /^Usage: api2scalar <openapi\.yaml-or-json>/)
  })
})

test('renderStaticHtml safely embeds document and bundle text', () => {
  const html = renderStaticHtml({
    document: {
      info: { description: '</script><img src=x onerror=alert(1)>', title: 'Test API', version: '1.0.0' },
      openapi: '3.1.0',
      paths: {},
    },
    scalarJs: 'globalThis.Scalar = {}; /* </script> */',
    openApiSha256: 'openapi',
    title: '<unsafe>',
  })

  assert.match(html, /<title>&lt;unsafe&gt;<\/title>/)
  assert.match(html, /\\u003c\/script>/)
  assert.match(html, /<\\\/script>/)
  assert.match(html, /"hideTestRequestButton":true/)
  assert.doesNotMatch(html, /telemetry|withDefaultFonts|externalUrls|agent|showDeveloperTools/)
})

test('bundleAndValidateOpenApi embeds local external references', async () => {
  await withTemporaryDirectory(async (directory) => {
    const schemaPath = join(directory, 'Pet.yaml')
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(schemaPath, 'type: object\nproperties:\n  name:\n    type: string\n')
    await writeFile(
      inputPath,
      `${validOpenApi.replace('paths: {}', '')}paths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: OK\n          content:\n            application/json:\n              schema:\n                $ref: ./Pet.yaml\n`,
    )

    const { document } = await bundleAndValidateOpenApi(inputPath)
    const serialized = JSON.stringify(document)

    assert.match(serialized, /"x-ext"/)
    assert.doesNotMatch(serialized, /\.\/Pet\.yaml/)
  })
})

test('bundled OpenAPI hash includes local external reference content', async () => {
  await withTemporaryDirectory(async (directory) => {
    const schemaPath = join(directory, 'Pet.yaml')
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(schemaPath, 'type: string\n')
    await writeFile(
      inputPath,
      `${validOpenApi.replace('paths: {}', '')}paths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: OK\n          content:\n            application/json:\n              schema:\n                $ref: ./Pet.yaml\n`,
    )

    const first = await bundleAndValidateOpenApi(inputPath)
    await writeFile(schemaPath, 'type: integer\n')
    const second = await bundleAndValidateOpenApi(inputPath)

    assert.notEqual(first.openApiSha256, second.openApiSha256)
  })
})

test('bundleAndValidateOpenApi rejects remote references', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(
      inputPath,
      `${validOpenApi.replace('paths: {}', '')}paths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: OK\n          content:\n            application/json:\n              schema:\n                $ref: https://example.com/Pet.yaml\n`,
    )

    await assert.rejects(bundleAndValidateOpenApi(inputPath), /unresolved external references[\s\S]*example\.com/)
  })
})

test('bundleAndValidateOpenApi rejects missing local references', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(
      inputPath,
      `${validOpenApi.replace('paths: {}', '')}paths:\n  /pets:\n    get:\n      responses:\n        '200':\n          description: OK\n          content:\n            application/json:\n              schema:\n                $ref: ./missing.yaml\n`,
    )

    await assert.rejects(bundleAndValidateOpenApi(inputPath), /unresolved external references[\s\S]*missing\.yaml/)
  })
})

test('bundleAndValidateOpenApi rejects invalid OpenAPI', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(inputPath, 'openapi: 3.1.0\npaths: {}\n')

    await assert.rejects(bundleAndValidateOpenApi(inputPath), /OpenAPI validation failed/)
  })
})

test('buildStaticPage is deterministic and keeps input intact', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    const scalarJsPath = join(directory, 'scalar.js')
    const firstOutputPath = join(directory, 'first.html')
    const secondOutputPath = join(directory, 'second.html')
    await writeFile(inputPath, validOpenApi)
    await writeFile(scalarJsPath, 'globalThis.Scalar = { createApiReference: function () {} }')

    await buildStaticPage({ inputPath, outputPath: firstOutputPath, scalarJsPath })
    await buildStaticPage({ inputPath, outputPath: secondOutputPath, scalarJsPath })

    assert.equal(await readFile(firstOutputPath, 'utf8'), await readFile(secondOutputPath, 'utf8'))
    assert.equal(await readFile(inputPath, 'utf8'), validOpenApi)
  })
})

test('buildStaticPage writes info.title.html in the requested working directory', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    const scalarJsPath = join(directory, 'scalar.js')
    await writeFile(inputPath, validOpenApi)
    await writeFile(scalarJsPath, 'globalThis.Scalar = { createApiReference: function () {} }')

    const result = await buildStaticPage({ inputPath, outputDirectory: directory, scalarJsPath })

    assert.equal(result.outputPath, join(directory, 'Test API.html'))
    assert.match(await readFile(result.outputPath, 'utf8'), /<title>Test API<\/title>/)
  })
})

test('buildStaticPage keeps title-derived output inside the working directory', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    const scalarJsPath = join(directory, 'scalar.js')
    await writeFile(inputPath, validOpenApi.replace('Test API', '../Payments/API'))
    await writeFile(scalarJsPath, 'globalThis.Scalar = { createApiReference: function () {} }')

    const result = await buildStaticPage({ inputPath, outputDirectory: directory, scalarJsPath })

    assert.equal(result.outputPath, join(directory, '.._Payments_API.html'))
  })
})

test('buildStaticPage refuses to overwrite its input', async () => {
  await withTemporaryDirectory(async (directory) => {
    const inputPath = join(directory, 'openapi.yaml')
    await writeFile(inputPath, validOpenApi)

    await assert.rejects(
      buildStaticPage({ inputPath, outputPath: inputPath }),
      /Input and output paths must be different/,
    )
  })
})
