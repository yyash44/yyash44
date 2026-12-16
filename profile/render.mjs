import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(resolve(root, 'profile/config.json'), 'utf8'));
const fontPath = resolve(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2');
const fontSource = await readFile(fontPath);
const outputDirectory = resolve(root, 'profile/cards');
const today = new Date();
const currentYear = today.getUTCFullYear();

if (config.about.length !== 4 || config.projects.length !== 4 || config.links.length !== 4) {
  throw new Error('config.json must define exactly four about entries, projects, and links.');
}
if (config.stack.length > 16) {
  throw new Error('config.json stack must contain no more than 16 tools.');
}

let fetchedData;
try {
  fetchedData = JSON.parse(await readFile(resolve(root, 'profile/data/github.json'), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const sampleData = !fetchedData;
const data = fetchedData ?? createSampleData();
await mkdir(outputDirectory, { recursive: true });

function createSampleData() {
  const end = new Date(Date.UTC(currentYear, today.getUTCMonth(), today.getUTCDate()));
  const start = new Date(Date.UTC(currentYear, 0, 1));
  const calendar = [];
  for (let date = start; date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.getUTCDay();
    const n = Math.floor((date.getTime() - start.getTime()) / 86400000);
    const count = (n * 17 + day * 11) % 9 < 4 ? (n * 7 + day * 3) % 6 + 1 : 0;
    calendar.push({ date: date.toISOString().slice(0, 10), contributionCount: count });
  }
  return {
    year: currentYear,
    stats: { commits: 84, pullRequests: 12, issues: 9, stars: 21, repositories: 6 },
    contributions: { total: calendar.reduce((sum, day) => sum + day.contributionCount, 0), calendar },
    languageSizes: { JavaScript: 54, TypeScript: 25, HTML: 12, CSS: 9 }
  };
}

function xml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function hash(value) {
  return createHash('sha1').update(value).digest('hex').slice(0, 7);
}

function text(value, x, y, size, fill, extra = '') {
  return `<text class="txt" x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${xml(value)}</text>`;
}

function rect(x, y, width, height, fill, radius = 0, extra = '') {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" ${extra}/>`;
}

function animatedRect(x, y, width, height, fill, radius, index, extra = '', delay = index * 0.004) {
  return rect(x, y, width, height, fill, radius, `class="motion" style="animation-delay:${delay.toFixed(3)}s" ${extra}`);
}

function cardShell(width, height, palette, body) {
  const visibleText = [...body.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
    .map((match) => match[1]
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>'))
    .join(' ');
  const subset = awaitableSubset(visibleText);
  return subset.then((font) => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
  <title>${xml(config.name)} profile card</title>
  <defs>
    <linearGradient id="sweep-gradient" x1="0" x2="1">
      <stop offset="0" stop-color="${palette.squares[3]}" stop-opacity="0"/>
      <stop offset="0.5" stop-color="${palette.squares[4]}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${palette.squares[3]}" stop-opacity="0"/>
    </linearGradient>
    <style><![CDATA[
      @font-face{font-family:JetBrainsMono;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:400}
      .txt{font-family:JetBrainsMono,monospace}
      .motion,.flip{transform-box:fill-box;transform-origin:center}
      .motion{animation:tile-cycle 12s ease-in-out infinite}
      .flip{animation:flip-cycle 12s ease-in-out infinite}
      .streak-highlight{animation:streak-cycle 12s ease-in-out infinite}
      .sweep{animation:sweep-cycle 12s ease-in-out infinite}
      @keyframes tile-cycle{0%,53%,100%{opacity:1;transform:translateY(0)}61%{opacity:.08;transform:translateY(-3px)}69%{opacity:.08;transform:translateY(2px)}88%{opacity:1;transform:translateY(0)}}
      @keyframes flip-cycle{0%,53%,100%{opacity:1;transform:rotateY(0deg)}61%{opacity:0;transform:rotateY(90deg)}69%{opacity:0;transform:rotateY(90deg)}88%{opacity:1;transform:rotateY(0deg)}}
      @keyframes streak-cycle{0%,53%,100%{opacity:.7}61%,69%{opacity:0}88%{opacity:.9}}
      @keyframes sweep-cycle{0%,54%{opacity:0;transform:translateX(-220px)}62%{opacity:.7;transform:translateX(900px)}68%,100%{opacity:0;transform:translateX(900px)}}
      @media(prefers-reduced-motion:reduce){.motion,.flip,.streak-highlight,.sweep{animation:none!important;opacity:1!important;transform:none!important}}
    ]]></style>
  </defs>
  ${rect(0, 0, width, height, palette.card, 22)}
  ${rect(1, 1, width - 2, height - 2, 'none', 21, `stroke="${palette.border}" stroke-width="2"`)}
  ${body}
</svg>
`);
}

function awaitableSubset(visibleText) {
  const characters = [...new Set(visibleText || ' ')]
    .filter((character) => character.codePointAt(0) <= 0xFFFF)
    .join('');
  return subsetFont(fontSource, characters, { targetFormat: 'woff2' })
    .then((buffer) => buffer.toString('base64'));
}

function iconMarkup(iconName, x, y, size, color) {
  const icon = simpleIcons[iconName];
  if (icon?.path) {
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="${color}" d="${icon.path}"/></svg>`;
  }
  if (iconName === 'linkedinLine') {
    return `<g fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <rect x="${x + size * 0.12}" y="${y + size * 0.12}" width="${size * 0.76}" height="${size * 0.76}" rx="${size * 0.12}"/>
      <circle cx="${x + size * 0.34}" cy="${y + size * 0.34}" r="${size * 0.045}" fill="${color}"/>
      <path d="M${x + size * 0.34} ${y + size * 0.47}v${size * 0.22}M${x + size * 0.49} ${y + size * 0.69}v-${size * 0.22}a${size * 0.11} ${size * 0.11} 0 0 1 ${size * 0.22} 0v${size * 0.22}"/>
    </g>`;
  }
  return `<g fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="${x + size * 0.15}" y="${y + size * 0.2}" width="${size * 0.7}" height="${size * 0.6}" rx="${size * 0.12}"/>
    <path d="M${x + size * 0.18} ${y + size * 0.26}l${size * 0.32} ${size * 0.26} ${size * 0.32}-${size * 0.26}"/>
  </g>`;
}

function languageColor(language, fallback) {
  const repoLanguage = data.repositories?.find((repo) => repo.language === language);
  return repoLanguage?.languageColor ?? fallback;
}

async function avatarPixels() {
  const file = resolve(root, config.avatar);
  const image = sharp(file);
  const metadata = await image.metadata();
  const side = Math.min(metadata.width, metadata.height, 640);
  const left = Math.floor((metadata.width - side) / 2);
  const top = Math.floor(Math.max(0, metadata.height * 0.015));
  const cropSide = Math.min(side, metadata.height - top);
  const { data: pixels } = await image
    .extract({ left, top, width: cropSide, height: cropSide })
    .resize(40, 40, { fit: 'cover' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return pixels;
}

function blendHex(a, b, amount) {
  const start = [1, 3, 5].map((offset) => parseInt(a.slice(offset, offset + 2), 16));
  const end = [1, 3, 5].map((offset) => parseInt(b.slice(offset, offset + 2), 16));
  return `#${start.map((value, index) => Math.round(value + (end[index] - value) * amount).toString(16).padStart(2, '0')).join('')}`;
}

function sevenPortraitShades(palette) {
  const stops = [...palette.squares].reverse();
  return Array.from({ length: 7 }, (_, index) => {
    const position = index / 6 * (stops.length - 1);
    const low = Math.floor(position);
    return blendHex(stops[low], stops[Math.min(low + 1, stops.length - 1)], position - low);
  });
}

const glyphs = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100']
};

async function buildHeader(palette) {
  const pixels = await avatarPixels();
  const portraitColors = sevenPortraitShades(palette);
  const cell = 8;
  const gap = 2;
  const startX = 58;
  const startY = 10;
  let body = text('CONTRIBUTION PORTRAIT', 58, 405, 11, palette.secondary);
  for (let row = 0; row < 40; row++) {
    for (let column = 0; column < 40; column++) {
      const dx = (column + 0.5 - 20) / 20;
      const dy = (row + 0.5 - 20) / 20;
      const insideFace = (dx * dx) / 0.9 + (dy * dy) / 1.0 <= 1;
      const brightness = pixels[row * 40 + column];
      const shade = Math.min(6, Math.floor((brightness / 256) * 7));
      const fill = insideFace ? portraitColors[shade] : palette.card;
      body += animatedRect(startX + column * (cell + gap), startY + row * (cell + gap), cell, cell, fill, 2, row * 40 + column);
    }
  }

  const graphX = 580;
  const graphY = 60;
  const graphCell = 8;
  const graphGap = 7;
  let squareIndex = 0;
  for (let row = 0; row < 19; row++) {
    for (let column = 0; column < 39; column++) {
      const seed = (column * 31 + row * 17 + 13) % 23;
      const fill = seed < 4 ? palette.squares[seed] : palette.border;
      body += animatedRect(graphX + column * (graphCell + graphGap), graphY + row * (graphCell + graphGap), graphCell, graphCell, fill, 2, squareIndex++);
    }
  }

  const pixelName = config.name.toUpperCase();
  const pixelCell = 9;
  const pixelGap = 3;
  const nameX = 610;
  const nameY = 145;
  let charOffset = 0;
  let characterIndex = 0;
  for (const character of pixelName) {
    const characterDelay = characterIndex * 0.12;
    if (character !== ' ') {
      const glyph = glyphs[character];
      if (!glyph) throw new Error(`No 5x7 pixel glyph is defined for "${character}".`);
      for (let row = 0; row < 7; row++) {
        for (let column = 0; column < 5; column++) {
          if (glyph[row][column] === '1') {
            body += animatedRect(nameX + charOffset + column * (pixelCell + 2), nameY + row * (pixelCell + 2), pixelCell, pixelCell, palette.squares[4], 2, row * 5 + column, '', characterDelay + column * 0.008);
          }
        }
      }
    }
    characterIndex++;
    charOffset += 5 * (pixelCell + 2) + pixelGap;
  }
  body += `<rect class="sweep" x="${nameX - 18}" y="${nameY - 16}" width="${charOffset}" height="124" fill="url(#sweep-gradient)" pointer-events="none"/>`;
  body += text(config.role, 610, 300, 17, palette.text);
  body += text(config.location, 610, 337, 15, palette.secondary);
  body += text('FULL-STACK / WEB / PRODUCT', 610, 380, 11, palette.secondary);
  return body;
}

function buildAbout(palette) {
  let body = text('git log --graph --oneline', 54, 53, 16, palette.secondary);
  body += text(`PROFILE / ${config.username}`, 1000, 53, 12, palette.secondary);
  body += `<path d="M76 84v176" fill="none" stroke="${palette.squares[2]}" stroke-width="3"/>`;
  const dates = ['TODAY', 'THIS WEEK', 'LAST MONTH', '2024'];
  config.about.forEach((message, index) => {
    const y = 104 + index * 49;
    const commitHash = hash(`${message}:${dates[index]}`);
    body += animatedRect(68, y - 10, 17, 17, palette.squares[Math.min(4, index + 1)], 3, index);
    body += text(commitHash, 110, y + 3, 13, palette.squares[4]);
    body += text(message, 202, y + 3, 15, palette.text);
    body += text(dates[index], 1080, y + 3, 11, palette.secondary, 'text-anchor="end"');
    if (index === 0) body += text('(HEAD -> main)', 900, y + 3, 11, palette.squares[4], 'text-anchor="end"');
  });
  return body;
}

function buildStack(palette) {
  let body = text('TOOLS I REACH FOR', 50, 48, 14, palette.secondary);
  const columns = 8;
  const tileWidth = 140;
  const tileHeight = 99;
  const horizontalGap = 14;
  const verticalGap = 16;
  const startX = 48;
  const startY = 70;
  config.stack.forEach((tool, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const x = startX + column * (tileWidth + horizontalGap);
    const y = startY + row * (tileHeight + verticalGap);
    const tileColor = palette.squares[(index % 3) + 1];
    body += `<g class="flip" style="animation-delay:${(index * 0.12).toFixed(2)}s">`;
    body += rect(x, y, tileWidth, tileHeight, palette.card, 12, `stroke="${palette.border}" stroke-width="1.5"`);
    body += rect(x + 12, y + 12, 116, 45, tileColor, 8);
    body += iconMarkup(tool.icon, x + 56, y + 19, 32, palette.card);
    body += text(tool.name, x + tileWidth / 2, y + 81, 12, palette.text, 'text-anchor="middle"');
    body += '</g>';
  });
  return body;
}

function buildStats(palette) {
  const width = 630;
  const height = 330;
  const metrics = [
    ['COMMITS', data.stats.commits],
    ['PULLS', data.stats.pullRequests],
    ['ISSUES', data.stats.issues],
    ['STARS', data.stats.stars],
    ['REPOS', data.stats.repositories]
  ];
  const maximum = Math.max(1, ...metrics.map(([, value]) => Number(value) || 0));
  let body = text('BUILD METRICS', 34, 43, 14, palette.secondary);
  if (sampleData) body += text('SAMPLE DATA', 595, 43, 10, palette.squares[3], 'text-anchor="end"');
  metrics.forEach(([label, rawValue], index) => {
    const value = Number(rawValue) || 0;
    const x = 35 + index * 116;
    const towerHeight = 35 + Math.log1p(value) / Math.log1p(maximum) * 108;
    const top = 233 - towerHeight;
    body += text(String(value), x + 34, top - 12, 14, palette.text, 'text-anchor="middle"');
    const blocks = Math.max(2, Math.ceil(towerHeight / 13));
    for (let block = 0; block < blocks; block++) {
      body += animatedRect(x + 8, 233 - (block + 1) * 13, 52, 10, palette.squares[Math.min(4, 1 + Math.floor(block / Math.max(1, blocks / 4)))], 2, index * 30 + block);
    }
    body += text(label, x + 34, 260, 9, palette.secondary, 'text-anchor="middle"');
  });
  body += `<path d="M28 235h565" stroke="${palette.border}" stroke-width="2"/>`;
  body += text('Counts are public GitHub totals; commits are year-to-date.', 32, 294, 10, palette.secondary);
  return body;
}

function percentageEntries(languageSizes) {
  const entries = Object.entries(languageSizes ?? {})
    .map(([name, value]) => [name, Number(value)])
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, size]) => sum + size, 0);
  if (!total) return [];
  const percents = entries.map(([name, size]) => {
    const exact = size / total * 100;
    return { name, size, percent: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let missing = 100 - percents.reduce((sum, item) => sum + item.percent, 0);
  [...percents].sort((a, b) => b.remainder - a.remainder).forEach((item) => {
    if (missing > 0) {
      item.percent++;
      missing--;
    }
  });
  return percents;
}

function buildLanguages(palette) {
  const width = 630;
  const languageData = percentageEntries(data.languageSizes);
  let body = text('LANGUAGE MIX', 34, 43, 14, palette.secondary);
  if (sampleData) body += text('SAMPLE DATA', 595, 43, 10, palette.squares[3], 'text-anchor="end"');
  body += text('100 squares = 100%', 34, 68, 10, palette.secondary);
  const languageIndexBySquare = [];
  languageData.forEach((item, index) => {
    for (let i = 0; i < item.percent; i++) languageIndexBySquare.push(index);
  });
  while (languageIndexBySquare.length < 100) languageIndexBySquare.push(Math.max(0, languageData.length - 1));
  for (let index = 0; index < 100; index++) {
    const column = index % 10;
    const row = Math.floor(index / 10);
    const colorIndex = languageIndexBySquare[index] ?? 0;
    const fill = languageData.length ? palette.squares[Math.max(1, 4 - Math.min(colorIndex, 3))] : palette.border;
    body += animatedRect(36 + column * 20, 86 + row * 20, 15, 15, fill, 3, index);
  }
  languageData.slice(0, 6).forEach((language, index) => {
    const y = 105 + index * 33;
    const fill = palette.squares[Math.max(1, 4 - Math.min(index, 3))];
    body += rect(275, y - 10, 11, 11, fill, 4);
    body += text(language.name, 298, y, 11, palette.text);
    body += text(`${language.percent}%`, width - 32, y, 11, palette.secondary, 'text-anchor="end"');
  });
  if (!languageData.length) body += text('No language data available', 298, 105, 11, palette.secondary);
  return body;
}

function contributionCalendar() {
  const year = Number(data.year) || currentYear;
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  const values = new Map((data.contributions?.calendar ?? []).map((day) => [day.date, Number(day.contributionCount) || 0]));
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, 11, 31));
  const cells = [];
  const before = start.getUTCDay();
  for (let i = 0; i < before; i++) cells.push(null);
  for (let i = 0; i < daysInYear; i++) {
    const date = new Date(Date.UTC(year, 0, 1 + i));
    const key = date.toISOString().slice(0, 10);
    cells.push({ date: key, count: values.get(key) ?? 0 });
  }
  while (cells.length % 7) cells.push(null);
  return { year, cells, values, start, end };
}

function streakMetrics(calendar) {
  const positiveDays = [...calendar.entries()].filter(([, count]) => count > 0).map(([date]) => date).sort();
  let longest = { length: 0, start: null, end: null };
  let current = null;
  for (const dateText of positiveDays) {
    const date = new Date(`${dateText}T00:00:00Z`);
    if (!current || date.getTime() - current.end.getTime() !== 86400000) {
      current = { length: 1, start: date, end: date };
    } else {
      current.length++;
      current.end = date;
    }
    if (current.length > longest.length) longest = { ...current };
  }

  const todayKey = new Date(Date.UTC(currentYear, today.getUTCMonth(), today.getUTCDate())).toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${todayKey}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  let cursor = calendar.get(todayKey) > 0 ? todayKey : yesterday;
  let currentLength = 0;
  let currentStart = null;
  while (calendar.get(cursor) > 0) {
    currentStart = cursor;
    currentLength++;
    cursor = new Date(Date.parse(`${cursor}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  }
  return {
    longest: longest.length,
    longestStart: longest.start?.toISOString().slice(0, 10) ?? 'No streak yet',
    longestEnd: longest.end?.toISOString().slice(0, 10) ?? 'No streak yet',
    current: currentLength,
    currentStart: currentStart ?? 'No current streak'
  };
}

function buildStreak(palette) {
  const width = 1280;
  const { year, cells, values } = contributionCalendar();
  const streak = streakMetrics(values);
  let body = text(`CONTRIBUTION YEAR / ${year}`, 50, 43, 14, palette.secondary);
  if (sampleData) body += text('SAMPLE DATA', 1225, 43, 10, palette.squares[3], 'text-anchor="end"');
  const cell = 12;
  const gap = 4;
  const startX = 52;
  const startY = 80;
  const longestDays = new Set();
  if (streak.longest && streak.longestStart !== 'No streak yet') {
    const start = Date.parse(`${streak.longestStart}T00:00:00Z`);
    for (let i = 0; i < streak.longest; i++) {
      longestDays.add(new Date(start + i * 86400000).toISOString().slice(0, 10));
    }
  }
  cells.forEach((day, index) => {
    if (!day) return;
    const week = Math.floor(index / 7);
    const row = index % 7;
    const count = day.count;
    const intensity = count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : count < 10 ? 3 : 4;
    const isLongest = longestDays.has(day.date);
    const fill = palette.squares[intensity];
    const stroke = isLongest ? palette.squares[4] : 'none';
    const thickness = isLongest ? 'stroke-width="2.5"' : '';
    body += animatedRect(startX + week * (cell + gap), startY + row * (cell + gap), cell, cell, fill, 2, index, `data-date="${day.date}" ${stroke !== 'none' ? `stroke="${stroke}" ${thickness}` : ''}`);
    if (isLongest) {
      const step = Math.floor((Date.parse(`${day.date}T00:00:00Z`) - Date.parse(`${streak.longestStart}T00:00:00Z`)) / 86400000);
      body += rect(startX + week * (cell + gap), startY + row * (cell + gap), cell, cell, palette.squares[4], 2, `class="streak-highlight" style="animation-delay:${(step * 0.1).toFixed(2)}s"`);
    }
  });
  body += text('SUN', 52, 225, 9, palette.secondary);
  body += text('MON', 52, 242, 9, palette.secondary);
  body += text(String(year), 850, 224, 9, palette.secondary);
  const sideX = 1010;
  body += text(String(data.contributions?.total ?? 0), sideX, 102, 25, palette.text);
  body += text('TOTAL CONTRIBUTIONS', sideX, 125, 9, palette.secondary);
  body += text(String(streak.current), sideX, 164, 25, palette.text);
  body += text('CURRENT STREAK', sideX, 187, 9, palette.secondary);
  body += text(String(streak.longest), sideX, 226, 25, palette.text);
  body += text('LONGEST STREAK', sideX, 249, 9, palette.secondary);
  body += text(streak.longest === 0 ? 'No dates yet' : `${streak.longestStart} to ${streak.longestEnd}`, sideX, 272, 9, palette.secondary);
  return body;
}

function buildProjectsHeading(palette) {
  return text('SELECTED PROJECTS', 50, 57, 16, palette.secondary)
    + text('A few things I have been building', 50, 85, 11, palette.text)
    + text(`${config.projects.length} REPOSITORIES`, 1228, 67, 10, palette.squares[4], 'text-anchor="end"');
}

function buildProject(project, palette, index) {
  const descriptionLines = [];
  let line = '';
  for (const word of project.description.split(/\s+/)) {
    if (`${line} ${word}`.trim().length > 82 && line) {
      descriptionLines.push(line);
      line = word;
    } else {
      line = `${line} ${word}`.trim();
    }
  }
  if (line) descriptionLines.push(line);
  const body = animatedRect(30, 25, 30, 30, palette.squares[Math.min(4, index + 1)], 7, index)
    + text(`0${index + 1}`, 45, 45, 10, palette.card, 'text-anchor="middle"')
    + text(project.name, 30, 85, 16, palette.text)
    + descriptionLines.slice(0, 2).map((descriptionLine, lineIndex) => text(descriptionLine, 30, 113 + lineIndex * 15, 9, palette.secondary)).join('')
    + rect(31, 151, 10, 10, languageColor(project.language, palette.squares[3]), 5)
    + text(project.language, 49, 160, 10, palette.text);
  const tagText = project.tags.join('  /  ');
  return `${body}${text(tagText, 598, 160, 8, palette.secondary, 'text-anchor="end"')}`;
}

function buildLink(link, palette, index) {
  let body = animatedRect(12, 12, 256, 86, palette.card, 14, index, `stroke="${palette.border}" stroke-width="1.5"`);
  body += rect(27, 30, 48, 48, palette.squares[Math.min(4, index + 1)], 12);
  body += iconMarkup(link.icon, 39, 42, 24, palette.card);
  body += text(link.label.toUpperCase(), 92, 56, 12, palette.text);
  body += text(index === 3 ? 'SAY HELLO' : 'OPEN PROFILE', 92, 75, 9, palette.secondary);
  return body;
}

function buildFooter(palette) {
  let body = text('git push origin main', 52, 65, 16, palette.text);
  const startX = 52;
  const startY = 91;
  for (let index = 0; index < 36; index++) {
    body += animatedRect(startX + index * 18, startY, 12, 12, palette.squares[Math.min(4, Math.floor(index / 8) + 1)], 3, index);
  }
  body += text('Everything up-to-date', 52, 137, 12, palette.secondary);
  return body;
}

async function saveSvg(filename, width, height, palette, body) {
  const svg = await cardShell(width, height, palette, body);
  await writeFile(resolve(outputDirectory, filename), svg);
}

const cards = [
  { id: 'header', width: 1280, height: 420, alt: `${config.name}, ${config.role}, based in ${config.location}`, body: buildHeader },
  { id: 'about', width: 1280, height: 300, alt: 'Git-style timeline of four recent updates', body: (palette) => buildAbout(palette) },
  { id: 'stack', width: 1280, height: 315, alt: 'Technology stack logos and names', body: (palette) => buildStack(palette) },
  { id: 'stats', width: 630, height: 330, alt: 'GitHub commits, pull requests, issues, stars, and repositories', body: (palette) => buildStats(palette) },
  { id: 'languages', width: 630, height: 330, alt: 'Programming language distribution shown as one hundred squares', body: (palette) => buildLanguages(palette) },
  { id: 'streak', width: 1280, height: 300, alt: 'Full-year contribution graph with streak totals', body: (palette) => buildStreak(palette) },
  { id: 'projects-heading', width: 1280, height: 120, alt: 'Selected projects', body: (palette) => buildProjectsHeading(palette) },
  ...config.projects.map((project, index) => ({
    id: `project-${index + 1}`,
    width: 630,
    height: 180,
    alt: `${project.name}: ${project.description}`,
    body: (palette) => buildProject(project, palette, index)
  })),
  ...config.links.map((link, index) => ({
    id: `link-${index + 1}`,
    width: 280,
    height: 110,
    alt: `${link.label} profile link`,
    body: (palette) => buildLink(link, palette, index)
  })),
  { id: 'footer', width: 1280, height: 160, alt: 'git push origin main, Everything up-to-date', body: (palette) => buildFooter(palette) }
];

const rendered = new Map();
for (const paletteName of ['light', 'dark']) {
  const palette = config.colors[paletteName];
  for (const card of cards) {
    const svgBody = await card.body(palette);
    const filename = `${card.id}-${paletteName}.svg`;
    await saveSvg(filename, card.width, card.height, palette, svgBody);
    rendered.set(`${card.id}-${paletteName}`, { filename, ...card });
  }
}

function picture(card, label, dark = false, width = '100%') {
  const lightPath = `profile/cards/${card.id}-light.svg`;
  const darkPath = `profile/cards/${card.id}-dark.svg`;
  const image = dark
    ? `<img src="${darkPath}" width="${width}" alt="${xml(label)}">`
    : `<picture><source media="(prefers-color-scheme: dark)" srcset="${darkPath}"><img src="${lightPath}" width="${width}" alt="${xml(label)}"></picture>`;
  return card.href ? `<a href="${xml(card.href)}">${image}</a>` : image;
}

const byId = (id) => cards.find((card) => card.id === id);
const pairedRows = (first, second) => `<tr><td width="49%">${picture(first, first.alt)}</td><td width="49%">${picture(second, second.alt)}</td></tr>`;
const linkRows = `<tr>${config.links.map((link, index) => {
  const card = { ...byId(`link-${index + 1}`), href: link.url };
  return `<td width="23%">${picture(card, card.alt)}</td>`;
}).join('')}</tr>`;

const projectRows = Array.from({ length: 2 }, (_, row) => `<tr>${config.projects.slice(row * 2, row * 2 + 2).map((project, column) => {
  const index = row * 2 + column;
  const card = { ...byId(`project-${index + 1}`), href: project.url };
  return `<td width="49%">${picture(card, card.alt)}</td>`;
}).join('')}</tr>`).join('');

const README = [
  `<p align="center">${picture(byId('header'), byId('header').alt)}</p>`,
  `<p align="center">${picture(byId('about'), byId('about').alt)}</p>`,
  `<p align="center">${picture(byId('stack'), byId('stack').alt)}</p>`,
  `<table><tbody>${pairedRows(byId('stats'), byId('languages'))}</tbody></table>`,
  `<p align="center">${picture(byId('streak'), byId('streak').alt)}</p>`,
  `<p align="center">${picture(byId('projects-heading'), byId('projects-heading').alt)}</p>`,
  `<table><tbody>${projectRows}</tbody></table>`,
  `<table><tbody>${linkRows}</tbody></table>`,
  `<p align="center">${picture(byId('footer'), byId('footer').alt)}</p>`
].join('\n\n') + '\n';

await writeFile(resolve(root, 'README.md'), README);

function previewSection(mode) {
  const dark = mode === 'dark';
  const image = (card, label, href) => {
    const src = `/profile/cards/${card.id}-${mode}.svg`;
    const contents = `<img src="${src}" alt="${xml(label)}" style="width:100%;height:auto;display:block">`;
    return href ? `<a href="${xml(href)}" style="display:block">${contents}</a>` : contents;
  };
  const pair = (first, second) => `<div class="pair">${image(first, first.alt)}${image(second, second.alt)}</div>`;
  const projects = config.projects.map((project, index) => image(byId(`project-${index + 1}`), byId(`project-${index + 1}`).alt, project.url)).join('');
  const links = config.links.map((link, index) => image(byId(`link-${index + 1}`), byId(`link-${index + 1}`).alt, link.url)).join('');
  return `<section class="${mode}">
    <h2>${dark ? 'Dark' : 'Light'} theme preview</h2>
    ${image(byId('header'), byId('header').alt)}
    ${image(byId('about'), byId('about').alt)}
    ${image(byId('stack'), byId('stack').alt)}
    ${pair(byId('stats'), byId('languages'))}
    ${image(byId('streak'), byId('streak').alt)}
    ${image(byId('projects-heading'), byId('projects-heading').alt)}
    <div class="pair projects">${projects}</div>
    <div class="links">${links}</div>
    ${image(byId('footer'), byId('footer').alt)}
  </section>`;
}

const previewHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${xml(config.name)} GitHub profile card preview</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;padding:24px;background:#d8d8d8;color:#1e0b0c;font:14px system-ui,sans-serif;overflow-x:auto}
    main{width:1280px;margin:0 auto}
    section{padding:18px 0;margin:0 0 36px;border-radius:12px}
    section.light{background:#fff;color:#1e0b0c}
    section.dark{background:#0d1117;color:#fbf3ec}
    h2{margin:4px 0 18px;font-size:18px}
    img{height:auto}
    .pair,.links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2%;margin:12px 0}
    .links{grid-template-columns:repeat(4,minmax(0,1fr));gap:1%}
    .pair.projects{gap:2%}
    @media(max-width:700px){body{padding:10px}.pair,.links{grid-template-columns:1fr}}
  </style>
</head>
<body><main>${previewSection('light')}${previewSection('dark')}</main></body>
</html>
`;
await writeFile(resolve(root, 'profile/preview.html'), previewHtml);
console.log(`Rendered ${cards.length * 2} SVG cards, README.md, and profile/preview.html${sampleData ? ' (sample metrics labeled)' : ''}.`);
