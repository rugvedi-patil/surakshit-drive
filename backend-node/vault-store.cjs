const vault = require('./vault-security.cjs');
const { validate } = require('./vault-vocabulary.cjs');

function createVaultStore(db) {

    function ref(userId) {
        if (typeof userId !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(userId)) {
            throw new Error('Invalid user identity.');
        }

        return db.collection('vaultSettings').doc(userId);
    }

    async function status(userId) {
        const snapshot = await ref(userId).get();

        return {
            configured: snapshot.exists,
            updatedAt: snapshot.exists
                ? snapshot.data().updatedAt || null
                : null
        };
    }

    async function setup(userId, phrase, phraseVoice) {
        if (
            !phraseVoice ||
            !Array.isArray(phraseVoice.embedding) ||
            phraseVoice.embedding.length !== 192 ||
            !phraseVoice.embedding.every(Number.isFinite) ||
            phraseVoice.sampleCount !== 3
        ) {
            throw new Error('Phrase voice enrollment required.');
        }

        const result = validate(phrase);

        if (!result.valid) {
            throw new Error('Invalid passphrase.');
        }

        const now = new Date().toISOString();

        await ref(userId).create({
            passphrase: vault.protectPassphrase(
                result.passphrase, userId
            ),
            phraseVoice,
            vaultKey: vault.createVaultKey(userId),
            version: 1,
            revision: 1,
            createdAt: now,
            updatedAt: now
        });

        return { configured: true };
    }

    async function getRecord(userId) {
        const snapshot = await ref(userId).get();

        if (!snapshot.exists) {
            throw new Error('Vault is not configured.');
        }

        return snapshot.data();
    }

    async function reveal(userId) {
        const record = await getRecord(userId);

        return vault.revealPassphrase(
            record.passphrase, userId
        );
    }

    async function change(
        userId, phrase, phraseVoice, expectedRevision
    ) {
        if (
            !phraseVoice ||
            !Array.isArray(phraseVoice.embedding) ||
            phraseVoice.embedding.length !== 192 ||
            !phraseVoice.embedding.every(Number.isFinite) ||
            phraseVoice.sampleCount !== 3
        ) {
            throw new Error('Phrase voice enrollment required.');
        }

        const result = validate(phrase);

        if (!result.valid) {
            throw new Error('Invalid passphrase.');
        }

        const document = ref(userId);

        await db.runTransaction(async tx => {
            const snapshot = await tx.get(document);

            if (!snapshot.exists) {
                throw new Error('Vault is not configured.');
            }

            if (
                !Number.isInteger(expectedRevision) ||
                snapshot.data().revision !== expectedRevision
            ) {
                throw new Error('Vault revision changed.');
            }

            tx.update(document, {
                passphrase: vault.protectPassphrase(
                    result.passphrase, userId
                ),
                phraseVoice,
                revision: snapshot.data().revision + 1,
                updatedAt: new Date().toISOString()
            });
        });

        return { changed: true };
    }

    async function verify(userId, phrase) {
        const record = await getRecord(userId);

        return vault.verifyPassphrase(
            phrase, record.passphrase, userId
        );
    }

    async function getVaultKey(userId) {
        const record = await getRecord(userId);

        return vault.unlockVaultKey(
            record.vaultKey, userId
        );
    }

    return {
        status,
        setup,
        reveal,
        change,
        verify,
        getVaultKey
    };
}

module.exports = { createVaultStore };
