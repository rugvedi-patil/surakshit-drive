
const { detectSpeech } = require('./vad-engine.cjs');

function checkSpeechQuality(filename) {
  const result = detectSpeech(filename);

  return {
    valid: result.speechDuration >= 1.5,
    speechDuration: result.speechDuration
  };
}

const sherpa = require('sherpa-onnx-node');
const path = require('path');

const THRESHOLD = 0.72;
const models = path.join(__dirname, 'models', 'voice');

let extractor;
let recognizer;

function initialize() {
    if (extractor && recognizer) return;

    extractor = new sherpa.SpeakerEmbeddingExtractor({
        model: path.join(models, 'campplus.onnx'),
        numThreads: 2,
        provider: 'cpu',
        debug: false
    });

    recognizer = new sherpa.OfflineRecognizer({
        featConfig: {
            sampleRate: 16000,
            featureDim: 80
        },
        modelConfig: {
            whisper: {
                encoder: path.join(
                    models, 'whisper',
                    'tiny.en-encoder.int8.onnx'
                ),
                decoder: path.join(
                    models, 'whisper',
                    'tiny.en-decoder.int8.onnx'
                ),
                language: 'en',
                task: 'transcribe'
            },
            tokens: path.join(
                models, 'whisper',
                'tiny.en-tokens.txt'
            ),
            numThreads: 2,
            provider: 'cpu',
            debug: false
        },
        decodingMethod: 'greedy_search'
    });
}

function normalize(vector) {
    const norm = Math.sqrt(
        vector.reduce((sum, x) => sum + x * x, 0)
    );

    if (!Number.isFinite(norm) || norm === 0) {
        throw new Error('Invalid voice embedding');
    }

    return Array.from(vector, x => x / norm);
}

function readAudio(filename) {
    const audio = sherpa.readWave(filename);

    if (
        audio.sampleRate !== 16000 ||
        !audio.samples ||
        audio.samples.length < 48000 ||
        audio.samples.length > 320000
    ) {
        throw new Error(
            'Audio must be 16kHz and 3–20 seconds long'
        );
    }

    return audio;
}

function getEmbedding(audio) {
    initialize();

    const stream = extractor.createStream();

    stream.acceptWaveform({
        sampleRate: audio.sampleRate,
        samples: audio.samples
    });

    stream.inputFinished();

    if (!extractor.isReady(stream)) {
        throw new Error('Insufficient voice recording');
    }

    return normalize(extractor.compute(stream));
}

function transcribe(audio) {
    initialize();

    const stream = recognizer.createStream();

    stream.acceptWaveform({
        sampleRate: audio.sampleRate,
        samples: audio.samples
    });

    recognizer.decode(stream);

    return recognizer.getResult(stream).text.trim();
}

function similarity(a, b) {
    if (a.length !== b.length) {
        throw new Error('Invalid template dimensions');
    }

    return a.reduce(
        (sum, x, i) => sum + x * b[i], 0
    );
}

function createTemplate(filenames) {
    if (filenames.length !== 3) {
        throw new Error('Three voice samples required');
    }

    const embeddings = filenames.map(
        file => getEmbedding(readAudio(file))
    );

    const consistency = [];

    for (let i = 0; i < embeddings.length; i++) {
        for (let j = i + 1; j < embeddings.length; j++) {
            consistency.push(
                similarity(embeddings[i], embeddings[j])
            );
        }
    }

    if (Math.min(...consistency) < 0.60) {
        throw new Error(
            'Voice samples are inconsistent. Record again.'
        );
    }

    return normalize(
        embeddings[0].map((_, i) =>
            embeddings.reduce(
                (sum, vector) => sum + vector[i], 0
            ) / embeddings.length
        )
    );
}

function extractChallenge(text) {
    const words = {
        zero: '0', one: '1', two: '2',
        three: '3', four: '4', five: '5',
        six: '6', seven: '7', eight: '8',
        nine: '9'
    };

    const cleaned = text.toLowerCase()
        .replace(/[.,!?;:]/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');

    const match = cleaned.match(
        /^my security code is (.+)$/
    );

    if (!match) return null;

    let digits = '';

    for (const token of match[1].split(' ')) {
        if (/^\d+$/.test(token)) {
            digits += token;
        } else if (
            Object.prototype.hasOwnProperty.call(words, token)
        ) {
            digits += words[token];
        } else {
            return null;
        }
    }

    return /^\d{6}$/.test(digits) ? digits : null;
}


const { enhanceAudio } = require('./audio-enhancement.cjs');
const enhancementFs = require('fs');

function transcribeEnhanced(filename) {
    let enhanced;

    try {
        enhanced = enhanceAudio(filename);

        const audio = readAudio(enhanced);

        return transcribe(audio);

    } finally {
        if (enhanced) {
            try {
                enhancementFs.unlinkSync(enhanced);
            } catch {}
        }
    }
}


function getEnhancedEmbedding(filename) {
    let enhanced;

    try {
        enhanced = enhanceAudio(filename);
        return getEmbedding(readAudio(enhanced));
    } finally {
        if (enhanced) {
            try {
                enhancementFs.unlinkSync(enhanced);
            } catch {}
        }
    }
}

function verify(filename, template, expectedChallenge) {
  const quality = checkSpeechQuality(filename);

  if (!quality.valid) {
    return {
      verified: false,
      speakerPassed: false,
      challengePassed: false,
      reason: 'INSUFFICIENT_SPEECH'
    };
  }

    if (
        !Array.isArray(template) ||
        template.length !== 192 ||
        !template.every(Number.isFinite)
    ) {
        throw new Error('Invalid voice template');
    }

    if (!/^\d{6}$/.test(expectedChallenge)) {
        throw new Error('Invalid challenge');
    }

    const audio = readAudio(filename);

    const score = similarity(
        normalize(template),
        getEmbedding(audio)
    );

    const transcript = transcribe(audio);
    const digits = extractChallenge(transcript);

    console.log('[Voice identity check]', {
        similarity: Number(score.toFixed(4)),
        threshold: THRESHOLD,
        passed: score >= THRESHOLD
    });

    const enhancedScore = similarity(
        normalize(template),
        getEnhancedEmbedding(filename)
    );

    console.log('[Speaker comparison]', {
        original: Number(score.toFixed(4)),
        enhanced: Number(enhancedScore.toFixed(4)),
        threshold: THRESHOLD
    });

    const speakerPassed = score >= THRESHOLD;
    const challengePassed = digits === expectedChallenge;

    return {
        verified: speakerPassed && challengePassed,
        speakerPassed,
        challengePassed
    };
}


function verifySpokenPassphrase(filename, template) {
  const quality = checkSpeechQuality(filename);

  if (!quality.valid) {
    return {
      verified: false,
      speakerPassed: false,
      challengePassed: false,
      reason: 'INSUFFICIENT_SPEECH'
    };
  }

    if (
        !Array.isArray(template) ||
        template.length !== 192 ||
        !template.every(Number.isFinite)
    ) {
        throw new Error('Invalid voice template');
    }

    const audio = readAudio(filename);

    const score = similarity(
        normalize(template),
        getEmbedding(audio)
    );

    console.log(
        '[Voice passphrase similarity]',
        score.toFixed(4)
    );

    if (score < THRESHOLD) {
        return {
            verified: false,
            reason: 'SPEAKER_MISMATCH'
        };
    }

    const transcript = transcribe(audio);

    if (!transcript || /[\[\]]/.test(transcript)) {
        return {
            verified: false,
            reason: 'SPEECH_NOT_RECOGNIZED'
        };
    }

    const passphrase = transcript
        .trim()
        .toLowerCase()
        .replace(/[^\w\s]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (
        passphrase.length < 8 ||
        passphrase.length > 128
    ) {
        return {
            verified: false,
            reason: 'INVALID_PASSPHRASE'
        };
    }

    return {
        verified: true,
        passphrase
    };
}


function inspectEnrollmentSpeech(filename) {
    const quality = checkSpeechQuality(filename);

    if (!quality.valid) {
        return {
            verified: false,
            reason: 'INSUFFICIENT_SPEECH'
        };
    }

    const audio = readAudio(filename);
    const transcript = transcribe(audio);

    if (!transcript || /[\\[\\]]/.test(transcript)) {
        return {
            verified: false,
            reason: 'SPEECH_NOT_RECOGNIZED'
        };
    }

    const passphrase = transcript
        .trim()
        .toLowerCase()
        .replace(/[^\\w\\s]/gi, '')
        .replace(/\\s+/g, ' ')
        .trim();

    return {
        verified: true,
        passphrase
    };
}

module.exports = {
    inspectEnrollmentSpeech,
    verifySpokenPassphrase,
    initialize,
    createTemplate,
    verify,
    extractChallenge
};
