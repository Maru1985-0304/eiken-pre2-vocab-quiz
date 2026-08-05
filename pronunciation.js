(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  root.PronunciationUtils = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function(){
  "use strict";

  function normalizeAudioUrl(url){
    if(!url) return "";
    return String(url).startsWith("//") ? "https:" + url : String(url);
  }

  function extractPronunciation(entries){
    const data = {ipa:"", us:"", uk:"", any:""};
    const phonetics = [];
    (Array.isArray(entries) ? entries : []).forEach(entry=>{
      if(entry && entry.phonetic && !data.ipa) data.ipa = entry.phonetic;
      (entry && Array.isArray(entry.phonetics) ? entry.phonetics : []).forEach(p=>phonetics.push(p));
    });
    phonetics.forEach(p=>{
      if(p.text && !data.ipa) data.ipa = p.text;
      const audio = normalizeAudioUrl(p.audio);
      if(!audio) return;
      const lower = audio.toLowerCase();
      if(lower.includes("-us.") && !data.us) data.us = audio;
      if(lower.includes("-uk.") && !data.uk) data.uk = audio;
      if(!data.any) data.any = audio;
    });
    return data;
  }

  function hasPronunciationData(data){
    return !!(data && (data.ipa || data.us || data.uk || data.any));
  }

  function pickAudio(data, accent){
    if(!data) return "";
    const selected = accent === "uk" ? (data.uk || data.us) : (data.us || data.uk);
    return normalizeAudioUrl(selected || data.any || "");
  }

  function pickBundledAudio(manifest, word, accent){
    if(!manifest || !word) return "";
    const entry = manifest[word];
    if(!entry) return "";
    const selected = accent === "uk" ? entry.uk : entry.us;
    return normalizeAudioUrl(selected || entry.us || entry.uk || "");
  }

  function playAudioWithFallback(options){
    const opts = options || {};
    const AudioCtor = opts.AudioCtor;
    const speak = typeof opts.speak === "function" ? opts.speak : function(){};
    const isCurrent = typeof opts.isCurrent === "function" ? opts.isCurrent : function(){ return true; };
    let fallbackUsed = false;

    function fallback(){
      if(fallbackUsed || !isCurrent()) return false;
      fallbackUsed = true;
      speak(opts.word || "");
      return true;
    }

    try{
      const audio = new AudioCtor(normalizeAudioUrl(opts.url));
      if(typeof audio.addEventListener === "function"){
        audio.addEventListener("error", fallback, {once:true});
      }
      const done = Promise.resolve(audio.play()).catch(fallback);
      return {audio, done, fallback};
    }catch(e){
      fallback();
      return {audio:null, done:Promise.resolve(false), fallback};
    }
  }

  return {
    normalizeAudioUrl,
    extractPronunciation,
    hasPronunciationData,
    pickAudio,
    pickBundledAudio,
    playAudioWithFallback
  };
});
