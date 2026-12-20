// Nahrá lokálne zostavenú inštalačku (npm run dist) k vydaniu vX.Y.Z na GitHube – náhrada za workflow
// release.yml, keď GitHub Actions nebeží. Popis vydania vezme z release/notes-X.Y.Z.md (ak existuje).
// Token: GH_TOKEN / GITHUB_TOKEN, súbor .github-token alebo prihlásenie uložené v Gite.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const repo = pkg.repository.url.replace(/^.*github\.com\//, '').replace(/\.git$/, '');
const tag = `v${pkg.version}`;
const exeName = `VIce-CZ-Setup-${pkg.version}.exe`;
const exe = join(root, 'release', exeName);
if (!existsSync(exe)) throw new Error(`Chýba ${exe} – spusti najprv npm run dist.`);
const notesFile = join(root, 'release', `notes-${pkg.version}.md`);
const notes = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : `Inštalačka: ${exeName}`;

const token = readToken();
if (!token) throw new Error('Chýba GitHub token: nastav $env:GH_TOKEN, ulož ho do vice-cz\\.github-token alebo sa prihlás v Gite.');

async function api(method, url, body, type) {
  const res = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'VIce-CZ-publish',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body === undefined ? {} : { 'Content-Type': type ?? 'application/json' }),
    },
    body: body === undefined ? undefined : type ? body : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok && res.status !== 404) throw new Error(`GitHub ${method} ${url}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const meta = { name: `VIce-CZ ${tag}`, body: notes, prerelease: false, make_latest: 'true' };
let rel = await api('GET', `/repos/${repo}/releases/tags/${tag}`);
if (rel.status === 404) rel = await api('POST', `/repos/${repo}/releases`, { tag_name: tag, ...meta });
else rel = await api('PATCH', `/repos/${repo}/releases/${rel.json.id}`, meta);
const release = rel.json;
const old = (await api('GET', `/repos/${repo}/releases/${release.id}/assets?per_page=100`)).json.find((a) => a.name === exeName);
if (old) await api('DELETE', `/repos/${repo}/releases/assets/${old.id}`);
const url = release.upload_url.replace(/\{.*$/, '') + `?name=${encodeURIComponent(exeName)}`;
await api('POST', url, readFileSync(exe), 'application/octet-stream');
console.log(`zverejnené: ${release.html_url} (${exeName})`);

function readToken() {
  const env = process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'];
  if (env && env.trim()) return env.trim();
  const file = join(root, '.github-token');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  try {
    const out = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
    return /^password=(.*)$/m.exec(out)?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}
