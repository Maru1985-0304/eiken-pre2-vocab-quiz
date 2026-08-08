import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const reportPath = path.join(root, "reports", "commons-audio-audit.json");
const audioDir = path.join(root, "audio", "human");
const userAgent = "EikenPre2VocabQuiz/1.0 (https://github.com/Maru1985-0304/eiken-pre2-vocab-quiz)";
const dryRun = process.argv.includes("--dry-run");

const preferredFilePatterns = {
  close:/close-adj|en-uk-close/i,
  excuse:/excuse-noun/i,
  produce:/produce-verb/i,
  perfect:/perfect-adj/i,
  project:/project(?: \(noun\)|-noun)|en-us-project\.ogg/i,
  desert:/desert-noun/i,
  discount:/en-us-discount\.ogg/i,
  separate:/separate-verb/i,
  combine:/combine \(verb\)/i,
  lead:/lead-guide/i,
  upset:/upset-verb-adj/i,
  increase:/increase-verb/i,
  tear:/tear-verb/i,
  refer:/(?:^|[- ])refer\.(?:ogg|wav)$/i,
  survey:/survey \(noun\)/i,
  entrance:/Vealhurl-entrance\.wav|entrance-noun/i,
  absent:/en-us-absent\.ogg/i,
  document:/en-us-document\.ogg/i,
  consist:/consist-verb/i
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const pad = number => String(number).padStart(4, "0");
const escapeHtml = value => String(value || "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);

function choose(entry, requested, word){
  const other = requested === "us" ? "uk" : "us";
  const pools = [entry[requested] || [], entry[other] || [], entry.any || []];
  const preferred = preferredFilePatterns[word];
  if(preferred){
    for(const pool of pools){
      const matches = pool.filter(candidate => preferred.test(candidate.file));
      if(matches.length) return rank(matches)[0];
    }
  }
  for(const pool of pools){
    if(!pool.length) continue;
    return rank(pool)[0];
  }
  return null;
}

function rank(pool){
  return [...pool].sort((a, b) => Number(Boolean(b.artist)) - Number(Boolean(a.artist)) || (a.size || 0) - (b.size || 0));
}

function extension(file){
  const ext = path.extname(file || "").toLowerCase();
  if(![".ogg", ".oga", ".wav", ".mp3", ".flac", ".opus"].includes(ext)) throw new Error(`Unsupported audio extension: ${file}`);
  return ext;
}

function validAudio(buffer, ext){
  if(buffer.length < 1000) return false;
  if(ext === ".wav") return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WAVE";
  if([".ogg", ".oga", ".opus"].includes(ext)) return buffer.subarray(0, 4).toString("ascii") === "OggS";
  if(ext === ".flac") return buffer.subarray(0, 4).toString("ascii") === "fLaC";
  if(ext === ".mp3") return buffer.subarray(0, 3).toString("ascii") === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  return false;
}

async function download(source){
  const destination = path.join(root, source.localPath);
  try{
    const existing = await fs.readFile(destination);
    if(validAudio(existing, source.extension)){
      source.cached = true;
      return existing;
    }
  }catch{}

  for(let attempt = 1; attempt <= 8; attempt += 1){
    try{
      const response = await fetch(source.originalUrl, { headers:{ "user-agent":userAgent } });
      if(!response.ok){
        const error = new Error(`HTTP ${response.status}`);
        const retryAfter = Number(response.headers.get("retry-after"));
        if(response.status === 429) error.retryAfter = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 15000;
        throw error;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if(!validAudio(buffer, source.extension)) throw new Error("invalid audio signature");
      await fs.writeFile(`${destination}.part`, buffer);
      await fs.rename(`${destination}.part`, destination);
      source.cached = false;
      return buffer;
    }catch(error){
      if(attempt === 8) throw new Error(`${source.file}: ${error.message}`);
      await sleep(error.retryAfter || Math.min(30000, attempt * 3000));
    }
  }
}

async function runPool(items, size, worker){
  let index = 0;
  let completed = 0;
  async function run(){
    while(index < items.length){
      const item = items[index++];
      await worker(item);
      completed += 1;
      process.stderr.write(`Downloaded ${completed}/${items.length}\r`);
    }
  }
  await Promise.all(Array.from({ length:Math.min(size, items.length) }, run));
  process.stderr.write("\n");
}

const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
const wordsSource = await fs.readFile(path.join(root, "words.js"), "utf8");
const rows = [...wordsSource.matchAll(/\[\s*"((?:[^"\\]|\\.)*)"\s*,/g)].map(match => JSON.parse(`"${match[1]}"`));
const words = [...new Set(rows)];
let previousSources = [];
try{
  const previous = JSON.parse(await fs.readFile(path.join(root, "audio", "SOURCES.json"), "utf8"));
  previousSources = Array.isArray(previous.recordings) ? previous.recordings : [];
}catch{}
const previousByUrl = new Map(previousSources.map(source => [source.originalUrl, source]));
let nextSourceId = Math.max(0, ...previousSources.map(source => Number(source.id) || 0)) + 1;

// Preserve source IDs and paths across rebuilds so cached files never change identity.
const selections = {};
const sourceByUrl = new Map();
for(const word of words){
  const entry = report.entries[word] || { us:[], uk:[], any:[] };
  selections[word] = {};
  for(const requested of ["us", "uk"]){
    const candidate = choose(entry, requested, word);
    if(!candidate){ selections[word][requested] = null; continue; }
    if(!sourceByUrl.has(candidate.url)){
      const previous = previousByUrl.get(candidate.url);
      const id = previous?.id || nextSourceId++;
      const ext = extension(candidate.file);
      sourceByUrl.set(candidate.url, {
        id,
        file:candidate.file,
        extension:ext,
        localPath:previous?.localPath || `audio/human/${pad(id)}${ext}`,
        originalUrl:candidate.url,
        sourcePage:candidate.descriptionUrl,
        artist:candidate.artist || "Unknown contributor; see source page",
        license:candidate.license,
        licenseUrl:candidate.licenseUrl,
        declaredAccent:candidate.accent,
        expectedSize:candidate.size,
        uses:[]
      });
    }
    const source = sourceByUrl.get(candidate.url);
    source.uses.push({ word, requestedAccent:requested, recordedAccent:candidate.accent });
    selections[word][requested] = source;
  }
}

const sources = [...sourceByUrl.values()].sort((a, b) => a.id - b.id);
const missing = words.filter(word => !selections[word].us && !selections[word].uk);
console.log(JSON.stringify({ uniqueWords:words.length, recordings:sources.length, missing, estimatedMiB:(sources.reduce((sum, source) => sum + (source.expectedSize || 0), 0) / 1048576).toFixed(2) }, null, 2));
if(dryRun) process.exit(0);

await fs.mkdir(audioDir, { recursive:true });
await runPool(sources, 2, async source => {
  const buffer = await download(source);
  source.size = buffer.length;
  source.sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  if(!source.cached) await sleep(600);
});
const wantedFiles = new Set(sources.map(source => path.basename(source.localPath)));
for(const file of await fs.readdir(audioDir)){
  if(file.endsWith(".part") || wantedFiles.has(file)) continue;
  await fs.unlink(path.join(audioDir, file));
}
const manifest = {};
for(const word of words){
  manifest[word] = {};
  for(const requested of ["us", "uk"]){
    const source = selections[word][requested];
    manifest[word][requested] = source ? {
      src:source.localPath,
      recordedAccent:source.declaredAccent,
      sourceId:source.id
    } : null;
  }
}

const manifestJs = `// Generated by scripts/build-human-audio.mjs.\n(function(root, factory){\n  const manifest = factory();\n  if(typeof module === "object" && module.exports) module.exports = manifest;\n  root.AUDIO_MANIFEST = manifest;\n})(typeof globalThis !== "undefined" ? globalThis : this, function(){\n  "use strict";\n  return ${JSON.stringify(manifest)};\n});\n`;
await fs.writeFile(path.join(root, "audio-manifest.js"), manifestJs, "utf8");

const sourceDocument = {
  generatedAt:new Date().toISOString(),
  notice:"Each recording remains under the license shown for that source. Audio comes from Wikimedia Commons and is not synthesized.",
  missing,
  recordings:sources.map(({ extension, expectedSize, cached, ...source }) => source)
};
await fs.writeFile(path.join(root, "audio", "SOURCES.json"), JSON.stringify(sourceDocument, null, 2) + "\n", "utf8");

const rowsHtml = sources.map(source => {
  const license = source.licenseUrl
    ? `<a href="${escapeHtml(source.licenseUrl)}">${escapeHtml(source.license)}</a>`
    : escapeHtml(source.license);
  return `<tr id="source-${source.id}"><td>${source.id}</td><td>${escapeHtml(source.uses.map(use => use.word).join(", "))}</td><td><a href="${escapeHtml(source.sourcePage)}">${escapeHtml(source.file)}</a></td><td>${escapeHtml(source.artist)}</td><td>${license}</td></tr>`;
}).join("\n");
const page = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>音声出典・ライセンス</title><style>body{font-family:system-ui,sans-serif;max-width:1200px;margin:30px auto;padding:0 18px;color:#263238}table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}th{position:sticky;top:0;background:#f5f7fa}a{color:#1565c0}code{background:#eee;padding:2px 4px}</style></head><body><h1>音声出典・ライセンス</h1><p>発音音声はWikimedia Commonsで公開されている人間の録音です。各録音の著作者・出典・ライセンスは以下のとおりです。音声ファイルは、それぞれ表示されたライセンスに従います。</p><p>収録できなかった語: <code>${escapeHtml(missing.join(", "))}</code></p><table><thead><tr><th>ID</th><th>使用単語</th><th>Commons原本</th><th>録音者</th><th>ライセンス</th></tr></thead><tbody>${rowsHtml}</tbody></table></body></html>`;
await fs.writeFile(path.join(root, "audio-sources.html"), page, "utf8");

console.log(`Generated ${sources.length} human recordings and attribution files.`);
