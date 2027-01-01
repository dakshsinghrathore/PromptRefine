import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test('manifest.json is valid MV3 with all referenced files existing', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'PromptRefine');
  assert.equal(manifest.background.type, 'module');
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.options_ui.page)));

  // Verify icons exist and have PNG header (16, 32, 48, 128)
  for (const requiredSize of ['16', '32', '48', '128']) {
    assert.ok(manifest.icons[requiredSize], `Missing icon size ${requiredSize} in manifest.icons`);
  }
  for (const [, relPath] of Object.entries(manifest.icons)) {
    const abs = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(abs), `Missing icon: ${relPath}`);
    const sig = fs.readFileSync(abs).subarray(0, 8);
    assert.deepEqual([...sig], [137, 80, 78, 71, 13, 10, 26, 10]);
  }
  for (const svg of ['logo.svg', 'logo-dark.svg', 'logo-light.svg', 'logo-mono-dark.svg', 'logo-mono-light.svg']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'assets', svg)), `Missing SVG brand asset: ${svg}`);
  }

  // Verify content script files exist
  assert.equal(manifest.content_scripts.length, 1);
  for (const jsFile of manifest.content_scripts[0].js) {
    assert.ok(fs.existsSync(path.join(ROOT, jsFile)), `Missing content script: ${jsFile}`);
  }

  // Verify web_accessible_resources exist
  for (const war of manifest.web_accessible_resources) {
    for (const res of war.resources) {
      assert.ok(fs.existsSync(path.join(ROOT, res)), `Missing resource: ${res}`);
    }
  }

  // Verify keyboard shortcut Alt+Shift+P
  assert.equal(manifest.commands['refine-prompt'].suggested_key.default, 'Alt+Shift+P');
});

test('manifest enforces minimum permissions (no <all_urls>)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.ok(!manifest.permissions.includes('<all_urls>'));
  assert.ok(!manifest.permissions.includes('tabs'));
  assert.ok(!manifest.permissions.includes('commands'));
  assert.ok(manifest.commands && manifest.commands['refine-prompt']);
  assert.deepEqual(
    manifest.host_permissions.sort(),
    [
      'https://api.groq.com/*',
      'https://api.sarvam.ai/*',
      'https://generativelanguage.googleapis.com/*',
    ].sort()
  );

  const matches = manifest.content_scripts[0].matches;
  assert.ok(matches.includes('https://gemini.google.com/*'));
  assert.ok(matches.includes('https://chatgpt.com/*'));
  assert.ok(matches.includes('https://claude.ai/*'));
  assert.ok(matches.includes('https://grok.com/*'));
  assert.ok(manifest.content_scripts[0].js.includes('src/content/adapters/grok.js'));
  assert.ok(manifest.web_accessible_resources[0].matches.includes('https://grok.com/*'));
  assert.ok(!matches.includes('<all_urls>'));
});

test('source files contain no hardcoded API keys, eval, or unsafe innerHTML', () => {
  const srcFiles = walkFiles(path.join(ROOT, 'src')).filter((f) => /\.(js|html|css)$/.test(f));
  const keyPatterns = [
    /\bgsk_[A-Za-z0-9]{20,}\b/,
    /\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}\b/,
    /\bAIza[0-9A-Za-z_\-]{30,}\b/,
    /\bghp_[A-Za-z0-9]{30,}\b/,
  ];

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);

    for (const pattern of keyPatterns) {
      assert.equal(pattern.test(content), false, `Potential hardcoded API key in ${rel}`);
    }
    assert.equal(/\beval\s*\(/.test(content), false, `Unsafe eval() in ${rel}`);
    assert.equal(/new\s+Function\s*\(/.test(content), false, `Unsafe new Function() in ${rel}`);
    if (rel.endsWith('.js')) {
      assert.equal(/\.innerHTML\s*=/.test(content), false, `Unsafe innerHTML assignment in ${rel}`);
    }
  }
});

test('adapters never invoke form submit or click send buttons', () => {
  const adapterFiles = walkFiles(path.join(ROOT, 'src', 'content'));
  for (const file of adapterFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.equal(/\.submit\s*\(/.test(content), false, `Unexpected .submit() in ${rel}`);
    assert.equal(/\.click\s*\(\s*\)/.test(content), false, `Unexpected .click() in ${rel}`);
    assert.equal(/KeyboardEvent\(['"]keydown['"][^)]*Enter/i.test(content), false, `Unexpected Enter keydown in ${rel}`);
  }
});
