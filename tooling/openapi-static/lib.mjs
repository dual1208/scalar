import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const toolDirectory = dirname(fileURLToPath(import.meta.url))
export const repositoryRoot = resolve(toolDirectory, '../..')

export const defaultScalarBundlePath = resolve(repositoryRoot, 'packages/api-reference/dist/browser/standalone.js')

const jsonMagicBundlePath = resolve(repositoryRoot, 'packages/json-magic/dist/bundle/index.js')
const jsonMagicNodePluginsPath = resolve(repositoryRoot, 'packages/json-magic/dist/bundle/plugins/node.js')
const openApiParserPath = resolve(repositoryRoot, 'packages/openapi-parser/dist/index.js')
const scalarPackagePath = resolve(repositoryRoot, 'packages/api-reference/package.json')

export const requiredScalarArtifactPaths = [
  defaultScalarBundlePath,
  jsonMagicBundlePath,
  jsonMagicNodePluginsPath,
  openApiParserPath,
]

const systemFontCss = `:root {
  --scalar-font: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --scalar-font-code: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}`

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const serializeForInlineScript = (value) =>
  JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')

const escapeInlineBundle = (value) => value.replace(/<\/script/giu, '<\\/script')

const assertRegularFile = async (path, label) => {
  let fileStat

  try {
    fileStat = await stat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`${label} does not exist: ${path}`)
    }

    throw error
  }

  if (!fileStat.isFile()) {
    throw new Error(`${label} is not a regular file: ${path}`)
  }
}

const loadOpenApiToolchain = async () => {
  const requiredArtifacts = [jsonMagicBundlePath, jsonMagicNodePluginsPath, openApiParserPath]

  try {
    await Promise.all(requiredArtifacts.map((path) => assertRegularFile(path, 'Required Scalar build artifact')))
  } catch {
    throw new Error('Scalar OpenAPI tooling is not built. Run `pnpm openapi:static:prepare` once, then retry.')
  }

  const [{ bundle }, { parseJson, parseYaml, readFiles }, { validate }] = await Promise.all([
    import(pathToFileURL(jsonMagicBundlePath).href),
    import(pathToFileURL(jsonMagicNodePluginsPath).href),
    import(pathToFileURL(openApiParserPath).href),
  ])

  return { bundle, parseJson, parseYaml, readFiles, validate }
}

const formatValidationErrors = (errors = []) =>
  errors
    .map((error) => {
      const path = Array.isArray(error.path) && error.path.length > 0 ? `/${error.path.join('/')}: ` : ''
      return `  - ${path}${error.message}`
    })
    .join('\n')

export const bundleAndValidateOpenApi = async (inputPath) => {
  const absoluteInputPath = resolve(inputPath)
  await assertRegularFile(absoluteInputPath, 'OpenAPI input')

  const { bundle, parseJson, parseYaml, readFiles, validate } = await loadOpenApiToolchain()
  const unresolvedReferences = new Set()

  let document

  try {
    document = await bundle(absoluteInputPath, {
      hooks: {
        onResolveError: (node) => unresolvedReferences.add(String(node.$ref)),
      },
      plugins: [readFiles(), parseJson(), parseYaml()],
      treeShake: true,
      urlMap: false,
    })
  } catch (error) {
    throw new Error(`Could not parse or bundle ${absoluteInputPath}: ${error.message}`)
  }

  if (unresolvedReferences.size > 0) {
    throw new Error(
      `OpenAPI contains unresolved external references:\n${[...unresolvedReferences]
        .sort()
        .map((reference) => `  - ${reference}`)
        .join('\n')}`,
    )
  }

  const validation = await validate(document)

  if (!validation.valid) {
    throw new Error(`OpenAPI validation failed:\n${formatValidationErrors(validation.errors)}`)
  }

  return {
    document,
    inputPath: absoluteInputPath,
    openApiSha256: sha256(JSON.stringify(document)),
    title: document.info.title,
  }
}

export const renderStaticHtml = ({
  document,
  layout = 'modern',
  scalarJs,
  scalarSha256 = sha256(scalarJs),
  scalarVersion = 'unknown',
  openApiSha256,
  theme = 'default',
  title,
  tryIt = false,
}) => {
  const configuration = {
    _integration: 'html',
    content: document,
    customCss: systemFontCss,
    hideTestRequestButton: !tryIt,
    layout,
    persistAuth: false,
    proxyUrl: '',
    theme,
  }

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="generator" content="scalar-openapi-static" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body>
    <div id="app"></div>
    <!-- openapi-sha256=${openApiSha256}; scalar=${scalarVersion}; scalar-js-sha256=${scalarSha256} -->
    <script type="text/javascript">
${escapeInlineBundle(scalarJs)}
    </script>
    <script type="text/javascript">
      Scalar.createApiReference('#app', ${serializeForInlineScript(configuration)})
    </script>
  </body>
</html>
`
}

export const outputFilenameFromTitle = (title) => {
  const safeTitle = title
    .normalize('NFC')
    .trim()
    .replace(/[\u0000-\u001f<>:"/\\|?*]/gu, '_')
    .replace(/[ .]+$/gu, '')

  if (!safeTitle || safeTitle === '.' || safeTitle === '..') {
    return 'API.html'
  }

  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(safeTitle)) {
    return `_${safeTitle}.html`
  }

  return `${safeTitle}.html`
}

const writeAtomically = async (outputPath, content) => {
  const outputDirectory = dirname(outputPath)
  await mkdir(outputDirectory, { recursive: true })

  try {
    const outputStat = await lstat(outputPath)
    if (outputStat.isDirectory()) {
      throw new Error(`Output path is a directory: ${outputPath}`)
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw error
    }
  }

  const temporaryPath = resolve(outputDirectory, `.${basename(outputPath)}.${process.pid}.${randomUUID()}.tmp`)

  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, outputPath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

export const buildStaticPage = async ({
  inputPath,
  layout = 'modern',
  outputDirectory = process.cwd(),
  outputPath,
  scalarJsPath = defaultScalarBundlePath,
  theme = 'default',
  title,
  tryIt = false,
}) => {
  const absoluteInputPath = resolve(inputPath)
  const absoluteScalarJsPath = resolve(scalarJsPath)

  await assertRegularFile(absoluteScalarJsPath, 'Scalar standalone bundle')

  const [{ document, openApiSha256, title: documentTitle }, scalarJs, scalarPackage] = await Promise.all([
    bundleAndValidateOpenApi(absoluteInputPath),
    readFile(absoluteScalarJsPath, 'utf8'),
    readFile(scalarPackagePath, 'utf8').then(JSON.parse),
  ])

  const absoluteOutputPath = outputPath
    ? resolve(outputPath)
    : resolve(outputDirectory, outputFilenameFromTitle(documentTitle))

  if (absoluteInputPath === absoluteOutputPath) {
    throw new Error('Input and output paths must be different.')
  }

  const scalarSha256 = sha256(scalarJs)
  const html = renderStaticHtml({
    document,
    layout,
    scalarJs,
    scalarSha256,
    scalarVersion: scalarPackage.version,
    openApiSha256,
    theme,
    title: title ?? documentTitle,
    tryIt,
  })

  await writeAtomically(absoluteOutputPath, html)

  return {
    bytes: Buffer.byteLength(html),
    outputPath: absoluteOutputPath,
    scalarSha256,
    scalarVersion: scalarPackage.version,
    openApiSha256,
    title: title ?? documentTitle,
  }
}
