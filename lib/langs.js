import { escapeXml } from './stats.js';

const REPOSITORIES_WITH_LANGUAGES = `repositories(
  first: 100
  ownerAffiliations: [OWNER]
  isFork: false
  after: $after
) {
  nodes {
    languages(first: 100, orderBy: { field: SIZE, direction: DESC }) {
      edges {
        size
        node {
          name
          color
        }
      }
    }
  }
  pageInfo {
    hasNextPage
    endCursor
  }
}`;

/**
 * Collects aggregate language byte counts across all non-fork owned repositories
 * (both public and authorized private) for the verified token owner.
 */
export async function collectLanguages(github, username, now = new Date()) {
  const initial = await github(
    `query($login:String!,$after:String) {
      viewer { login }
      user(login:$login) {
        ${REPOSITORIES_WITH_LANGUAGES}
      }
    }`,
    { login: username, after: null },
  );

  if (!initial.user || initial.viewer.login.toLowerCase() !== username.toLowerCase()) {
    throw new Error('Token must belong to the profile owner');
  }

  const totals = new Map();
  let repositories = initial.user.repositories;
  const cursors = new Set();

  while (true) {
    for (const repo of repositories.nodes || []) {
      for (const edge of repo.languages?.edges || []) {
        const name = edge?.node?.name;
        const size = edge?.size;
        if (!name || !Number.isFinite(size) || size <= 0) continue;
        const existing = totals.get(name);
        if (existing) {
          existing.size += size;
          if (!existing.color && edge.node.color) existing.color = edge.node.color;
        } else {
          totals.set(name, {
            name,
            color: edge.node.color || '#858585',
            size,
          });
        }
      }
    }

    if (!repositories.pageInfo.hasNextPage) break;
    const cursor = repositories.pageInfo.endCursor;
    if (!cursor || cursors.has(cursor)) throw new Error('Invalid repository pagination');
    cursors.add(cursor);

    const next = await github(
      `query($login:String!,$after:String) {
        user(login:$login) { ${REPOSITORIES_WITH_LANGUAGES} }
      }`,
      { login: username, after: cursor },
    );
    repositories = next.user.repositories;
  }

  const languages = [...totals.values()].sort(
    (a, b) => b.size - a.size || a.name.localeCompare(b.name),
  );
  const totalSize = languages.reduce((sum, lang) => sum + lang.size, 0);

  return {
    totalSize,
    languages: languages.map(lang => ({
      ...lang,
      percent: totalSize > 0 ? (lang.size / totalSize) * 100 : 0,
    })),
    updatedAt: now.toISOString(),
  };
}

const MAX_LANGUAGES = 10;

function formatPercent(percent) {
  if (percent > 0 && percent < 0.05) return '<0.1%';
  return `${percent.toFixed(1)}%`;
}

/**
 * Renders a compact SVG card displaying the top languages (up to 10) with a
 * stacked progress bar and a 2-column legend matching the profile stats theme.
 */
export function renderTopLangs(data) {
  const { languages = [], totalSize = 0 } = data;
  const visible = languages.slice(0, MAX_LANGUAGES);
  const visibleTotal = visible.reduce((sum, lang) => sum + lang.size, 0);
  const width = 400;
  const barX = 22;
  const barY = 42;
  const barWidth = width - barX * 2;
  const barHeight = 8;
  const height = 186;

  if (visible.length === 0 || totalSize <= 0 || visibleTotal <= 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
  <title id="title">Most Used Languages</title>
  <desc id="desc">No language data available across owned repositories.</desc>
  <rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="5" fill="#141321" stroke="#e4e2e2"/>
  <g font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="600">
    <text x="22" y="28" fill="#fe428e" font-size="18">Most Used Languages</text>
    <text x="22" y="74" fill="#a9fef7">No language data available yet.</text>
  </g>
</svg>`;
  }

  let cursorX = barX;
  const segments = visible.map((lang, index) => {
    const isLast = index === visible.length - 1;
    const segWidth = isLast
      ? Math.max(0, barX + barWidth - cursorX)
      : (lang.size / visibleTotal) * barWidth;
    const rect = `<rect x="${cursorX.toFixed(2)}" y="${barY}" width="${segWidth.toFixed(2)}" height="${barHeight}" fill="${escapeXml(lang.color)}"/>`;
    cursorX += segWidth;
    return rect;
  }).join('');

  const items = visible.map((lang, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = col === 0 ? 22 : 210;
    const y = 74 + row * 22;
    const pct = formatPercent(lang.percent);
    return `<g transform="translate(${x}, ${y})">
      <circle cx="5" cy="-4" r="5" fill="${escapeXml(lang.color)}"/>
      <text x="16" y="0" fill="#a9fef7">${escapeXml(lang.name)} ${escapeXml(pct)}</text>
    </g>`;
  }).join('');

  const descSummary = visible
    .map(lang => `${lang.name} ${formatPercent(lang.percent)}`)
    .join(', ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
  <title id="title">Most Used Languages</title>
  <desc id="desc">Top language distribution across public and authorized private repositories: ${escapeXml(descSummary)}.</desc>
  <defs>
    <clipPath id="lang-bar-clip">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="4"/>
    </clipPath>
  </defs>
  <rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="5" fill="#141321" stroke="#e4e2e2"/>
  <g font-family="Segoe UI,Arial,sans-serif" font-size="12" font-weight="600">
    <text x="22" y="28" fill="#fe428e" font-size="18">Most Used Languages</text>
    <g clip-path="url(#lang-bar-clip)">
      ${segments}
    </g>
    ${items}
  </g>
</svg>`;
}
