const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const { requireVerified, requireFileOwner } = require('./security');
const { createVaultStore } = require('./vault-store.cjs');
const { documentName } = require('./document-name.cjs');
const encryption = require('./vault-file-encryption.cjs');
const voice = require('./voice-service.cjs');
const sharing = require('./secure-sharing.cjs');

module.exports = function createVaultFiles(db) {
    const router = express.Router();
    const store = createVaultStore(db);
    const attempts = new Map();

    const directory = path.join(__dirname, 'uploads_encrypted');
    const audioDirectory = path.join(__dirname, 'voice-recordings');

    const upload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: 20 * 1024 * 1024,
            files: 1,
            fields: 2
        }
    });

    const audioUpload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: 700000,
            files: 1,
            fields: 1
        }
    });

    const shareAudioUpload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: 700000,
            files: 1,
            fields: 3,
            parts: 5
        }
    });

    router.use(requireVerified);

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');

        if (req.method === 'POST' &&
            req.get('origin') !==
            req.protocol + '://' + req.get('host')) {
            return res.status(403).json({
                error: 'Invalid request origin.'
            });
        }

        next();
    });

    function rateLimit(req, res, next) {
        const now = Date.now();

        for (const [id, item] of attempts) {
            if (item.expires <= now) attempts.delete(id);
        }

        const id = req.session.userId;
        const item = attempts.get(id) || {
            count: 0,
            expires: now + 60000
        };

        if (item.count >= 5) {
            return res.status(429).json({
                error: 'Too many attempts. Wait one minute.'
            });
        }

        item.count++;
        attempts.set(id, item);
        next();
    }

    router.post('/upload', upload.single('file'),
        async (req, res) => {
            let key;
            let savePath;

            try {
                const userId = req.session.userId;

                if (!(await store.status(userId)).configured) {
                    return res.status(409).json({
                        error: 'Set your master passphrase first.'
                    });
                }

                if (!req.file) {
                    return res.status(400).json({
                        error: 'Select a file first.'
                    });
                }

                const ref = db.collection('files').doc();

                key = await store.getVaultKey(userId);

                const encrypted = encryption.encrypt(
                    req.file.buffer, key, userId, ref.id
                );

                const name = documentName(
                    req.file.originalname,
                    req.body.displayName
                );

                await fs.mkdir(directory, {
                    recursive: true,
                    mode: 0o700
                });

                savePath = path.join(
                    directory,
                    crypto.randomUUID() + '.enc'
                );

                await fs.writeFile(savePath, encrypted, {
                    mode: 0o600,
                    flag: 'wx'
                });

                await ref.create({
                    userId,
                    originalName: name,
                    storagePath: savePath,
                    encryptionVersion: 'SDV2',
                    createdAt: new Date().toISOString()
                });

                savePath = null;

                res.json({
                    success: true,
                    fileId: ref.id,
                    originalName: name
                });

            } catch (error) {
                console.error('[Vault upload]', error.code || error.name);

                res.status(500).json({
                    error: 'Encryption or upload failed.'
                });

            } finally {
                if (key) key.fill(0);
                if (req.file?.buffer) req.file.buffer.fill(0);

                if (savePath) {
                    await fs.unlink(savePath).catch(() => {});
                }
            }
        }
    );

    router.post('/download',
        rateLimit,
        audioUpload.single('audio'),
        requireFileOwner(db),
        async (req, res) => {
            let key;
            let audioPath;

            try {
                const userId = req.session.userId;
                const file = req.ownedFile;

                if (file.encryptionVersion !== 'SDV2') {
                    return res.status(409).json({
                        error: 'This file requires its original passphrase.'
                    });
                }

                const settings = await db
                    .collection('vaultSettings')
                    .doc(userId).get();

                const phraseVoice =
                    settings.data()?.phraseVoice;

                if (
                    !phraseVoice ||
                    !Array.isArray(phraseVoice.embedding) ||
                    phraseVoice.embedding.length !== 192 ||
                    !phraseVoice.embedding.every(Number.isFinite) ||
                    phraseVoice.sampleCount !== 3
                ) {
                    return res.status(409).json({
                        error: 'Complete master passphrase voice enrollment in Vault Security.',
                        code: 'ENROLLMENT_REQUIRED'
                    });
                }

                const audio = req.file?.buffer;

                if (!audio || audio.length < 44 ||
                    audio.toString('ascii', 0, 4) !== 'RIFF' ||
                    audio.toString('ascii', 8, 12) !== 'WAVE') {
                    return res.status(400).json({
                        error: 'Invalid voice recording.'
                    });
                }

                await fs.mkdir(audioDirectory, {
                    recursive: true,
                    mode: 0o700
                });

                audioPath = path.join(
                    audioDirectory,
                    crypto.randomUUID() + '.wav'
                );

                await fs.writeFile(audioPath, audio, {
                    mode: 0o600,
                    flag: 'wx'
                });

                const result = voice.verifySpokenPassphrase(
                    audioPath,
                    phraseVoice.embedding
                );

                if (!result.verified) {
                    return res.status(403).json({
                        error: 'Voice verification failed. Try again.'
                    });
                }

                if (!(await store.verify(
                    userId, result.passphrase
                ))) {
                    return res.status(403).json({
                        error: 'Incorrect master passphrase.'
                    });
                }

                key = await store.getVaultKey(userId);

                const encrypted = await fs.readFile(
                    file.storagePath
                );

                const decrypted = encryption.decrypt(
                    encrypted, key, userId, req.body.fileId
                );

                res.attachment(file.originalName);
                res.type('application/octet-stream');
                res.send(decrypted);

            } catch (error) {
                console.error('[Vault download]', error.code || error.name);

                res.status(500).json({
                    error: 'Download could not be completed.'
                });

            } finally {
                if (key) key.fill(0);

                if (audioPath) {
                    await fs.unlink(audioPath).catch(() => {});
                }
            }
        }
    );

    router.post('/share',
        rateLimit,
        shareAudioUpload.single('audio'),
        requireFileOwner(db),
        async (req, res) => {
            let key;
            let audioPath;

            try {
                const userId = req.session.userId;
                const file = req.ownedFile;

                if (
                    !Number.isInteger(
                        Number(req.body.expiryMinutes)
                    ) ||
                    Number(req.body.expiryMinutes) < 1 ||
                    Number(req.body.expiryMinutes) > 10080
                ) {
                    return res.status(400).json({
                        error: 'Invalid link expiry.'
                    });
                }


                if (file.encryptionVersion !== 'SDV2') {
                    return res.status(409).json({
                        error: 'This file requires its original passphrase.'
                    });
                }

                const settings = await db
                    .collection('vaultSettings')
                    .doc(userId).get();

                const phraseVoice =
                    settings.data()?.phraseVoice;

                if (
                    !phraseVoice ||
                    !Array.isArray(phraseVoice.embedding) ||
                    phraseVoice.embedding.length !== 192 ||
                    !phraseVoice.embedding.every(Number.isFinite) ||
                    phraseVoice.sampleCount !== 3
                ) {
                    return res.status(409).json({
                        error: 'Complete master passphrase voice enrollment in Vault Security.',
                        code: 'ENROLLMENT_REQUIRED'
                    });
                }

                const audio = req.file?.buffer;

                if (!audio || audio.length < 44 ||
                    audio.toString('ascii', 0, 4) !== 'RIFF' ||
                    audio.toString('ascii', 8, 12) !== 'WAVE') {
                    return res.status(400).json({
                        error: 'Invalid voice recording.'
                    });
                }

                await fs.mkdir(audioDirectory, {
                    recursive: true,
                    mode: 0o700
                });

                audioPath = path.join(
                    audioDirectory,
                    crypto.randomUUID() + '.wav'
                );

                await fs.writeFile(audioPath, audio, {
                    mode: 0o600,
                    flag: 'wx'
                });

                const result = voice.verifySpokenPassphrase(
                    audioPath,
                    phraseVoice.embedding
                );

                if (!result.verified) {
                    return res.status(403).json({
                        error: 'Voice verification failed. Try again.'
                    });
                }

                if (!(await store.verify(
                    userId, result.passphrase
                ))) {
                    return res.status(403).json({
                        error: 'Incorrect master passphrase.'
                    });
                }

                key = await store.getVaultKey(userId);

                const recipientPassword =
                    crypto.randomBytes(18).toString('base64url');

                const token = await sharing.createShare(db, {
                    userId,
                    fileId: req.body.fileId,
                    key,
                    password: recipientPassword,
                    expiryMinutes: Number(req.body.expiryMinutes)
                });

                res.json({
                    success: true,
                    link: '/shared-v2/' + token,
                    recipientPassword
                });

            } catch (error) {
                console.error('[Vault share]', error.code || error.name);

                res.status(500).json({
                    error: 'Sharing link could not be created.'
                });

            } finally {
                if (key) key.fill(0);

                if (audioPath) {
                    await fs.unlink(audioPath).catch(() => {});
                }
            }
        }
    );

    router.use((error, req, res, next) => {
        res.status(400).json({
            error: 'Invalid upload or file size exceeded.'
        });
    });

    return router;
};
