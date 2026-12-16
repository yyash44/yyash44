import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(resolve(root, 'profile/config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set; skipping GitHub data fetch.');
  process.exit(0);
}

const now = new Date();
const from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString();
const to = now.toISOString();
const query = `
  query ProfileData($login: String!, $from: DateTime!, $to: DateTime!, $prQuery: String!, $issueQuery: String!) {
    user(login: $login) {
      login
      name
      followers { totalCount }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount }
          }
        }
      }
      repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, orderBy: { field: UPDATED_AT, direction: DESC }) {
        totalCount
        nodes {
          name
          description
          url
          stargazerCount
          primaryLanguage { name color }
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
          defaultBranchRef {
            target {
              ... on Commit {
                history(first: 5) {
                  nodes { oid messageHeadline committedDate }
                }
              }
            }
          }
        }
      }
    }
    pullRequests: search(query: $prQuery, type: ISSUE, first: 1) { issueCount }
    issues: search(query: $issueQuery, type: ISSUE, first: 1) { issueCount }
  }
`;

const response = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'yyash44-profile-cards'
  },
  body: JSON.stringify({
    query,
    variables: {
      login: config.username,
      from,
      to,
      prQuery: `author:${config.username} type:pr`,
      issueQuery: `author:${config.username} type:issue`
    }
  })
});

if (!response.ok) {
  throw new Error(`GitHub GraphQL request failed (${response.status}): ${await response.text()}`);
}

const payload = await response.json();
if (payload.errors?.length) {
  throw new Error(`GitHub GraphQL query failed: ${payload.errors.map((error) => error.message).join('; ')}`);
}

const result = payload.data?.user;
if (!result) {
  throw new Error(`GitHub user "${config.username}" was not found or is inaccessible.`);
}

const repositories = result.repositories.nodes.map((repository) => ({
  name: repository.name,
  description: repository.description,
  url: repository.url,
  stars: repository.stargazerCount,
  language: repository.primaryLanguage?.name ?? null,
  languageColor: repository.primaryLanguage?.color ?? null,
  languages: repository.languages.edges.map(({ size, node }) => ({ name: node.name, size })),
  commits: repository.defaultBranchRef?.target?.history?.nodes.map((commit) => ({
    hash: commit.oid.slice(0, 7),
    message: commit.messageHeadline,
    date: commit.committedDate
  })) ?? []
}));

const languageSizes = {};
for (const repository of repositories) {
  for (const language of repository.languages) {
    languageSizes[language.name] = (languageSizes[language.name] ?? 0) + language.size;
  }
}

const calendarWeeks = result.contributionsCollection.contributionCalendar.weeks;
const contributions = calendarWeeks.flatMap((week) => week.contributionDays);
const data = {
  fetchedAt: now.toISOString(),
  year: now.getUTCFullYear(),
  user: {
    login: result.login,
    name: result.name,
    followers: result.followers.totalCount
  },
  stats: {
    commits: result.contributionsCollection.totalCommitContributions,
    pullRequests: payload.data.pullRequests.issueCount,
    issues: payload.data.issues.issueCount,
    stars: repositories.reduce((sum, repository) => sum + repository.stars, 0),
    repositories: result.repositories.totalCount
  },
  contributions: {
    total: result.contributionsCollection.contributionCalendar.totalContributions,
    calendar: contributions
  },
  repositories,
  languageSizes
};

const output = resolve(root, 'profile/data/github.json');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(data, null, 2)}\n`);
console.log(`Saved public GitHub data to ${output}`);
