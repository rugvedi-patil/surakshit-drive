const express = require('express');
const multer = require('multer');

const { requireVerified } = require('./security');
const { createVaultStore } = require('./vault-store.cjs');
const {
    WORDS, MIN_WORDS, MAX_WORDS, validate
} = require('./vault-vocabulary.cjs');

const sessions = require('./phrase-sessions.cjs');
const {
    inspectSample, buildTemplate
} = require('./phrase-samples.cjs');

const audioUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 700000,
        files: 1,
        fields: 1,
        parts: 3
    }
}).single('audio');

function createVaultRoutes(db, requireFreshFace) {
    const router = express.Router();
    const store = createVaultStore(db);

    router.use(requireVerified);

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');

        if (
            req.method === 'POST' &&
            req.get('origin') !==
                req.protocol + '://' + req.get('host')
        ) {
            return res.status(403).json({
                error: 'Invalid request origin.'
            });
        }

        next();
    });

    const handle = fn => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            console.error('[Vault]', error.name);

            res.status(400).json({
                error: 'Vault operation failed. Please restart enrollment.'
            });
        }
    };

    router.get('/status', handle(async (req, res) => {
        res.json(await store.status(req.session.userId));
    }));

    router.get('/vocabulary', (req, res) => {
        res.json({
            words: WORDS,
            minWords: MIN_WORDS,
            maxWords: MAX_WORDS
        });
    });

    router.post(
        '/reveal',
        requireFreshFace('vault-reveal'),
        handle(async (req, res) => {
            res.json({
                passphrase: await store.reveal(
                    req.session.userId
                )
            });
        })
    );

    for (const operation of ['setup', 'change']) {
        router.post(
            '/enrollment/' + operation,
            requireFreshFace('vault-' + operation),
            handle(async (req, res) => {
                const selected = validate(
                    req.body?.passphrase
                );

                if (!selected.valid) {
                    return res.status(400).json({
                        error: 'Select 4–12 approved words.'
                    });
                }

                const userId = req.session.userId;

                const settings = await db
                    .collection('vaultSettings')
                    .doc(userId).get();

                if (
                    (operation === 'setup' && settings.exists) ||
                    (operation === 'change' && !settings.exists)
                ) {
                    return res.status(409).json({
                        error: 'Invalid enrollment operation.'
                    });
                }

                const legacy = await db
                    .collection('voiceTemplates')
                    .doc(userId).get();

                const identity =
                    settings.data()?.phraseVoice?.embedding ||
                    legacy.data()?.embedding ||
                    null;

                if (settings.exists && !identity) {
                    return res.status(403).json({
                        error: 'Existing voice identity unavailable.'
                    });
                }

                const id = sessions.start(
                    req,
                    operation,
                    selected.passphrase,
                    identity,
                    settings.data()?.revision ?? null
                );

                res.json({
                    enrollmentId: id,
                    expiresIn: 300
                });
            })
        );
    }

    router.post(
        '/enrollment/sample',
        audioUpload,
        handle(async (req, res) => {
            const id = req.body?.enrollmentId;
            const item = sessions.get(req, id);

            if (item.busy || item.samples.length >= 3) {
                return res.status(409).json({
                    error: 'Enrollment is busy or complete.'
                });
            }

            sessions.attempt(item);
            item.busy = true;

            try {
                const buffer = req.file?.buffer;

                const result = inspectSample(
                    buffer,
                    item.phrase,
                    item.identity
                );

                if (!result.valid) {
                    return res.json({
                        accepted: false,
                        reason: result.reason,
                        completed: item.samples.length
                    });
                }

                if (item.hashes.has(result.hash)) {
                    return res.json({
                        accepted: false,
                        reason: 'Make a new recording.',
                        completed: item.samples.length
                    });
                }

                let phraseVoice = null;

                if (item.samples.length === 2) {
                    try {
                        phraseVoice = buildTemplate([
                            ...item.samples,
                            buffer
                        ]);
                    } catch {
                        return res.json({
                            accepted: false,
                            reason: 'Voice samples are inconsistent. Retry the third recording.',
                            completed: 2
                        });
                    }
                }

                if (item.expiresAt <= Date.now()) {
                    throw new Error('Enrollment expired.');
                }

                item.samples.push(Buffer.from(buffer));
                item.hashes.add(result.hash);

                if (phraseVoice) {
                    if (item.operation === 'setup') {
                        await store.setup(
                            item.userId,
                            item.phrase,
                            phraseVoice
                        );
                    } else {
                        await store.change(
                            item.userId,
                            item.phrase,
                            phraseVoice,
                            item.revision
                        );
                    }

                    sessions.remove(id);

                    return res.json({
                        accepted: true,
                        completed: 3,
                        saved: true
                    });
                }

                res.json({
                    accepted: true,
                    completed: item.samples.length
                });

            } catch (error) {
                sessions.remove(id);
                throw error;

            } finally {
                item.busy = false;

                if (req.file?.buffer) {
                    req.file.buffer.fill(0);
                }
            }
        })
    );

    router.post(
        '/enrollment/cancel',
        handle(async (req, res) => {
            const id = req.body?.enrollmentId;
            const item = sessions.get(req, id);

            if (item.busy) {
                return res.status(409).json({
                    error: 'Enrollment is processing.'
                });
            }

            sessions.remove(id);
            res.json({ cancelled: true });
        })
    );

    router.use((error, req, res, next) => {
        res.status(400).json({
            error: 'Invalid audio upload.'
        });
    });

    return router;
}

module.exports = { createVaultRoutes };
