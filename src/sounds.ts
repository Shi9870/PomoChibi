import type { CycleSettings } from "./cycle";

export const events = ["focus", "rest", "water", "movement"] as const;
export type Cue = typeof events[number];
export const names = ["經典", "柔和", "清脆", "像素"] as const;
const RATE = 44100;
type Clip = { name: string; samples: Float32Array };
export type SoundSettings = {
  volume: number;
  timer: boolean;
  water: boolean;
  movement: boolean;
  tones: Record<Cue, number | Clip>;
};

export function defaults(legacy?: CycleSettings): SoundSettings {
  return {
    timer: legacy?.soundEnabled ?? true, volume: legacy?.soundVolumePercent ?? 70,
    water: false, movement: false, tones: { focus: 0, rest: 0, water: 1, movement: 1 },
  };
}

export function parseSounds(data: unknown, legacy?: CycleSettings): SoundSettings {
  const result = defaults(legacy);
  if (!data || typeof data !== "object") return result;
  const raw = data as Partial<SoundSettings>;
  for (const key of ["timer", "water", "movement"] as const) {
    if (typeof raw[key] === "boolean") result[key] = raw[key];
  }
  if (typeof raw.volume === "number" && Number.isInteger(raw.volume) && raw.volume >= 0 && raw.volume <= 100)
    result.volume = raw.volume;
  for (const id of events) {
    const tone = raw.tones?.[id];
    if (typeof tone === "number" && Number.isInteger(tone) && tone >= 0 && tone < names.length)
      result.tones[id] = tone;
    else if (tone && typeof tone === "object" && typeof tone.name === "string" &&
      tone.samples instanceof Float32Array && tone.samples.length > 0 && tone.samples.length <= RATE * 5 &&
      tone.samples.every(Number.isFinite)) result.tones[id] = tone;
  }
  return result;
}

// One atomic record in the WebView profile. Store decoded audio, not paths or tags.
function record(action: "read" | "save" | "clear", value?: SoundSettings): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("pomo-chibi.sounds.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("sounds");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("sounds", action === "read" ? "readonly" : "readwrite");
        const store = tx.objectStore("sounds");
        const op = action === "read" ? store.get(1) : action === "clear" ? store.clear() : store.put(value, 1);
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
      } catch (e) { reject(e); }
      finally { db.close(); }
    };
  });
}

export async function importSound(file: File): Promise<Clip> {
  if (!/\.(wav|mp3|ogg)$/i.test(file.name)) throw Error("請選擇 WAV、MP3 或 OGG 音效。");
  if (file.size > 5 * 1024 * 1024) throw Error("檔案超過 5 MB，請選小一點的音效。");
  const decoder = new OfflineAudioContext(1, 1, RATE);
  const buffer = await decoder.decodeAudioData(await file.arrayBuffer());
  if (buffer.duration > 5) throw Error("音效超過 5 秒，請選短一點的音效。");
  const samples = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < samples.length; i++) samples[i] += channel[i] / buffer.numberOfChannels;
  }
  return { name: file.name, samples };
}

// The approved preview's four timbres. Columns follow events; pairs are Hz and seconds.
const notes = [
  [[[659.25, 0], [880, .16]], [[523.25, 0]], [[784, 0]], [[587, 0], [659, .14]]],
  [[[587, 0], [784, .19]], [[523, 0], [392, .21]], [[698, 0]], [[440, 0], [523, .2]]],
  [[[784, 0], [1046.5, .22]], [[659, 0]], [[988, 0]], [[698, 0], [880, .23]]],
  [[[523, 0], [784, .11]], [[659, 0], [440, .12]], [[880, 0]], [[440, 0], [587, .12]]],
];
export function synth(kind: number, event: Cue, rate: number) {
  const score = notes[kind][events.indexOf(event)];
  const length = [.25, .56, 1.12, .15][kind];
  const samples = new Float32Array(Math.ceil((score[score.length - 1][1] + length) * rate));
  const { sin, exp, PI } = Math;
  for (const [frequency, start] of score) {
    const offset = Math.round(start * rate);
    for (let j = 0; j < rate * length; j++) {
      const t = j / rate, x = 2 * PI * frequency * t;
      let v = 0;
      if (kind === 0) v = sin(x) * (t < .02 ? .0001 * 4000 ** (t / .02) : .4 * (1 / 4000) ** ((t - .02) / .22));
      if (kind === 1) v = (1 - exp(-630*t)) * (.245*sin(x)*exp(-10*t) + .074*sin(3.96*x)*exp(-38*t) + .035*sin(1.995*x)*exp(-21*t));
      if (kind === 2) v = (1 - exp(-420*t)) * (.132*sin(x)*exp(-4.9*t) + .054*sin(2.013*x)*exp(-7*t) + .031*sin(2.71*x)*exp(-12*t) + .016*sin(4.16*x)*exp(-20*t));
      if (kind === 3) {
        let pulse = 0;
        for (let k = 1; k <= 13; k += 2) pulse += sin(x*k)/k;
        v = .147 * pulse * Math.min(1, t/.004) * (t < .075 ? 1 : .52) * exp(-6*t);
      }
      samples[offset+j] += v * Math.min(1, (length-t)/.012);
    }
  }
  return samples;
}

export function audible(settings: SoundSettings, id: Cue, following: boolean, music: boolean) {
  if (!settings.volume) return false;
  return id === "water" || id === "movement" ? settings[id] && !music : settings.timer && !following;
}

export function createSounds() {
  let saved = defaults();
  let context: AudioContext | undefined;
  let playing: { source: AudioBufferSourceNode; gain: GainNode; preview: boolean; id: Cue } | undefined;
  let ready = Promise.resolve();
  let failed = false;

  function stop() {
    playing?.source.stop();
    playing = undefined;
  }

  function prepare() {
    const ctx = context ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return ctx;
  }

  function play(id: Cue, settings: SoundSettings, preview: boolean) {
    stop();
    if (!settings.volume) return;
    try {
      const ctx = prepare();
      const tone = settings.tones[id];
      const rate = typeof tone === "number" ? ctx.sampleRate : RATE;
      const samples = typeof tone === "number" ? synth(tone, id, rate) : tone.samples;
      const buffer = ctx.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      const gain = ctx.createGain();
      gain.gain.value = settings.volume / 100;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain).connect(ctx.destination);
      source.onended = () => { if (playing?.source === source) playing = undefined; };
      source.start();
      playing = { source, gain, preview, id };
    } catch { if (preview) throw Error("無法播放，請檢查音訊裝置。"); }
  }

  return {
    // Keep the user gesture from starting a cycle available to Web Audio.
    prime() {
      if (!saved.volume || !(saved.timer || saved.water || saved.movement)) return;
      try { prepare(); } catch { /* Retry when the cue is due. */ }
    },
    load(legacy: CycleSettings) {
      saved = defaults(legacy);
      ready = record("read").then(value => { saved = parseSounds(value, legacy); }).catch(() => { failed = true; });
    },
    async draft() {
      await ready;
      return { ...saved, tones: { ...saved.tones } };
    },
    failed: () => failed,
    async save(value: SoundSettings) {
      await record("save", value);
      saved = value;
      if (playing && !playing.preview) stop();
      failed = false;
    },
    async clear() { stop(); await record("clear"); },
    preview: (id: Cue, draft: SoundSettings) => play(id, draft, true),
    volume(percent: number) {
      if (playing?.preview) playing.gain.gain.value = percent / 100;
    },
    stopPreview() { if (playing?.preview) stop(); },
    stopReminder() { if (!playing?.preview && (playing?.id === "water" || playing?.id === "movement")) stop(); },
    stop,
    cue(id: Cue, following: boolean, music: boolean) {
      if (audible(saved, id, following, music)) play(id, saved, false);
    },
  };
}
export type Sounds = ReturnType<typeof createSounds>;
