import test from 'node:test';
import assert from 'node:assert/strict';
import { collectLanguages, renderTopLangs } from '../lib/langs.js';
import { makeHandler } from '../api/top-langs.js';

const now = new Date('2026-12-04T09:30:00Z');

function responseMock() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

test('collectLanguages aggregates all languages across paginated repositories', async () => {
  const pages = [
    {
      viewer: { login: 'Jaclyn25' },
      user: {
        repositories: {
          nodes: [
            {
              languages: {
                edges: [
                  { size: 600, node: { name: 'C#', color: '#178600' } },
                  { size: 200, node: { name: 'HTML', color: '#e34c26' } },
                ],
              },
            },
          ],
          pageInfo: { hasNextPage: true, endCursor: 'page2' },
        },
      },
    },
    {
      user: {
        repositories: {
          nodes: [
            {
              languages: {
                edges: [
                  { size: 400, node: { name: 'C#', color: '#178600' } },
                  { size: 300, node: { name: 'TypeScript', color: '#3178c6' } },
                  { size: 100, node: { name: 'CSS', color: '#563d7c' } },
                  { size: 50, node: { name: 'Dart', color: '#00B4AB' } },
                  { size: 25, node: { name: 'TSQL', color: null } },
                ],
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    },
  ];

  const calls = [];
  const github = async (query, variables) => {
    calls.push({ query, variables });
    return pages.shift();
  };

  const result = await collectLanguages(github, 'Jaclyn25', now);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].variables.after, 'page2');
  assert.equal(result.totalSize, 1675);
  assert.deepEqual(
    result.languages.map(l => l.name),
    ['C#', 'TypeScript', 'HTML', 'CSS', 'Dart', 'TSQL'],
  );
  assert.equal(result.languages[0].size, 1000);
  assert.equal(result.languages[5].color, '#858585');
});

test('collectLanguages rejects tokens belonging to another user', async () => {
  const data = {
    viewer: { login: 'other-user' },
    user: { repositories: { nodes: [], pageInfo: { hasNextPage: false } } },
  };
  await assert.rejects(collectLanguages(async () => data, 'Jaclyn25', now), /profile owner/);
});

test('renderTopLangs caps at top 10 languages with fixed 186px height and escapes XML', () => {
  const langs = [
    { name: 'C#', color: '#178600', size: 500, percent: 50 },
    { name: 'TypeScript', color: '#3178c6', size: 200, percent: 20 },
    { name: 'HTML', color: '#e34c26', size: 100, percent: 10 },
    { name: 'CSS', color: '#563d7c', size: 80, percent: 8 },
    { name: 'JavaScript', color: '#f1e05a', size: 60, percent: 6 },
    { name: 'Dart', color: '#00B4AB', size: 30, percent: 3 },
    { name: 'Python', color: '#3572A5', size: 15, percent: 1.5 },
    { name: 'PHP', color: '#4F5D95', size: 10, percent: 1 },
    { name: 'SCSS', color: '#c6538c', size: 3, percent: 0.3 },
    { name: 'A&B', color: '#858585', size: 1, percent: 0.02 },
    { name: 'Procfile', color: '#3B2F63', size: 1, percent: 0.01 },
  ];
  const svg = renderTopLangs({ totalSize: 1000, languages: langs });
  assert.match(svg, /height="186"/);
  assert.match(svg, /Most Used Languages/);
  assert.match(svg, /Dart 3\.0%/);
  assert.match(svg, /A&amp;B &lt;0\.1%/);
  assert.doesNotMatch(svg, /Procfile/);
});

test('top-langs handler caches successful SVG and never leaks errors on failure', async () => {
  const okRes = responseMock();
  await makeHandler({
    env: { GITHUB_TOKEN: 'secret-token' },
    now: () => now,
    fetcher: async () => ({
      ok: true,
      json: async () => ({
        data: {
          viewer: { login: 'Jaclyn25' },
          user: {
            repositories: {
              nodes: [
                {
                  languages: {
                    edges: [{ size: 500, node: { name: 'C#', color: '#178600' } }],
                  },
                },
              ],
              pageInfo: { hasNextPage: false },
            },
          },
        },
      }),
    }),
  })({ method: 'GET', url: '/api/top-langs?username=someone-else' }, okRes);

  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.headers['Vercel-CDN-Cache-Control'], 'public, s-maxage=300');
  assert.match(okRes.body, /C# 100\.0%/);
  assert.doesNotMatch(okRes.body, /secret-token|someone-else/);

  const errRes = responseMock();
  await makeHandler({
    env: { GITHUB_TOKEN: 'secret-token' },
    fetcher: async () => {
      throw new Error('secret-token private-repo');
    },
  })({ method: 'GET' }, errRes);

  assert.equal(errRes.statusCode, 503);
  assert.equal(errRes.headers['Cache-Control'], 'no-store');
  assert.doesNotMatch(errRes.body, /secret-token|private-repo/);
});
