const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const voice = require('./voice-service.cjs');
const { validate } = require('./vault-vocabulary.cjs');

function inspectSample(buffer, phrase, identity) {
    if (
        !Buffer.isBuffer(buffer) ||
        buffer.length < 44 ||
        buffer.length > 700000 ||
        buffer.toString('ascii', 0, 4) !== 'RIFF' ||
        buffer.toString('ascii', 8, 12) !== 'WAVE'
    ) {
        return {
            valid: false,
            reason: 'Invalid audio recording.'
        };
    }

    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'vault-sample-')
    );

    try {
        const filename = path.join(directory, 'sample.wav');

        fs.writeFileSync(filename, buffer, {
            mode: 0o600,
            flag: 'wx'
        });

        const result = identity
            ? voice.verifySpokenPassphrase(filename, identity)
            : voice.inspectEnrollmentSpeech(filename);

        if (!result.verified) {
            const messages = {
                SPEAKER_MISMATCH:
                    'Voice identity did not match.',
                INSUFFICIENT_SPEECH:
                    'Speak clearly and slightly slower.',
                SPEECH_NOT_RECOGNIZED:
                    'Speech was unclear. Please retry.',
                INVALID_PASSPHRASE:
                    'The spoken phrase was unclear.'
            };

            return {
                valid: false,
                reason: messages[result.reason] ||
                    'Voice validation failed.'
            };
        }

        const spoken = validate(result.passphrase);

        if (!spoken.valid || spoken.passphrase !== phrase) {
            return {
                valid: false,
                reason: 'Spoken words did not match the selected phrase.'
            };
        }

        return {
            valid: true,
            hash: crypto.createHash('sha256')
                .update(buffer).digest('hex')
        };

    } finally {
        fs.rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

function buildTemplate(samples) {
    if (samples.length !== 3) {
        throw new Error('Three samples required.');
    }

    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'vault-template-')
    );

    try {
        const filenames = samples.map((sample, i) => {
            const filename = path.join(
                directory, `sample-${i}.wav`
            );

            fs.writeFileSync(filename, sample, {
                mode: 0o600,
                flag: 'wx'
            });

            return filename;
        });

        const embedding = voice.createTemplate(filenames);

        return {
            embedding: Array.from(embedding),
            model: 'campplus-192',
            sampleCount: 3,
            enrolledAt: new Date().toISOString()
        };

    } finally {
        fs.rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

module.exports = { inspectSample, buildTemplate };
