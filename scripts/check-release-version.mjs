#!/usr/bin/env node
/**
 * 校验各端使用同一个三段数字版本和匹配的发布标签。
 *
 * 检查的文件：
 * 1. package.json
 * 2. apps/mobile/package.json
 * 3. apps/mobile/app.json (expo.version)
 * 4. apps/desktop/package.json
 * 5. apps/desktop/src-tauri/Cargo.toml (package.version)
 * 6. apps/desktop/src-tauri/tauri.conf.json (version)
 *
 * 用法：
 *   node scripts/check-release-version.mjs
 *   node scripts/check-release-version.mjs --tag v0.1.10
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function readCargoVersion(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const match = content.match(/^version\s*=\s*"([^"]+)"/m);
  if (!match || !match[1]) {
    throw new Error(`Failed to parse version from Cargo.toml at ${relPath}`);
  }
  return match[1];
}

// 收集所有版本号
const versionSources = [
  { file: 'package.json', version: readJson('package.json').version },
  { file: 'apps/mobile/package.json', version: readJson('apps/mobile/package.json').version },
  { file: 'apps/mobile/app.json', version: readJson('apps/mobile/app.json').expo?.version },
  { file: 'apps/desktop/package.json', version: readJson('apps/desktop/package.json').version },
  { file: 'apps/desktop/src-tauri/Cargo.toml', version: readCargoVersion('apps/desktop/src-tauri/Cargo.toml') },
  { file: 'apps/desktop/src-tauri/tauri.conf.json', version: readJson('apps/desktop/src-tauri/tauri.conf.json').version },
];

const baseVersion = versionSources[0].version;
if (!baseVersion) {
  console.error('❌ Root package.json does not specify a valid version.');
  process.exit(1);
}

// 检查版本号一致性
const mismatches = versionSources.filter((s) => s.version !== baseVersion);
if (mismatches.length > 0) {
  console.error(`❌ Version mismatch detected! Expected base version: ${baseVersion}`);
  for (const source of versionSources) {
    console.error(`   - ${source.file}: ${source.version}`);
  }
  process.exit(1);
}

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(baseVersion)) {
  console.error('Expected a numeric release version, e.g. 0.1.10.');
  process.exit(1);
}

console.log(`✅ Version ${baseVersion} matches across all ${versionSources.length} files.`);

const args = process.argv.slice(2);
const tagIndex = args.indexOf('--tag');
if (tagIndex !== -1 && args[tagIndex + 1]) {
  const tag = args[tagIndex + 1].trim();
  console.log(`\n🔍 Verifying git tag: "${tag}"...`);

  if (!tag.startsWith('v')) {
    console.error(`❌ Release tag must start with "v" (e.g. v${baseVersion}), got: "${tag}"`);
    process.exit(1);
  }

  const tagVersion = tag.slice(1);
  if (tagVersion !== baseVersion) {
    console.error(`❌ Tag version mismatch! Tag is "${tag}" (version: ${tagVersion}), but project files are at "${baseVersion}".`);
    process.exit(1);
  }
}

// 在 GitHub Actions 环境中输出便利变量
if (process.env.GITHUB_OUTPUT) {
  const output = [
    `version=${baseVersion}`,
  ].join('\n');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, output + '\n', 'utf8');
}
