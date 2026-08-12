#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { buildStaticPage, repositoryRoot, requiredScalarArtifactPaths } from './lib.mjs'

const usage = `Usage: api2scalar <openapi.yaml-or-json>

Validates and bundles a local OpenAPI document, then writes
"\${info.title}.html" in the current directory.
`

export const parseArguments = (argumentsList) => {
  if (argumentsList.length === 1 && (argumentsList[0] === '-h' || argumentsList[0] === '--help')) {
    return { help: true }
  }

  if (argumentsList.length !== 1 || argumentsList[0].startsWith('-')) {
    throw new Error('Usage: api2scalar <openapi.yaml-or-json>')
  }

  return { inputPath: argumentsList[0] }
}

const isRegularFile = async (path) => {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

const artifactsAreReady = async () => (await Promise.all(requiredScalarArtifactPaths.map(isRegularFile))).every(Boolean)

const runScalarBuild = async () => {
  const turboPath = resolve(repositoryRoot, 'node_modules/.bin/turbo')

  if (!(await isRegularFile(turboPath))) {
    throw new Error(`Dependencies are missing. Run \`pnpm install --frozen-lockfile\` once in ${repositoryRoot}.`)
  }

  process.stderr.write('Preparing the local renderer (first run only)...\n')

  await new Promise((resolveBuild, rejectBuild) => {
    const child = spawn(
      turboPath,
      ['--filter', '@scalar/api-reference...', '--filter', '@scalar/openapi-parser...', 'build'],
      {
        cwd: repositoryRoot,
        env: { ...process.env, TURBO_TELEMETRY_DISABLED: '1' },
        stdio: 'inherit',
      },
    )

    child.once('error', rejectBuild)
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolveBuild()
        return
      }

      rejectBuild(new Error(`Renderer build failed${signal ? ` (${signal})` : ` with exit code ${code}`}.`))
    })
  })

  if (!(await artifactsAreReady())) {
    throw new Error('Renderer build finished without producing all required files.')
  }
}

export const main = async (argumentsList = process.argv.slice(2)) => {
  try {
    const options = parseArguments(argumentsList)

    if (options.help) {
      process.stdout.write(usage)
      return 0
    }

    if (!(await artifactsAreReady())) {
      await runScalarBuild()
    }

    const result = await buildStaticPage(options)
    process.stdout.write(`${result.outputPath}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`api2scalar: ${error.message}\n`)

    if (process.env.API2SCALAR_DEBUG === '1' && error.stack) {
      process.stderr.write(`${error.stack}\n`)
    }

    return 1
  }
}

const invokedPath = process.argv[1] ? await realpath(process.argv[1]).catch(() => resolve(process.argv[1])) : undefined
const sourcePath = await realpath(fileURLToPath(import.meta.url))
const isEntrypoint = invokedPath === sourcePath

if (isEntrypoint) {
  process.exitCode = await main()
}
