'use strict';

(() => {
  // Keep speech local to the browser. Never send audio through the chat API.
  function spokenChunks(markdown) {
    const lines = [];
    let fence = '';
    for (const line of String(markdown).split(/\r?\n/)) {
      const token = line.match(/^\s*(?:>\s*)?(\x60{3,}|~{3,})/);
      if (token) {
        if (!fence) fence = token[1];
        else if (token[1].startsWith(fence)) fence = '';
        continue;
      }
      if (!fence && !/^(?: {4}|\t)/.test(line)) lines.push(line);
    }
    const text = lines.join('\n')
      .replace(/\x60+[^\x60\n]*\x60+/g,' ')
      .replace(/!\[[^\]\n]*\]\([^\n]*?\)(?=\s|$|[，。！？])/gm,' ')
      .replace(/^\s*\[[^\]\n]+\]:\s*.*$/gm,' ')
      .replace(/\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/g,'$1')
      .replace(/(?:https?:\/\/|www\.|mailto:|file:\/\/|sandbox:|data:)[^\s<>\u3000-\u9fff，。！？；：、）】]+/gi,' ')
      .replace(/\b(?:[a-z\d-]+\.)+[a-z]{2,}(?:[/?#][^\s\u3000-\u9fff，。！？；：、）】]*)?/gi,' ')
      .replace(/<[^>\n]*>/g,' ')
      .replace(/^[\s>#+*-]+/gm,'')
      .replace(/[|~_*#\x60]/g,' ')
      .replace(/[ \t]+/g,' ')
      .trim();
    const chunks = [];
    let part = '';
    function emit() {
      if (/[\p{L}\p{N}]/u.test(part)) chunks.push(part.trim());
      part = '';
    }
    for (const ch of text) {
      part += ch;
      if (/[。！？!?；;\n]/.test(ch) || (part.length >= 32 && /[，、,.：:\s]/.test(ch)) || part.length >= 76) emit();
    }
    emit();
    return chunks;
  }

  const micErrors = {
    'not-allowed':'麦克风权限未开启。',
    'service-not-allowed':'浏览器未允许语音识别。',
    'audio-capture':'暂时无法使用麦克风。',
    'network':'语音识别服务连接失败。',
    'language-not-supported':'当前设备不支持中文语音识别。',
    'no-speech':'没有听清，请再试一次。',
    'aborted':'语音输入已中断。'
  };

  function create({env,changed,commit,help,notice}) {
    const Recognition = env.SpeechRecognition || env.webkitSpeechRecognition;
    const synth = env.speechSynthesis;
    let input = null, player = null, rate = 1, voiceURI = '';
    function voices() {
      try {
        return (synth?.getVoices?.() || []).filter(v => /^(?:zh|cmn|yue)(?:[-_]|$)/i.test(v.lang))
          .sort((a,b) => Number(!!b.localService) - Number(!!a.localService));
      } catch { return []; }
    }
    function state() {
      return {
        listening:!!input, stopping:!!input?.stopping, transcript:input?.text || '',
        source:player?.source || null, paused:!!player?.paused, interrupted:!!player?.interrupted, rate,voiceURI,
        index:player ? player.index + 1 : 0, total:player?.chunks.length || 0,
        preview:player?.chunks[player.index] || ''
      };
    }
    function update() { changed(state()); }
    function finish(run, accept, abort = false) {
      if (input !== run) return;
      input = null;
      env.clearTimeout(run.timer);
      if (abort) { try { run.rec.abort(); } catch {} }
      if (accept) {
        if (run.text.trim()) commit(run.target,run.text.trim());
        else notice('没有听清，请再试一次或用键盘听写。');
      }
      update();
    }
    function cancel() {
      if (input) finish(input,false,true);
    }
    function complete() {
      const run = input;
      if (!run || run.stopping) return;
      run.stopping = true;
      env.clearTimeout(run.timer);
      run.timer = env.setTimeout(() => finish(run,true,true),3000);
      update();
      try { run.rec.stop(); }
      catch { finish(run,true,true); }
    }
    function listen(target) {
      if (input) return;
      if (!Recognition || env.isSecureContext === false) return help('当前页面无法使用浏览器语音识别。');
      // Keep the exact sentence, but prevent the microphone picking up speech.
      // Do not restart audio from recognition callbacks or a hidden page.
      if (player) interrupt();
      let rec;
      try { rec = new Recognition(); }
      catch { return help('当前浏览器无法启动语音识别。'); }
      const run = {target,rec,text:'',stopping:false};
      input = run;
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = event => {
        if (input !== run) return;
        // Results are cumulative. Interim hypotheses replace one another.
        const parts = Array.from(event.results);
        run.text = parts.map(result => result[0]?.transcript || '').join('');
        const confirmed = parts.filter(r=>r.isFinal).map(r=>r[0]?.transcript || '').join('');
        if (confirmed.trim()) run.confirmed = confirmed;
        update();
      };
      rec.onerror = event => {
        if (input !== run) return;
        const reason = micErrors[event.error] || '语音识别暂不可用。';
        if (!run.stopping && run.confirmed) run.text = run.confirmed;
        const preserve = !!run.confirmed || !!run.text.trim() && (run.stopping || event.error === 'no-speech' || event.error === 'network');
        finish(run,preserve,true);
        if (preserve) notice('听写已结束，请核对草稿。');
        else if (event.error === 'no-speech' || event.error === 'aborted') notice(reason);
        else help(reason);
      };
      rec.onend = () => finish(run,true);
      run.timer = env.setTimeout(complete,90000);
      update();
      try { rec.start(); }
      catch {
        if (input !== run) return;
        finish(run,false,true);
        help('麦克风启动失败，请检查浏览器权限。');
      }
    }

    function silence(run) {
      if (!run.utterance) return;
      // Both synchronous cancel events and delayed callbacks must be inert.
      run.utterance = null;
      try { synth.cancel(); } catch {}
    }
    function stop() {
      if (!player) return;
      const run = player;
      player = null;
      silence(run);
      update();
    }
    // Cancel queued audio on backgrounding or output changes. A manual resume
    // starts the interrupted sentence over, without losing the rest of the answer.
    function interrupt() {
      if (input) {
        if (input.confirmed) input.text=input.confirmed;
        finish(input,true,true);
      }
      if (!player || player.interrupted) return;
      player.paused = player.interrupted = true;
      silence(player);
      update();
    }
    function playPart(run) {
      if (run !== player || run.paused) return;
      if (run.index >= run.chunks.length) {
        player = null; update(); return;
      }
      try {
        const utterance = new env.SpeechSynthesisUtterance(run.chunks[run.index]);
        run.utterance = utterance;
        utterance.lang = 'zh-CN';
        utterance.rate = rate;
        const list = voices();
        const choice = (voiceURI && list.find(v => v.voiceURI === voiceURI)) ||
          list.find(v => v.localService && /^zh[-_]CN\b/i.test(v.lang)) ||
          list.find(v => v.localService);
        if (choice) { utterance.voice = choice; utterance.lang = choice.lang; }
        utterance.onend = () => {
          if (run !== player || run.utterance !== utterance) return;
          run.utterance = null;
          // Some engines end an utterance instead of suspending it on pause.
          if (run.paused) return;
          run.index++;
          if (run.index === run.chunks.length) { player = null; update(); }
          else playPart(run);
        };
        utterance.onerror = event => {
          if (run !== player || run.utterance !== utterance) return;
          if (['interrupted','canceled','audio-busy','audio-hardware'].includes(event?.error)) {
            interrupt(); notice('音频已中断，点继续可从本句恢复。'); return;
          }
          stop(); notice('朗读中断，请检查设备上的中文语音设置。');
        };
        update();
        if (run !== player || run.utterance !== utterance || run.paused) return;
        if (synth.paused) synth.resume();
        synth.speak(utterance);
      } catch {
        stop(); notice('无法开始朗读，请检查系统语音设置。');
      }
    }
    function toggle() {
      if (input) return false;
      const run = player;
      if (!run) return;
      run.paused = !run.paused;
      try {
        if (run.paused) synth.pause();
        else if (run.utterance) synth.resume();
        else { run.interrupted = false; playPart(run); }
        update();
      } catch { stop(); notice('当前设备无法暂停或继续朗读。'); }
    }
    function start(source,text,paused) {
      if (input) return notice('请先结束听写，再朗读回答。');
      if (!synth || !env.SpeechSynthesisUtterance) return notice('当前浏览器不支持朗读，可尝试系统的朗读功能。');
      const chunks = spokenChunks(text);
      if (!chunks.length) return notice('跳过代码和链接后，没有可朗读的文字。');
      stop();
      player = {source,chunks,index:0,paused,utterance:null};
      if (paused) update();
      else playPart(player);
    }
    function read(source,text) {
      if (player?.source === source) return toggle();
      start(source,text,false);
    }
    // Opening the picker must never speak. Only an explicit choice can
    // start playback while the reader is paused or interrupted.
    function prepare(source,text) {
      if (input) return false;
      if (!source) return false;
      if (player?.source !== source) start(source,text,true);
      else if (!player.paused) {
        player.paused = true;
        silence(player);
        update();
      }
      return !!player && player.source === source;
    }
    function segments(offset,count) {
      if (!player || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(count) || count < 1) return [];
      return player.chunks.slice(offset,offset + count);
    }
    function seek(position,play = false) {
      if (input) return false;
      const run = player;
      if (!run || !Number.isInteger(position) || position < 1 || position > run.chunks.length) return;
      silence(run);
      run.index = position - 1;
      if (play) run.paused = run.interrupted = false;
      if (run.paused) update();
      else playPart(run);
    }
    function changeRate(value) {
      if (![0.8,1,1.2,1.5,2].includes(value)) return;
      rate = value;
      update();
    }
    function chooseVoice(value) {
      voiceURI = typeof value === 'string' ? value : '';
    }
    return {
      supported:!!Recognition && env.isSecureContext !== false,
      state,listen,complete,cancel,read,toggle,stop,prepare,segments,seek,changeRate,voices,chooseVoice,interrupt,
      reset() { cancel(); stop(); }
    };
  }

  globalThis.CodexVoice = {create,spokenChunks};
})();
