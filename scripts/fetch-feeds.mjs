import fs from "fs";

const PER_FEED_LIMIT = 40;
const MAX_TOTAL_ITEMS = 1500;
const CONCURRENCY = 8;

const sources = JSON.parse(fs.readFileSync("sources.json", "utf8"));

const decodeEntities = (s) =>
  s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

async function fetchOne(f) {
  try {
    const res = await fetch(f.url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ATLAS-RSS-Bot/1.2)" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      console.warn(`[skip] ${f.id}: HTTP ${res.status}`);
      return [];
    }
    const xml = await res.text();
    const matches = [...xml.matchAll(/<item[\s\S]*?<\/item>|<entry[\s\S]*?<\/entry>/gi)].slice(0, PER_FEED_LIMIT);
    if (!matches.length) {
      console.warn(`[empty] ${f.id}: 0 entries`);
      return [];
    }
    const out = [];
    matches.forEach((m, idx) => {
      const block = m[0];
      const title = decodeEntities(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "")
        .replace(/<[^>]+>/g, "")
        .trim();
      const link = decodeEntities(
        block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ||
          block.match(/<link[^>]*href="([^"]+)"/i)?.[1] ||
          ""
      ).trim();
      if (title) {
        out.push({
          id: `${f.id}-${Buffer.from(link || title).toString("base64url").slice(0, 12)}-${idx}`,
          sourceId: f.id,
          region: f.region || "INTL",
          sourceName: f.name,
          handle: f.handle,
          isBot: Boolean(f.isBot),
          title,
          link,
          fetchedAt: new Date().toISOString(),
        });
      }
    });
    console.log(`[ok] ${f.id}: ${out.length} items`);
    return out;
  } catch (err) {
    console.warn(`[err] ${f.id}: ${err.message}`);
    return [];
  }
}

const fetched = [];
for (let i = 0; i < sources.length; i += CONCURRENCY) {
  const batch = sources.slice(i, i + CONCURRENCY);
  const results = await Promise.all(batch.map(fetchOne));
  for (const list of results) fetched.push(...list);
}

let existing = [];
try {
  const prev = JSON.parse(fs.readFileSync("feeds.json", "utf8"));
  if (Array.isArray(prev.items)) existing = prev.items;
} catch (_) {}

const seen = new Set();
const merged = [];
for (const item of [...fetched, ...existing]) {
  const key = (item.link || `${item.sourceId}:${item.title}`).toLowerCase();
  if (seen.has(key)) continue;
  seen.add(key);
  merged.push(item);
  if (merged.length >= MAX_TOTAL_ITEMS) break;
}

fs.writeFileSync("feeds.json", JSON.stringify({ updatedAt: new Date().toISOString(), items: merged }, null, 2));
console.log(`Wrote ${merged.length} total items (${fetched.length} fresh from ${sources.length} sources).`);
