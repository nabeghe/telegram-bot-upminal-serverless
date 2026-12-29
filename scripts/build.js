import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { build as viteBuild } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const MAX_MODULE_BYTES = 1048576; // 1 MB Telegram Serverless isolate module limit

function loadEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    vars[key] = val;
  }
  return vars;
}

function detectMiniAppUrl() {
  const credFile = path.join(rootDir, '.tgcloud', 'credentials');
  if (!fs.existsSync(credFile)) return '';
  try {
    const cred = JSON.parse(fs.readFileSync(credFile, 'utf-8'));
    const match = cred.token?.match(/app(\d+):/);
    if (match) return `https://app${match[1]}.tgcloud.ai/`;
  } catch {
    // Ignore unreadable credentials
  }
  return '';
}

function listJsEntrypoints(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => path.join(dir, entry.name));
}

function checkModuleSizes(tgcloudDir) {
  const violations = [];
  const summary = [];

  function walk(dir, prefix = '') {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, rel);
      } else if (entry.name.endsWith('.js')) {
        const size = fs.statSync(fullPath).size;
        summary.push({ rel, size });
        if (size > MAX_MODULE_BYTES) {
          violations.push({ rel, size });
        }
      }
    }
  }

  walk(tgcloudDir);
  for (const item of summary) {
    const kb = (item.size / 1024).toFixed(1);
    const ok = item.size <= MAX_MODULE_BYTES ? 'OK' : 'EXCEEDS 1MB';
    console.log(`  [${ok}] tgcloud/${item.rel} (${kb} KB)`);
  }

  if (violations.length > 0) {
    throw new Error(
      `Telegram Serverless 1 MB isolate limit exceeded by: ${violations.map((v) => v.rel).join(', ')}`,
    );
  }
}

async function buildBot(defineEnv) {
  const schemaPath = path.join(rootDir, 'tgcloud', 'schema.js');
  if (!fs.existsSync(schemaPath)) {
    throw new Error('tgcloud/schema.js not found!');
  }

  const targets = [
    { src: path.join(rootDir, 'src', 'handlers'), out: path.join(rootDir, 'tgcloud', 'handlers') },
    { src: path.join(rootDir, 'src', 'endpoints'), out: path.join(rootDir, 'tgcloud', 'endpoints') },
    { src: path.join(rootDir, 'src', 'tasks'), out: path.join(rootDir, 'tgcloud', 'tasks') },
  ];

  // Clean generated output folders (never touch tgcloud/schema.js)
  for (const t of targets) {
    fs.rmSync(t.out, { recursive: true, force: true });
    fs.mkdirSync(t.out, { recursive: true });
  }
  const libOut = path.join(rootDir, 'tgcloud', 'lib');
  fs.rmSync(libOut, { recursive: true, force: true });
  fs.mkdirSync(libOut, { recursive: true });

  // Rewrite any import of tgcloud/schema.js to external '../schema.js'
  const externalSchemaPlugin = {
    name: 'external-tgcloud-schema',
    setup(build) {
      build.onResolve({ filter: /schema\.js$/ }, (args) => {
        const resolved = path.resolve(args.resolveDir, args.path);
        if (resolved === schemaPath) {
          return { path: '../schema.js', external: true };
        }
        return null;
      });
    },
  };

  for (const t of targets) {
    const entryPoints = listJsEntrypoints(t.src);
    if (entryPoints.length === 0) continue;

    await esbuild.build({
      entryPoints,
      outdir: t.out,
      bundle: true,
      minify: true,
      format: 'esm',
      target: 'es2022',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      external: ['sdk', 'sdk/*', '../schema.js'],
      define: defineEnv,
      plugins: [externalSchemaPlugin],
      legalComments: 'none',
    });
  }

  console.log('\nBot module bundle sizes:');
  checkModuleSizes(path.join(rootDir, 'tgcloud'));
}

async function buildWebapp() {
  const webappRoot = path.join(rootDir, 'src', 'webapp');
  if (!fs.existsSync(path.join(webappRoot, 'index.html'))) {
    console.log('Skipping webapp build (src/webapp/index.html not found).');
    return;
  }
  console.log('\nBuilding Admin Mini App (Vite)...');
  await viteBuild({
    root: webappRoot,
    configFile: path.join(webappRoot, 'vite.config.js'),
    build: {
      outDir: path.join(rootDir, 'dist'),
      emptyOutDir: true,
    },
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const botOnly = args.has('--bot-only');
  const webappOnly = args.has('--webapp-only');

  const envVars = {
    ...loadEnvFile(path.join(rootDir, '.env')),
    ...process.env,
  };

  const miniAppUrl = envVars.MINIAPP_URL || detectMiniAppUrl();
  const defineEnv = {
    'process.env.SUPERADMIN_ID': JSON.stringify(envVars.SUPERADMIN_ID || envVars.DEFAULT_ADMIN_ID || ''),
    'process.env.NAME': JSON.stringify(envVars.NAME || 'Upminal'),
    'process.env.NAME_FA': JSON.stringify(envVars.NAME_FA || envVars.NAME || 'آپمینال'),
    'process.env.NAME_EN': JSON.stringify(envVars.NAME_EN || envVars.NAME || 'Upminal'),
    'process.env.MINIAPP_URL': JSON.stringify(miniAppUrl),
    'process.env.DEFAULT_LANG': JSON.stringify(envVars.DEFAULT_LANG || 'fa'),
    'process.env.POLL_INTERVAL_SECONDS': JSON.stringify(envVars.POLL_INTERVAL_SECONDS || '2'),
    'process.env.MAX_BOTS_PER_USER': JSON.stringify(envVars.MAX_BOTS_PER_USER || '3'),
    'process.env.DEFAULT_AUTO_DELETE_SECONDS': JSON.stringify(envVars.DEFAULT_AUTO_DELETE_SECONDS || '30'),
    'process.env.FACTORY_RESET_PASSWORD': JSON.stringify(envVars.FACTORY_RESET_PASSWORD || ''),
  };

  console.log('Starting Upminal Serverless build...');
  if (!webappOnly) {
    await buildBot(defineEnv);
  }
  if (!botOnly) {
    await buildWebapp();
  }
  console.log('\nBuild completed successfully.');
}

main().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
