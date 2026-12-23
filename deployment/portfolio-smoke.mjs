import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { setTimeout as wait } from 'node:timers/promises';

const origin = new URL(process.env.PORTFOLIO_SMOKE_ORIGIN ?? 'https://localhost');
assert.equal(origin.protocol, 'https:');
const password = (await readFile(process.env.PORTFOLIO_PASSWORD_PATH, 'utf8')).trim();
assert.match(password, /^[0-9a-f]{64}$/i);
const ca = process.env.PORTFOLIO_CA_FILE
  ? await readFile(process.env.PORTFOLIO_CA_FILE)
  : undefined;
function fetchAt(path, { method = 'GET', body, session } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, origin),
      {
        method,
        ca,
        timeout: 5000,
        headers: {
          ...(body
            ? {
                'Content-Type': 'application/json',
                Origin: origin.origin,
                'X-TalentFlow-CSRF': '1',
              }
            : {}),
          ...session,
        },
      },
      (res) => {
        const pieces = [];
        res.on('data', (piece) => pieces.push(piece));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(pieces).toString('utf8'),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Portfolio request timed out.')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
async function check(path, status, options) {
  const result = await fetchAt(path, options);
  assert.equal(result.status, status, 'Unexpected status for ' + path);
  return result;
}
const json = (result) => JSON.parse(result.text).data;

await check('/welcome', 200);
await check('/demo', 200);
await check('/portfolio/dashboard-desktop.png', 200);
await check('/_internal/metrics', 404);
await check('/api/v1/health', 200);
await check('/api/v1/ready', 200);
const organizations = '/api/v1/organizations';
await check(organizations, 401);
const login = await check('/api/v1/auth/login', 200, {
  method: 'POST',
  body: { email: 'reviewer@talentflow.example.invalid', password },
});
const cookie = login.headers['set-cookie']?.[0] ?? '';
assert.ok(
  cookie.startsWith('__Host-tf_session=') &&
    cookie.includes('Secure') &&
    cookie.includes('HttpOnly'),
);
const session = { Cookie: cookie.split(';')[0], 'X-TalentFlow-Session': json(login).sessionId };
const workspace = json(await check(organizations, 200, { session })).items[0];
const root = organizations + '/' + workspace.id;
assert.equal(json(await check(root + '/jobs', 200, { session })).items.length, 3);
assert.equal(json(await check(root + '/candidates', 200, { session })).items.length, 6);
const applications = json(await check(root + '/applications', 200, { session })).items;
const withResume = applications.find((row) => row.hasResume);
assert.ok(withResume, 'A seeded application must have a resume.');
const app = root + '/applications/' + withResume.id;
let evidence;
for (let i = 0; i < 30; i++) {
  evidence = json(await check(app + '/resume-analysis', 200, { session })).job;
  if (evidence?.status === 'SUCCEEDED' || evidence?.status === 'FAILED') break;
  await wait(500);
}
assert.equal(evidence?.status, 'SUCCEEDED', 'The offline worker must finish the generated PDF.');
await check(app + '/interviews', 200, { session });
await check(app + '/resume', 401);
await check(app + '/resume', 200, { session });
await check(app + '/resume', 403, { method: 'POST', body: {}, session });
await check(app + '/resume-analysis/retry', 403, { method: 'POST', body: {}, session });
await check('/api/v1/auth/register', 403, { method: 'POST', body: {} });
await check('/api/v1/public/careers/sample/jobs/sample/applications', 403, {
  method: 'POST',
  body: {},
});
await check('/api/v1/auth/logout', 200, { method: 'POST', body: {}, session });
await check(organizations, 401, { session });
console.log(
  'Portfolio HTTPS, probes, access controls, synthetic records and offline worker verified.',
);
