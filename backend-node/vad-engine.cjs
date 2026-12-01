const sherpa = require('sherpa-onnx-node');
const path = require('path');

function detectSpeech(filename) {
  const audio = sherpa.readWave(filename);

  if (audio.sampleRate !== 16000) {
    throw new Error('Expected 16 kHz audio');
  }

  const vad = new sherpa.Vad({
    sileroVad: {
      model: path.join(__dirname, 'models/voice/silero_vad.onnx'),
      threshold: 0.5,
      minSilenceDuration: 0.25,
      minSpeechDuration: 0.25,
      windowSize: 512,
      maxSpeechDuration: 20
    },
    sampleRate: 16000,
    numThreads: 1,
    provider: 'cpu',
    debug: false
  }, 30);

  const segments = [];

  function drain() {
    while (!vad.isEmpty()) {
      const segment = vad.front();
      segments.push(Float32Array.from(segment.samples));
      vad.pop();
    }
  }

  for (let i = 0; i < audio.samples.length; i += 512) {
    const chunk = new Float32Array(512);
    chunk.set(audio.samples.slice(i, i + 512));
    vad.acceptWaveform(chunk);
    drain();
  }

  vad.flush();
  drain();

  const total = segments.reduce(
    (sum, s) => sum + s.length, 0
  );

  const speech = new Float32Array(total);
  let offset = 0;

  for (const segment of segments) {
    speech.set(segment, offset);
    offset += segment.length;
  }

  return {
    samples: speech,
    sampleRate: 16000,
    originalDuration: audio.samples.length / 16000,
    speechDuration: total / 16000,
    speechRatio: total / audio.samples.length,
    segments: segments.length
  };
}

module.exports = { detectSpeech };
