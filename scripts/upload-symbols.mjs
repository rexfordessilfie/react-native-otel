#!/usr/bin/env node
/**
 * react-native-otel — symbol upload CLI
 *
 * Production native crash stacks are raw addresses (iOS) / R8-obfuscated
 * (Android), and JS stacks are bundle offsets. This uploads the symbol
 * artifacts to your symbolication backend so it can resolve `crash.native.*`
 * and JS crash spans server-side. Artifacts are keyed by the same resource
 * identifiers the SDK stamps on every span: `service.name` / `service.version`
 * / `app.build` (plus each dSYM's UUID for iOS).
 *
 * The SDK is backend-agnostic, so the upload target is a plain HTTP endpoint you
 * provide. Each artifact is sent as one `multipart/form-data` POST:
 *   fields: service, serviceVersion, appBuild, platform, type, uuids, filename
 *   file:   the (optionally gzipped) artifact
 * Your collector/receiver stores it and symbolicates on ingest.
 *
 * Usage:
 *   react-native-otel-upload-symbols \
 *     --endpoint https://otel-collector.example/symbols --token "$OTEL_SYMBOLS_TOKEN" \
 *     --service my-app --service-version 1.2.3 --app-build 456 \
 *     --platform ios --dsym ios/build/Build/Products/Release-iphoneos
 *
 *   react-native-otel-upload-symbols --platform android \
 *     --mapping android/app/build/outputs/mapping/release/mapping.txt ...
 *
 *   react-native-otel-upload-symbols --platform js --sourcemap dist/index.android.bundle.map ...
 *
 * Config may also come from env: OTEL_SYMBOLS_ENDPOINT, OTEL_SYMBOLS_TOKEN,
 * OTEL_SERVICE_NAME, OTEL_SERVICE_VERSION, OTEL_APP_BUILD.
 */

import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { parseArgs } from 'node:util';

const execFileP = promisify(execFile);
const gzipP = promisify(gzip);

const HELP = `react-native-otel-upload-symbols — upload symbol artifacts for production crash symbolication

Options:
  --endpoint <url>          Upload endpoint (or env OTEL_SYMBOLS_ENDPOINT)          [required]
  --token <token>          Authorization header value (or env OTEL_SYMBOLS_TOKEN)
  --service <name>         service.name (or env OTEL_SERVICE_NAME)                  [required]
  --service-version <v>    service.version (or env OTEL_SERVICE_VERSION)           [required]
  --app-build <build>      app build number (or env OTEL_APP_BUILD)
  --platform <ios|android|js>                                                       [required]
  --dsym <path>            iOS: a .dSYM, or a dir/.xcarchive containing dSYMs
  --mapping <path>         Android: R8/ProGuard mapping.txt
  --sourcemap <path>       JS: Metro source map (.map)
  --no-gzip                Upload mapping/sourcemap uncompressed
  --dry-run                Print what would be uploaded; make no network calls
  --help                   Show this help
`;

/**
 * Parse argv into a validated options object. Pure (no I/O) so it is unit-testable.
 * @param {string[]} argv process.argv.slice(2)
 * @param {NodeJS.ProcessEnv} env
 */
export function parseCliArgs(argv, env = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      endpoint: { type: 'string' },
      token: { type: 'string' },
      service: { type: 'string' },
      'service-version': { type: 'string' },
      'app-build': { type: 'string' },
      platform: { type: 'string' },
      dsym: { type: 'string' },
      mapping: { type: 'string' },
      sourcemap: { type: 'string' },
      'no-gzip': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });

  if (values.help) {
    return { help: true };
  }

  const opts = {
    endpoint: values.endpoint ?? env.OTEL_SYMBOLS_ENDPOINT,
    token: values.token ?? env.OTEL_SYMBOLS_TOKEN,
    service: values.service ?? env.OTEL_SERVICE_NAME,
    serviceVersion: values['service-version'] ?? env.OTEL_SERVICE_VERSION,
    appBuild: values['app-build'] ?? env.OTEL_APP_BUILD ?? '',
    platform: values.platform,
    dsym: values.dsym,
    mapping: values.mapping,
    sourcemap: values.sourcemap,
    gzip: values['no-gzip'] !== true,
    dryRun: values['dry-run'] === true,
  };

  const errors = [];
  if (!opts.endpoint) errors.push('missing --endpoint (or OTEL_SYMBOLS_ENDPOINT)');
  if (!opts.service) errors.push('missing --service (or OTEL_SERVICE_NAME)');
  if (!opts.serviceVersion)
    errors.push('missing --service-version (or OTEL_SERVICE_VERSION)');
  if (!['ios', 'android', 'js'].includes(opts.platform ?? ''))
    errors.push('missing/invalid --platform (ios|android|js)');
  if (opts.platform === 'ios' && !opts.dsym) errors.push('ios requires --dsym');
  if (opts.platform === 'android' && !opts.mapping)
    errors.push('android requires --mapping');
  if (opts.platform === 'js' && !opts.sourcemap)
    errors.push('js requires --sourcemap');

  if (errors.length) {
    const err = new Error(errors.join('; '));
    err.usage = true;
    throw err;
  }
  return opts;
}

/** Recursively find *.dSYM bundles under a path (or return it if it is one). */
async function findDsyms(inputPath) {
  const st = await stat(inputPath);
  if (inputPath.endsWith('.dSYM')) return [inputPath];
  if (!st.isDirectory()) return [];
  const found = [];
  const walk = async (dir, depth) => {
    if (depth > 4) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.name.endsWith('.dSYM')) found.push(full);
      else if (e.isDirectory()) await walk(full, depth + 1);
    }
  };
  await walk(inputPath, 0);
  return found;
}

/** Extract arch UUIDs from a dSYM via `dwarfdump --uuid`. */
async function dsymUuids(dsymPath) {
  try {
    const { stdout } = await execFileP('dwarfdump', ['--uuid', dsymPath]);
    // Lines look like: UUID: 1234ABCD-... (arm64) /path/to/binary
    return [...stdout.matchAll(/UUID:\s*([0-9A-Fa-f-]{36})/g)].map((m) =>
      m[1].toUpperCase()
    );
  } catch {
    return [];
  }
}

/** Zip a dSYM bundle into tmp using ditto (macOS); returns the zip path. */
async function zipDsym(dsymPath) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rnotel-sym-'));
  const out = path.join(dir, `${path.basename(dsymPath)}.zip`);
  await execFileP('ditto', ['-c', '-k', '--keepParent', dsymPath, out]);
  return out;
}

/** Build the artifact list for the given options (does not upload). */
async function collectArtifacts(opts) {
  const artifacts = [];
  if (opts.platform === 'ios') {
    const dsyms = await findDsyms(opts.dsym);
    if (dsyms.length === 0) {
      throw new Error(`no .dSYM found under ${opts.dsym}`);
    }
    for (const dsym of dsyms) {
      artifacts.push({
        type: 'dsym',
        source: dsym,
        uuids: await dsymUuids(dsym),
        gzip: false,
        zipDir: true,
      });
    }
  } else if (opts.platform === 'android') {
    await stat(opts.mapping); // throws if missing
    artifacts.push({ type: 'proguard', source: opts.mapping, uuids: [], gzip: opts.gzip });
  } else if (opts.platform === 'js') {
    await stat(opts.sourcemap);
    artifacts.push({ type: 'sourcemap', source: opts.sourcemap, uuids: [], gzip: opts.gzip });
  }
  return artifacts;
}

async function uploadOne(opts, artifact) {
  let filePath = artifact.source;
  let filename = path.basename(filePath);
  if (artifact.zipDir) {
    filePath = await zipDsym(artifact.source);
    filename = path.basename(filePath);
  }

  let buffer = await readFile(filePath);
  const headers = {};
  if (artifact.gzip) {
    buffer = await gzipP(buffer);
    filename += '.gz';
    headers['content-encoding'] = 'gzip';
  }

  const form = new FormData();
  form.set('service', opts.service);
  form.set('serviceVersion', opts.serviceVersion);
  form.set('appBuild', String(opts.appBuild ?? ''));
  form.set('platform', opts.platform);
  form.set('type', artifact.type);
  form.set('uuids', artifact.uuids.join(','));
  form.set('filename', filename);
  form.set('file', new Blob([buffer]), filename);

  if (opts.token) headers.authorization = opts.token;

  const res = await fetch(opts.endpoint, { method: 'POST', headers, body: form });
  if (!res.ok) {
    throw new Error(
      `upload failed for ${filename}: ${res.status} ${res.statusText}`
    );
  }
  return { filename, size: buffer.length, uuids: artifact.uuids };
}

async function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2), process.env);
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }

  const artifacts = await collectArtifacts(opts);
  process.stdout.write(
    `[react-native-otel] ${opts.dryRun ? 'DRY RUN — ' : ''}uploading ${artifacts.length} artifact(s) ` +
      `for ${opts.service}@${opts.serviceVersion} (build ${opts.appBuild || 'n/a'}, ${opts.platform}) → ${opts.endpoint}\n`
  );

  for (const artifact of artifacts) {
    const label = `${artifact.type} ${path.basename(artifact.source)}` +
      (artifact.uuids.length ? ` [${artifact.uuids.join(', ')}]` : '');
    if (opts.dryRun) {
      process.stdout.write(`  would upload: ${label}\n`);
      continue;
    }
    const result = await uploadOne(opts, artifact);
    process.stdout.write(
      `  uploaded: ${label} (${(result.size / 1024).toFixed(0)} KB)\n`
    );
  }
  process.stdout.write('[react-native-otel] done\n');
}

// Only run when invoked directly (so helpers can be imported in tests).
const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((err) => {
    process.stderr.write(`error: ${err.message}\n`);
    process.exit(1);
  });
}
