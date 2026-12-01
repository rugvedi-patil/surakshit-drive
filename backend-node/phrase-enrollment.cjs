const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const voice = require('./voice-service.cjs');
const { validate } = require('./vault-vocabulary.cjs');

async function enrollPhrase(db, userId, phrase, samples) {
    const selected = validate(phrase);

    if (!selected.valid) {
        throw new Error('INVALID_PHRASE');
    }

    if (!Array.isArray(samples) || samples.length !== 3) {
        throw new Error('THREE_RECORDINGS_REQUIRED');
    }

    const settings = await db.collection('vaultSettings')
        .doc(userId).get();

    const identity = await db.collection('voiceTemplates')
        .doc(userId).get();

    const originalTemplate =
        settings.data()?.phraseVoice?.embedding ||
        identity.data()?.embedding ||
        null;

    if (settings.exists && !originalTemplate) {
        throw new Error('VOICE_IDENTITY_REQUIRED');
    }

    const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'surakshit-phrase-')
    );

    fs.chmodSync(directory, 0o700);

    const filenames = [];
    const hashes = new Set();

    try {
        for (let i = 0; i < samples.length; i++) {
            const buffer = samples[i].buffer;

            if (
                !Buffer.isBuffer(buffer) ||
                buffer.length < 44 ||
                buffer.length > 700000 ||
                buffer.toString('ascii', 0, 4) !== 'RIFF' ||
                buffer.toString('ascii', 8, 12) !== 'WAVE'
            ) {
                throw new Error('INVALID_RECORDING');
            }

            const hash = crypto.createHash('sha256')
                .update(buffer).digest('hex');

            if (hashes.has(hash)) {
                throw new Error('DUPLICATE_RECORDING');
            }

            hashes.add(hash);

            const filename = path.join(
                directory, `sample-${i + 1}.wav`
            );

            fs.writeFileSync(filename, buffer, {
                mode: 0o600,
                flag: 'wx'
            });

            filenames.push(filename);

            const result = originalTemplate
                ? voice.verifySpokenPassphrase(
                    filename, originalTemplate
                )
                : voice.inspectEnrollmentSpeech(filename);

            if (!result.verified) {
                const reason = result.reason ||
                    'VOICE_MISMATCH';

                console.warn('[Phrase enrollment]', {
                    sample: i + 1,
                    reason
                });

                throw new Error(
                    `RECORDING_${i + 1}_${reason}`
                );
            }

            const spoken = validate(result.passphrase);

            console.log('[Phrase validation]', {
                sample: i + 1,
                vocabularyValid: spoken.valid,
                reason: spoken.reason || null,
                expectedWordCount: selected.wordCount,
                recognizedWordCount:
                    String(result.passphrase || '')
                        .trim().split(/\\s+/).length,
                exactMatch:
                    spoken.passphrase === selected.passphrase
            });

            if (
                !spoken.valid ||
                spoken.passphrase !== selected.passphrase
            ) {
                throw new Error(
                    `RECORDING_${i + 1}_WORDS_MISMATCH`
                );
            }

            console.log(
                `[Phrase enrollment] Sample ${i + 1}/3 passed`
            );
        }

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

module.exports = { enrollPhrase };
