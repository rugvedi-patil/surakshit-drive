const voice = require('./voice-service.cjs');

function normalize(phrase) {
    return String(phrase || '')
        .toLowerCase()
        .trim()
        .replace(/[.,!?]/g, '')
        .replace(/\s+/g, ' ');
}

function validateTemplate(template) {
    return Array.isArray(template) &&
        template.length === 192 &&
        template.every(Number.isFinite);
}

async function enrollPhrase(
    recordings,
    expectedPhrase,
    generalTemplate
) {
    if (!Array.isArray(recordings) ||
        recordings.length !== 3) {
        throw new Error(
            'Exactly three recordings are required.'
        );
    }

    if (!validateTemplate(generalTemplate)) {
        throw new Error(
            'General voice enrollment is required.'
        );
    }

    const expected = normalize(expectedPhrase);

    if (expected.split(' ').length < 4) {
        throw new Error(
            'Select at least four words.'
        );
    }

    for (let i = 0; i < recordings.length; i++) {
        const result =
            await voice.verifySpokenPassphrase(
                recordings[i],
                generalTemplate
            );

        if (!result.verified) {
            throw new Error(
                `Recording ${i + 1}: Voice verification failed.`
            );
        }

        if (normalize(result.passphrase) !== expected) {
            throw new Error(
                `Recording ${i + 1}: Passphrase does not match.`
            );
        }
    }

    const embedding =
        await voice.createTemplate(recordings);

    if (!validateTemplate(embedding)) {
        throw new Error(
            'Unable to create phrase voice template.'
        );
    }

    return {
        embedding,
        model: 'campplus-192',
        version: 1,
        sampleCount: 3,
        createdAt: new Date().toISOString()
    };
}

async function verifyPhrase(
    recording,
    generalTemplate,
    phraseTemplate,
    expectedPhrase
) {
    if (!validateTemplate(generalTemplate) ||
        !validateTemplate(phraseTemplate?.embedding)) {
        return {
            verified: false,
            reason: 'ENROLLMENT_REQUIRED'
        };
    }

    const general =
        await voice.verifySpokenPassphrase(
            recording,
            generalTemplate
        );

    if (!general.verified) {
        return {
            verified: false,
            reason: 'GENERAL_VOICE_MISMATCH'
        };
    }

    const specific =
        await voice.verifySpokenPassphrase(
            recording,
            phraseTemplate.embedding
        );

    if (!specific.verified) {
        return {
            verified: false,
            reason: 'PHRASE_VOICE_MISMATCH'
        };
    }

    const expected = normalize(expectedPhrase);

    if (
        normalize(general.passphrase) !== expected ||
        normalize(specific.passphrase) !== expected
    ) {
        return {
            verified: false,
            reason: 'PASSPHRASE_MISMATCH'
        };
    }

    return { verified: true };
}

module.exports = {
    enrollPhrase,
    verifyPhrase
};
