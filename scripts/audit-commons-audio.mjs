import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const userAgent = "EikenPre2VocabQuiz/1.0 (https://github.com/Maru1985-0304/eiken-pre2-vocab-quiz)";
const wiktionaryApi = "https://en.wiktionary.org/w/api.php";
const commonsApi = "https://commons.wikimedia.org/w/api.php";
const args = new Set(process.argv.slice(2));
const limitArg = process.argv.find(arg => arg.startsWith("--limit="));
const limit = limitArg ? Math.max(1, Number(limitArg.split("=")[1]) || 1) : Infinity;
const outputArg = process.argv.find(arg => arg.startsWith("--output="));
const output = path.resolve(root, outputArg ? outputArg.split("=").slice(1).join("=") : "reports/commons-audio-audit.json");
const manualCandidates = {
  // These Commons recordings exist but are not linked from the matching Wiktionary spelling.
  "co-worker":[{ file:"En-us-coworker.ogg", accent:"us", template:"Manual Commons lookup: coworker" }],
  "brand-new":[{ file:"LL-Q1860 (eng)-Ov3for-brand-new.wav", accent:"any", template:"Manual Commons lookup: brand-new" }]
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const chunks = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
const clean = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();

async function api(url, params){
  const body = new URLSearchParams({ format:"json", formatversion:"2", ...params });
  for(let attempt = 1; attempt <= 4; attempt += 1){
    const response = await fetch(url, {
      method:"POST",
      headers:{ "user-agent":userAgent, "content-type":"application/x-www-form-urlencoded;charset=UTF-8" },
      body
    });
    if(response.ok) return response.json();
    if(attempt === 4 || ![429, 500, 502, 503, 504].includes(response.status)){
      throw new Error(`${url} returned HTTP ${response.status}`);
    }
    await sleep(attempt * 1000);
  }
}

function englishSection(wikitext){
  const header = /^==\s*English\s*==\s*$/mi.exec(wikitext || "");
  if(!header) return "";
  const rest = wikitext.slice(header.index + header[0].length);
  const next = /^==[^=\n].*==\s*$/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function pronunciationSections(section){
  const parts = [];
  const pronunciation = /^(={3,})\s*Pronunciation(?:\s+\d+)?\s*\1\s*$/gmi;
  for(const match of section.matchAll(pronunciation)){
    const level = match[1].length;
    const start = match.index + match[0].length;
    let end = section.length;
    const heading = /^(={2,})[^=\n].*?\1\s*$/gm;
    for(const next of section.slice(start).matchAll(heading)){
      if(next[1].length <= level){ end = start + next.index; break; }
    }
    parts.push(section.slice(start, end));
  }
  return parts.join("\n");
}

function classifyAccent(value){
  const text = ` ${String(value || "").toLowerCase().replace(/[_-]+/g, " ")} `;
  if(/\b(?:au|australian|australia)\b/.test(text)) return "au";
  if(/\b(?:ca|canadian|canada)\b/.test(text)) return "ca";
  if(/\b(?:us|u s|usa|ga|american|united states|general american|north american)\b/.test(text)) return "us";
  if(/\b(?:uk|u k|gb|british|united kingdom|england|received pronunciation|southern english)\b/.test(text)) return "uk";
  return "any";
}

function audioTemplates(wikitext){
  const section = pronunciationSections(englishSection(wikitext));
  const found = [];
  const pattern = /\{\{\s*audio\s*\|([\s\S]*?)\}\}/gi;
  for(const match of section.matchAll(pattern)){
    const parts = match[1].split("|").map(part => part.trim());
    const file = parts.find(part => /\.(?:ogg|oga|wav|mp3|flac|opus)$/i.test(part.replace(/^File:/i, "")));
    if(!file) continue;
    const normalized = file.replace(/^File:/i, "").replace(/_/g, " ");
    found.push({ file:normalized, accent:classifyAccent(`${normalized} ${match[0]}`), template:match[0] });
  }
  return [...new Map(found.map(item => [item.file.toLowerCase(), item])).values()];
}

function licenseAllowed(name){
  return /^(?:cc0|public domain|cc by(?:-sa)?(?: |$))/i.test(clean(name));
}

function synthetic(metadata){
  const text = clean([
    metadata.Description?.value,
    metadata.Credit?.value,
    metadata.Artist?.value,
    metadata.Categories?.value
  ].filter(Boolean).join(" "));
  return /\b(?:synthetic|synthesized|text[- ]to[- ]speech|tts|piper|machine[- ]generated)\b/i.test(text);
}

async function wiktionaryAudio(words){
  const result = new Map(words.map(word => [word, []]));
  for(const [batchIndex, batch] of chunks(words, 40).entries()){
    const data = await api(wiktionaryApi, {
      action:"query", prop:"revisions", rvprop:"content", rvslots:"main", redirects:"1", titles:batch.join("|")
    });
    const aliases = new Map(batch.map(word => [word.toLowerCase(), word]));
    for(const item of [...(data.query?.normalized || []), ...(data.query?.redirects || [])]){
      const original = aliases.get(String(item.from).toLowerCase());
      if(original) aliases.set(String(item.to).toLowerCase(), original);
    }
    for(const page of data.query?.pages || []){
      const word = aliases.get(String(page.title).toLowerCase());
      if(!word || page.missing) continue;
      const content = page.revisions?.[0]?.slots?.main?.content || "";
      result.set(word, audioTemplates(content));
    }
    process.stderr.write(`Wiktionary ${Math.min((batchIndex + 1) * 40, words.length)}/${words.length}\r`);
  }
  process.stderr.write("\n");
  return result;
}

async function commonsMetadata(files){
  const result = new Map();
  for(const [batchIndex, batch] of chunks(files, 40).entries()){
    const data = await api(commonsApi, {
      action:"query", prop:"imageinfo", iiprop:"url|mime|size|extmetadata", redirects:"1",
      titles:batch.map(file => `File:${file}`).join("|")
    });
    for(const page of data.query?.pages || []){
      const info = page.imageinfo?.[0];
      if(!info) continue;
      const file = String(page.title).replace(/^File:/i, "");
      const meta = info.extmetadata || {};
      result.set(file.toLowerCase(), {
        file,
        url:info.url,
        descriptionUrl:info.descriptionurl,
        mime:info.mime,
        size:info.size,
        license:clean(meta.LicenseShortName?.value || meta.UsageTerms?.value),
        licenseUrl:clean(meta.LicenseUrl?.value),
        artist:clean(meta.Artist?.value),
        credit:clean(meta.Credit?.value),
        attributionRequired:clean(meta.AttributionRequired?.value).toLowerCase() === "true",
        synthetic:synthetic(meta)
      });
    }
    process.stderr.write(`Commons ${Math.min((batchIndex + 1) * 40, files.length)}/${files.length}\r`);
  }
  process.stderr.write("\n");
  return result;
}

const wordsSource = await fs.readFile(path.join(root, "words.js"), "utf8");
const rows = [...wordsSource.matchAll(/\[\s*"((?:[^"\\]|\\.)*)"\s*,/g)].map(match => JSON.parse(`"${match[1]}"`));
const words = [...new Set(rows)].slice(0, limit);
const templatesByWord = await wiktionaryAudio(words);
for(const [word, candidates] of Object.entries(manualCandidates)){
  if(!templatesByWord.has(word)) continue;
  const merged = [...templatesByWord.get(word), ...candidates];
  templatesByWord.set(word, [...new Map(merged.map(item => [item.file.toLowerCase(), item])).values()]);
}
const files = [...new Set([...templatesByWord.values()].flat().map(item => item.file))];
const metadata = await commonsMetadata(files);

const entries = {};
let withAny = 0, withUs = 0, withUk = 0, withAu = 0, withCa = 0, withBoth = 0, allowedFiles = 0, excludedSynthetic = 0, excludedLicense = 0;
for(const word of words){
  const candidates = [];
  for(const item of templatesByWord.get(word) || []){
    const meta = metadata.get(item.file.toLowerCase());
    if(!meta) continue;
    if(meta.synthetic){ excludedSynthetic += 1; continue; }
    if(!licenseAllowed(meta.license)){ excludedLicense += 1; continue; }
    allowedFiles += 1;
    candidates.push({ ...meta, accent:item.accent, template:item.template });
  }
  const us = candidates.filter(item => item.accent === "us");
  const uk = candidates.filter(item => item.accent === "uk");
  const au = candidates.filter(item => item.accent === "au");
  const ca = candidates.filter(item => item.accent === "ca");
  const any = candidates.filter(item => !["us", "uk"].includes(item.accent));
  if(candidates.length) withAny += 1;
  if(us.length) withUs += 1;
  if(uk.length) withUk += 1;
  if(us.length && uk.length) withBoth += 1;
  if(au.length) withAu += 1;
  if(ca.length) withCa += 1;
  entries[word] = { us, uk, any };
}

const report = {
  generatedAt:new Date().toISOString(),
  source:"English Wiktionary audio templates resolved through Wikimedia Commons",
  summary:{
    rows:rows.length,
    uniqueWords:words.length,
    sourceFiles:files.length,
    allowedCandidates:allowedFiles,
    wordsWithAnyHumanRecording:withAny,
    wordsWithExplicitUs:withUs,
    wordsWithExplicitUk:withUk,
    wordsWithExplicitAu:withAu,
    wordsWithExplicitCa:withCa,
    wordsWithBothExplicitAccents:withBoth,
    excludedSynthetic,
    excludedUnsupportedLicense:excludedLicense
  },
  entries
};

console.log(JSON.stringify(report.summary, null, 2));
if(args.has("--write")){
  await fs.mkdir(path.dirname(output), { recursive:true });
  await fs.writeFile(output, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`Wrote ${path.relative(root, output)}`);
}
