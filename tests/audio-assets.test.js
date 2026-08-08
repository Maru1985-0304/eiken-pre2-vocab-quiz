const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "..");
const manifest = require("../audio-manifest.js");
const sources = JSON.parse(fs.readFileSync(path.join(repo, "audio", "SOURCES.json"), "utf8"));
const wordsSource = fs.readFileSync(path.join(repo, "words.js"), "utf8");
const sourceHtml = fs.readFileSync(path.join(repo, "audio-sources.html"), "utf8");
const sourceAnchors = new Set([...sourceHtml.matchAll(/<tr id="source-(\d+)"/g)].map(match=>match[1]));
const words = [...wordsSource.matchAll(/\[\s*"([^"]+)"\s*,/g)].map(match=>match[1]);
const uniqueWords = [...new Set(words)];
const sourceById = new Map(sources.recordings.map(source=>[source.id, source]));
const bundledFiles = fs.readdirSync(path.join(repo, "audio", "human")).sort();
const expectedForms = {
  excuse:/excuse-noun/i,
  close:/close-adj|en-uk-close/i,
  perfect:/perfect-adj/i,
  produce:/produce-verb/i,
  discount:/en-us-discount\.ogg/i,
  project:/project(?: \(noun\)|-noun)|en-us-project\.ogg/i,
  desert:/desert-noun/i,
  separate:/separate-verb/i,
  combine:/combine \(verb\)/i,
  lead:/lead-guide/i,
  upset:/upset-verb-adj/i,
  absent:/en-us-absent\.ogg/i,
  increase:/increase-verb/i,
  document:/en-us-document\.ogg/i,
  tear:/tear-verb/i,
  consist:/consist-verb/i,
  refer:/(?:^|[- ])refer\.(?:ogg|wav)$/i,
  survey:/survey \(noun\)/i,
  entrance:/Vealhurl-entrance\.wav|entrance-noun/i
};


test("human recording manifest covers all 1100 rows and 1099 unique words", ()=>{
  assert.equal(words.length, 1100);
  assert.equal(uniqueWords.length, 1099);
  assert.equal(Object.keys(manifest).length, 1099);
  for(const word of uniqueWords) assert.ok(manifest[word], `missing manifest entry: ${word}`);
  assert.deepEqual(sources.missing.sort(), ["homestay", "nonsmoking"]);
  const expectedFiles = sources.recordings.map(source=>path.basename(source.localPath)).sort();
  assert.equal(bundledFiles.length, sources.recordings.length);
  assert.deepEqual(bundledFiles, expectedFiles);
});

test("ambiguous spellings use the pronunciation matching the quiz meaning", ()=>{
  for(const [word, pattern] of Object.entries(expectedForms)){
    for(const accent of ["us", "uk"]){
      const recording = manifest[word][accent];
      assert.ok(recording, `missing semantic recording: ${word}/${accent}`);
      const source = sourceById.get(recording.sourceId);
      assert.match(source.file, pattern, `wrong word form: ${word}/${accent}`);
    }
  }
});

test("every selected recording has source, license, and valid audio", ()=>{
  const referenced = new Set();
  for(const word of uniqueWords){
    for(const accent of ["us", "uk"]){
      const recording = manifest[word][accent];
      if(!recording) continue;
      assert.ok(["us", "uk", "au", "ca", "any"].includes(recording.recordedAccent));
      const source = sourceById.get(recording.sourceId);
      assert.ok(source, `missing source for ${word}/${accent}`);
      assert.equal(recording.src, source.localPath);
      referenced.add(source.id);
    }
  }
  assert.equal(referenced.size, sources.recordings.length);
  assert.equal(sourceAnchors.size, sources.recordings.length);
  for(const source of sources.recordings){
    assert.ok(source.artist);
    assert.ok(source.license);
    assert.match(source.license, /^(?:CC0|Public domain|CC BY(?:-SA)?(?: |$))/i);
    if(!/^Public domain$/i.test(source.license)){
      assert.ok(source.licenseUrl.startsWith("http"), `missing license URL: ${source.localPath}`);
    }
    assert.ok(source.sourcePage.startsWith("https://commons.wikimedia.org/"));
    inspectAudio(source.localPath, source);
    assert.ok(sourceAnchors.has(String(source.id)), `missing attribution anchor: ${source.id}`);
  }
});

function inspectAudio(relativePath, expected){
  const absolutePath = path.join(repo, relativePath);
  assert.equal(fs.existsSync(absolutePath), true, `missing: ${relativePath}`);
  const audio = fs.readFileSync(absolutePath);
  assert.ok(audio.length > 1000, `too small: ${relativePath}`);
  const ext = path.extname(relativePath).toLowerCase();
  const head = audio.subarray(0, 4).toString("ascii");
  let valid = false;
  if(ext === ".wav") valid = head === "RIFF" && audio.subarray(8, 12).toString("ascii") === "WAVE";
  else if([".ogg", ".oga", ".opus"].includes(ext)) valid = head === "OggS";
  else if(ext === ".flac") valid = head === "fLaC";
  else if(ext === ".mp3") valid = audio.subarray(0, 3).toString("ascii") === "ID3" || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
  assert.equal(valid, true, `invalid audio: ${relativePath}`);
  assert.equal(audio.length, expected.size, `size mismatch: ${relativePath}`);
  const digest = crypto.createHash("sha256").update(audio).digest("hex");
  assert.equal(digest, expected.sha256, `hash mismatch: ${relativePath}`);
}
