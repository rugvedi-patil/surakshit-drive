const crypto = require('node:crypto');
const { validate } = require('./vault-vocabulary.cjs');

function getMasterKey() {
    const key = process.env.VAULT_MASTER_KEY;

    if (!key || !/^[a-fA-F0-9]{64}$/.test(key)) {
        throw new Error('Invalid server vault key.');
    }

    return Buffer.from(key, 'hex');
}

function aad(userId, purpose) {
    if (typeof userId !== 'string' || !userId) {
        throw new Error('Invalid user identity.');
    }

    return Buffer.from(
        JSON.stringify(['SDV1', userId, purpose])
    );
}

function seal(value, userId, purpose) {
    const key = getMasterKey();
    const iv = crypto.randomBytes(12);

    try {
        const cipher = crypto.createCipheriv(
            'aes-256-gcm', key, iv
        );

        cipher.setAAD(aad(userId, purpose));

        const ciphertext = Buffer.concat([
            cipher.update(value),
            cipher.final()
        ]);

        return {
            version: 1,
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            ciphertext: ciphertext.toString('base64')
        };
    } finally {
        key.fill(0);
    }
}

function unseal(record, userId, purpose) {
    if (!record || record.version !== 1) {
        throw new Error('Unsupported vault record.');
    }

    const key = getMasterKey();

    try {
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            key,
            Buffer.from(record.iv, 'base64'),
            { authTagLength: 16 }
        );

        decipher.setAAD(aad(userId, purpose));

        decipher.setAuthTag(
            Buffer.from(record.tag, 'base64')
        );

        return Buffer.concat([
            decipher.update(
                Buffer.from(record.ciphertext, 'base64')
            ),
            decipher.final()
        ]);
    } finally {
        key.fill(0);
    }
}

function protectPassphrase(phrase, userId) {
    const result = validate(phrase);

    if (!result.valid) {
        throw new Error('Invalid vault passphrase.');
    }

    return seal(
        Buffer.from(result.passphrase, 'utf8'),
        userId,
        'passphrase'
    );
}

function revealPassphrase(record, userId) {
    const value = unseal(
        record, userId, 'passphrase'
    );

    try {
        return value.toString('utf8');
    } finally {
        value.fill(0);
    }
}

function createVaultKey(userId) {
    const key = crypto.randomBytes(32);

    try {
        return seal(key, userId, 'vault-key');
    } finally {
        key.fill(0);
    }
}

function unlockVaultKey(record, userId) {
    return unseal(record, userId, 'vault-key');
}

function verifyPassphrase(phrase, record, userId) {
    const result = validate(phrase);
    if (!result.valid) return false;

    const expected = unseal(
        record, userId, 'passphrase'
    );

    const supplied = Buffer.from(result.passphrase);

    try {
        return expected.length === supplied.length &&
            crypto.timingSafeEqual(expected, supplied);
    } finally {
        expected.fill(0);
        supplied.fill(0);
    }
}

module.exports = {
    protectPassphrase,
    revealPassphrase,
    createVaultKey,
    unlockVaultKey,
    verifyPassphrase
};
