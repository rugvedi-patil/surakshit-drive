const crypto = require('node:crypto');

function getKey() {
    const secret = process.env.VAULT_MASTER_KEY;

    if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) {
        throw new Error('Invalid vault master key');
    }

    return Buffer.from(crypto.hkdfSync(
        'sha256',
        Buffer.from(secret, 'hex'),
        Buffer.from('surakshit-drive-v2'),
        Buffer.from('face-storage-v1'),
        32
    ));
}

function encrypt(buffer, userId) {
    const key = getKey();
    try {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

        cipher.setAAD(Buffer.from(String(userId)));

        const ciphertext = Buffer.concat([
            cipher.update(buffer),
            cipher.final()
        ]);

        return Buffer.concat([
            Buffer.from('SDF1'),
            iv,
            cipher.getAuthTag(),
            ciphertext
        ]);
    } finally {
        key.fill(0);
    }
}

function decrypt(buffer, userId) {
    if (buffer.length < 32 ||
        buffer.subarray(0, 4).toString() !== 'SDF1') {
        throw new Error('Invalid biometric data');
    }

    const key = getKey();

    try {
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm', key, buffer.subarray(4, 16)
        );

        decipher.setAAD(Buffer.from(String(userId)));
        decipher.setAuthTag(buffer.subarray(16, 32));

        return Buffer.concat([
            decipher.update(buffer.subarray(32)),
            decipher.final()
        ]);
    } finally {
        key.fill(0);
    }
}

module.exports = { encrypt, decrypt };
