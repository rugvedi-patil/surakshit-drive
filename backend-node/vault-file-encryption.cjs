const crypto = require('node:crypto');

const MAGIC = Buffer.from('SDV2');

function encrypt(buffer, vaultKey, userId, fileId) {
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        'aes-256-gcm', vaultKey, iv
    );

    cipher.setAAD(
        Buffer.from(JSON.stringify([
            'SDV2', userId, fileId
        ]))
    );

    const ciphertext = Buffer.concat([
        cipher.update(buffer),
        cipher.final()
    ]);

    return Buffer.concat([
        MAGIC,
        iv,
        cipher.getAuthTag(),
        ciphertext
    ]);
}

function decrypt(buffer, vaultKey, userId, fileId) {
    if (
        buffer.length < 32 ||
        !buffer.subarray(0, 4).equals(MAGIC)
    ) {
        throw new Error('Invalid encrypted file.');
    }

    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        vaultKey,
        buffer.subarray(4, 16)
    );

    decipher.setAAD(
        Buffer.from(JSON.stringify([
            'SDV2', userId, fileId
        ]))
    );

    decipher.setAuthTag(buffer.subarray(16, 32));

    return Buffer.concat([
        decipher.update(buffer.subarray(32)),
        decipher.final()
    ]);
}

module.exports = { encrypt, decrypt };
