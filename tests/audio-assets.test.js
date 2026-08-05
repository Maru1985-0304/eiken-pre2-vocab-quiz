const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "..");
const manifest = require("../audio-manifest.js");
const wordsSource = fs.readFileSync(path.join(repo, "words.js"), "utf8");
const words = [...wordsSource.matchAll(/\[\s*"([^"]+)"\s*,/g)].map(match=>match[1]);
const uniqueWords = [...new Set(words)];

function inspectWav(relativePath){
  const absolutePath = path.join(repo, relativePath);
  assert.equal(fs.existsSync(absolutePath), true, `missing: ${relativePath}`);
  const wav = fs.readFileSync(absolutePath);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF", relativePath);
  assert.equal(wav.subarray(8, 12).toString("ascii"), "WAVE", relativePath);

  let offset = 12;
  let format;
  let data;
  while(offset + 8 <= wav.length){
    const id = wav.subarray(offset, offset + 4).toString("ascii");
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    assert.ok(end <= wav.length, `truncated chunk: ${relativePath}`);
    if(id === "fmt ") format = wav.subarray(start, end);
    if(id === "data") data = wav.subarray(start, end);
    offset = end + (size % 2);
  }

  assert.ok(format && format.length >= 16, `missing fmt chunk: ${relativePath}`);
  assert.ok(data && data.length > 0, `missing data chunk: ${relativePath}`);
  assert.equal(format.readUInt16LE(0), 1, `not PCM: ${relativePath}`);
  assert.equal(format.readUInt16LE(2), 1, `not mono: ${relativePath}`);
  assert.equal(format.readUInt16LE(14), 16, `not 16-bit: ${relativePath}`);

  const sampleRate = format.readUInt32LE(4);
  const duration = data.length / 2 / sampleRate;
  assert.ok(duration > 0.1 && duration < 10, `bad duration: ${relativePath}`);

  let peak = 0;
  for(let index = 0; index + 1 < data.length; index += 2){
    peak = Math.max(peak, Math.abs(data.readInt16LE(index)));
  }
  assert.ok(peak > 100, `silent audio: ${relativePath}`);
}

test("audio manifest covers all 1100 rows and 1099 unique words", ()=>{
  assert.equal(words.length, 1100);
  assert.equal(uniqueWords.length, 1099);
  assert.equal(Object.keys(manifest).length, 1099);
  for(const word of uniqueWords) assert.ok(manifest[word], `missing manifest entry: ${word}`);
});

test("every unique word has valid, audible US and UK WAV files", ()=>{
  for(const word of uniqueWords){
    inspectWav(manifest[word].us);
    inspectWav(manifest[word].uk);
  }
});
