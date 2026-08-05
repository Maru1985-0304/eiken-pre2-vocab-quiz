const test = require("node:test");
const assert = require("node:assert/strict");
const PronunciationUtils = require("../pronunciation.js");

test("protocol-relative audio URLs are safe when index.html is opened from disk", ()=>{
  assert.equal(
    PronunciationUtils.normalizeAudioUrl("//cdn.example.com/word.mp3"),
    "https://cdn.example.com/word.mp3"
  );
});

test("US and UK recordings and IPA are extracted from Dictionary API data", ()=>{
  const data = PronunciationUtils.extractPronunciation([{
    phonetic:"/test/",
    phonetics:[
      {audio:"//cdn.example.com/test-uk.mp3"},
      {audio:"https://cdn.example.com/test-us.mp3"}
    ]
  }]);
  assert.deepEqual(data, {
    ipa:"/test/",
    us:"https://cdn.example.com/test-us.mp3",
    uk:"https://cdn.example.com/test-uk.mp3",
    any:"https://cdn.example.com/test-uk.mp3"
  });
  assert.equal(PronunciationUtils.pickAudio(data, "us"), data.us);
  assert.equal(PronunciationUtils.pickAudio(data, "uk"), data.uk);
});

test("bundled US and UK audio is selected without a network request", ()=>{
  const manifest = {
    word:{us:"audio/us/0001.wav", uk:"audio/uk/0001.wav"}
  };
  assert.equal(
    PronunciationUtils.pickBundledAudio(manifest, "word", "us"),
    "audio/us/0001.wav"
  );
  assert.equal(
    PronunciationUtils.pickBundledAudio(manifest, "word", "uk"),
    "audio/uk/0001.wav"
  );
  assert.equal(PronunciationUtils.pickBundledAudio(manifest, "missing", "us"), "");
});

test("a rejected Audio.play falls back to speech synthesis once", async()=>{
  class RejectingAudio{
    addEventListener(){}
    play(){ return Promise.reject(new Error("autoplay blocked")); }
  }
  const spoken=[];
  const playback=PronunciationUtils.playAudioWithFallback({
    url:"https://cdn.example.com/word-us.mp3",
    word:"word",
    AudioCtor:RejectingAudio,
    speak:word=>spoken.push(word)
  });
  await playback.done;
  playback.fallback();
  assert.deepEqual(spoken, ["word"]);
});

test("an audio decoding or network error falls back to speech synthesis", async()=>{
  class BrokenAudio{
    addEventListener(type, handler){ if(type==="error") this.onError=handler; }
    play(){ return Promise.resolve(); }
  }
  const spoken=[];
  const playback=PronunciationUtils.playAudioWithFallback({
    url:"https://cdn.example.com/broken.mp3",
    word:"broken",
    AudioCtor:BrokenAudio,
    speak:word=>spoken.push(word)
  });
  await playback.done;
  playback.audio.onError();
  assert.deepEqual(spoken, ["broken"]);
});

test("an obsolete playback cannot speak over the current word", async()=>{
  class RejectingAudio{
    addEventListener(){}
    play(){ return Promise.reject(new Error("stopped")); }
  }
  const spoken=[];
  const playback=PronunciationUtils.playAudioWithFallback({
    url:"https://cdn.example.com/old.mp3",
    word:"old",
    AudioCtor:RejectingAudio,
    speak:word=>spoken.push(word),
    isCurrent:()=>false
  });
  await playback.done;
  assert.deepEqual(spoken, []);
});

test("empty or failed API results are not considered cacheable", ()=>{
  assert.equal(PronunciationUtils.hasPronunciationData({ipa:"", us:"", uk:"", any:""}), false);
  assert.equal(PronunciationUtils.hasPronunciationData({ipa:"/word/", us:"", uk:"", any:""}), true);
});
