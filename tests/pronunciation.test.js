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

test("bundled human recordings preserve the actual recorded accent and source", ()=>{
  const manifest = {
    word:{
      us:{src:"audio/human/0001.ogg", recordedAccent:"us", sourceId:1},
      uk:{src:"audio/human/0002.wav", recordedAccent:"uk", sourceId:2}
    },
    fallback:{
      us:{src:"audio/human/0003.ogg", recordedAccent:"uk", sourceId:3},
      uk:{src:"audio/human/0003.ogg", recordedAccent:"uk", sourceId:3}
    }
  };
  assert.deepEqual(
    PronunciationUtils.pickBundledRecording(manifest, "word", "us"),
    {url:"audio/human/0001.ogg", recordedAccent:"us", sourceId:1}
  );
  assert.equal(
    PronunciationUtils.pickBundledAudio(manifest, "word", "us"),
    "audio/human/0001.ogg"
  );
  assert.equal(
    PronunciationUtils.pickBundledAudio(manifest, "word", "uk"),
    "audio/human/0002.wav"
  );
  assert.equal(PronunciationUtils.pickBundledRecording(manifest, "fallback", "us").recordedAccent, "uk");
  assert.equal(PronunciationUtils.pickBundledAudio(manifest, "missing", "us"), "");
  assert.equal(PronunciationUtils.pickBundledRecording(manifest, "missing", "us"), null);
});

test("a rejected Audio.play calls the failure handler once", async()=>{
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

test("an audio decoding or network error calls the failure handler", async()=>{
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
