const express = require('express');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const encryption = require('./vault-file-encryption.cjs');

const scrypt = promisify(crypto.scrypt);

function validPassword(password) {
    return typeof password === 'string' &&
        password.length >= 12 &&
        password.length <= 128;
}

function tokenHash(token) {
    return crypto.createHash('sha256')
        .update(token).digest('hex');
}

async function createShare(db, options) {
    const {
        userId, fileId, key,
        password, expiryMinutes
    } = options;

    if (!validPassword(password)) {
        throw new Error('INVALID_PASSWORD');
    }

    if (
        !Number.isInteger(expiryMinutes) ||
        expiryMinutes < 1 ||
        expiryMinutes > 10080
    ) {
        throw new Error('INVALID_EXPIRY');
    }

    const token = crypto.randomBytes(32).toString('hex');
    const id = tokenHash(token);
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);

    const shareKey = crypto.randomBytes(32);
    const shareDirectory = path.join(
        __dirname, 'uploads_encrypted', 'shares'
    );
    const sharePath = path.join(shareDirectory, id + '.enc');

    let plaintext;
    let derived;
    let saved = false;
    let written = false;

    try {
        const snapshot = await db.collection('files')
            .doc(fileId).get();

        const file = snapshot.data();

        if (!file || file.userId !== userId ||
            file.encryptionVersion !== 'SDV2') {
            throw new Error('INVALID_FILE');
        }

        plaintext = encryption.decrypt(
            await fs.readFile(file.storagePath),
            key, userId, fileId
        );

        const encryptedCopy = encryption.encrypt(
            plaintext, shareKey, userId, id
        );

        await fs.mkdir(shareDirectory, {
            recursive: true, mode: 0o700
        });

        await fs.writeFile(sharePath, encryptedCopy, {
            mode: 0o600, flag: 'wx'
        });

        written = true;
        derived = await scrypt(password, salt, 32);
        const cipher = crypto.createCipheriv(
            'aes-256-gcm', derived, iv
        );

        cipher.setAAD(Buffer.from(id));

        const wrapped = Buffer.concat([
            cipher.update(shareKey),
            cipher.final()
        ]);

        await db.collection('secureShares').doc(id).create({
            userId,
            fileId,
            salt: salt.toString('base64'),
            iv: iv.toString('base64'),
            wrappedKey: wrapped.toString('base64'),
            version: 'isolated-share-v1',
            tag: cipher.getAuthTag().toString('base64'),
            expiresAt: Date.now() + expiryMinutes * 60000,
            createdAt: Date.now()
        });

        saved = true;
        return token;

    } finally {
        shareKey.fill(0);
        if (derived) derived.fill(0);
        if (plaintext) plaintext.fill(0);

        if (written && !saved) {
            await fs.unlink(sharePath).catch(() => {});
        }
    }
}

function publicRoutes(db) {
    const router = express.Router();
    const attempts = new Map();

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        res.set('Referrer-Policy', 'no-referrer');
        next();
    });

    router.get('/:token', (req, res) => {
        if (!/^[a-f0-9]{64}$/.test(req.params.token)) {
            return res.sendStatus(404);
        }

        res.sendFile(
            path.join(__dirname, '../public/shared-v2.html')
        );
    });

    router.post('/:token/download', async (req, res) => {
        let derived;
        let key;

        try {
            const token = req.params.token;
            const password = req.body?.password;

            if (
                !/^[a-f0-9]{64}$/.test(token) ||
                !validPassword(password)
            ) {
                return res.status(400).json({
                    error: 'Invalid link or recipient password.'
                });
            }

            const now = Date.now();

            for (const [id, entry] of attempts) {
                if (entry.until <= now) attempts.delete(id);
            }

            const id = tokenHash(token);

            const snapshot = await db
                .collection('secureShares').doc(id).get();

            const share = snapshot.data();

            if (!share ||
                share.version !== 'isolated-share-v1' ||
                share.expiresAt <= now) {
                return res.status(410).json({
                    error: 'This sharing link is invalid or expired.'
                });
            }

            const attempt = attempts.get(id) || {
                count: 0,
                until: now + 60000
            };

            if (attempt.count >= 5) {
                return res.status(429).json({
                    error: 'Too many attempts. Wait one minute.'
                });
            }

            attempt.count++;
            attempts.set(id, attempt);

            derived = await scrypt(
                password,
                Buffer.from(share.salt, 'base64'),
                32
            );

            try {
                const decipher = crypto.createDecipheriv(
                    'aes-256-gcm',
                    derived,
                    Buffer.from(share.iv, 'base64')
                );

                decipher.setAAD(Buffer.from(id));

                decipher.setAuthTag(
                    Buffer.from(share.tag, 'base64')
                );

                key = Buffer.concat([
                    decipher.update(
                        Buffer.from(share.wrappedKey, 'base64')
                    ),
                    decipher.final()
                ]);

            } catch {
                return res.status(403).json({
                    error: 'Incorrect recipient password.'
                });
            }

            const fileSnapshot = await db
                .collection('files')
                .doc(share.fileId).get();

            const file = fileSnapshot.data();

            if (
                !file ||
                file.userId !== share.userId ||
                file.encryptionVersion !== 'SDV2'
            ) {
                return res.status(404).json({
                    error: 'This file is no longer available.'
                });
            }

            const encrypted = await fs.readFile(
                path.join(
                    __dirname,
                    'uploads_encrypted',
                    'shares',
                    id + '.enc'
                )
            );

            const decrypted = encryption.decrypt(
                encrypted,
                key,
                share.userId,
                id
            );

            if (share.expiresAt <= Date.now()) {
                decrypted.fill(0);

                return res.status(410).json({
                    error: 'This sharing link has expired.'
                });
            }

            res.attachment(file.originalName);
            res.type('application/octet-stream');
            res.send(decrypted);

        } catch (error) {
            console.error('[Secure sharing]', error.name);

            res.status(500).json({
                error: 'Download could not be completed.'
            });

        } finally {
            if (derived) derived.fill(0);
            if (key) key.fill(0);
        }
    });

    return router;
}

module.exports = {
    createShare,
    publicRoutes,
    validPassword
};
