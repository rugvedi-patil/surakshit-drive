const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const voice = require('./voice-service.cjs');
const { requireVerified } = require('./security');

module.exports = function createVoiceRoutes(db) {
    const router = express.Router();

    const directory = path.join(
        __dirname, 'voice-recordings'
    );

    fs.mkdirSync(directory, {
        recursive: true,
        mode: 0o700
    });

    const upload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: 700000,
            files: 3,
            fields: 2,
            parts: 5
        }
    });

    const attempts = new Map();

    router.use(requireVerified);

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');

        if (req.method === 'POST') {
            const origin = req.get('origin');
            const expected =
                req.protocol + '://' + req.get('host');

            if (!origin || origin !== expected) {
                return res.status(403).json({
                    error: 'Invalid request origin.'
                });
            }
        }

        next();
    });

    function rateLimit(req, res, next) {
        const key = req.session.userId;
        const now = Date.now();

        for (const [id, item] of attempts) {
            if (item.expires < now) attempts.delete(id);
        }

        let item = attempts.get(key);

        if (!item) {
            item = {
                count: 0,
                expires: now + 60000
            };
        }

        if (item.count >= 5) {
            return res.status(429).json({
                error: 'Too many attempts. Try again in a minute.'
            });
        }

        item.count++;
        attempts.set(key, item);
        next();
    }

    function templateRef(req) {
        return db.collection('voiceTemplates')
            .doc(req.session.userId);
    }

    router.get('/status', async (req, res) => {
        try {
            const doc = await templateRef(req).get();

            res.json({
                enrolled: doc.exists
            });

        } catch {
            res.status(500).json({
                error: 'Unable to check voice enrollment.'
            });
        }
    });

    router.post(
        '/enroll',
        rateLimit,
        upload.array('samples', 3),
        async (req, res) => {
            const temporary = [];

            try {
                const ref = templateRef(req);
                const existing = await ref.get();

                if (existing.exists) {
                    return res.status(409).json({
                        error: 'Voice enrollment already exists.'
                    });
                }

                if (req.body.consent !== 'true') {
                    return res.status(400).json({
                        error: 'Biometric consent is required.'
                    });
                }

                if (!req.files || req.files.length !== 3) {
                    return res.status(400).json({
                        error: 'Three voice recordings required.'
                    });
                }

                for (const file of req.files) {
                    const b = file.buffer;

                    if (
                        b.length < 44 ||
                        b.toString('ascii', 0, 4) !== 'RIFF' ||
                        b.toString('ascii', 8, 12) !== 'WAVE'
                    ) {
                        throw new Error('Invalid WAV recording.');
                    }

                    const filename = path.join(
                        directory,
                        crypto.randomUUID() + '.wav'
                    );

                    temporary.push(filename);

                    fs.writeFileSync(filename, b, {
                        mode: 0o600,
                        flag: 'wx'
                    });
                }

                const template = voice.createTemplate(
                    temporary
                );

                await ref.create({
                    embedding: template,
                    model: 'campplus-192',
                    version: 1,
                    consent: true,
                    createdAt: new Date()
                });

                res.json({
                    success: true,
                    enrolled: true
                });

            } catch (error) {
                console.error(
                    'Voice enrollment failed:',
                    error.code || error.name
                );

                res.status(400).json({
                    error: 'Enrollment failed. Check your recordings and try again.'
                });

            } finally {
                for (const filename of temporary) {
                    try {
                        fs.unlinkSync(filename);
                    } catch {}
                }
            }
        }
    );

    router.use((error, req, res, next) => {
        res.status(400).json({
            error: 'Invalid audio upload or recording too large.'
        });
    });

    return router;
};
