const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const voice = require('./voice-service.cjs');
const authorization = require('./voice-authorization.cjs');
const ChallengeManager = require('./challenge-manager.cjs');

const {
    requireVerified,
    requireFileOwner
} = require('./security');

module.exports = function createVoiceVerification(db) {
    const router = express.Router();
    const challenges = new ChallengeManager(60000);
    const pending = new Map();
    const attempts = new Map();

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
            files: 2,
            fields: 3,
            parts: 8
        }
    });

    router.use(requireVerified);

    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');

        const expected =
            req.protocol + '://' + req.get('host');

        if (req.get('origin') !== expected) {
            return res.status(403).json({
                error: 'Invalid request origin.'
            });
        }

        next();
    });

    function rateLimit(req, res, next) {
        const now = Date.now();

        for (const [id, item] of attempts) {
            if (item.expiresAt <= now) {
                attempts.delete(id);
            }
        }

        const key = req.session.userId;

        const item = attempts.get(key) || {
            count: 0,
            expiresAt: now + 60000
        };

        if (item.count >= 5) {
            return res.status(429).json({
                error: 'Too many attempts. Try again in one minute.'
            });
        }

        item.count++;
        attempts.set(key, item);
        next();
    }

    function context(req) {
        return {
            userId: req.session.userId,
            sessionId: req.sessionID,
            operation: req.body.operation,
            fileId: req.body.operation === 'upload'
                ? null
                : req.body.fileId
        };
    }

    async function checkOperation(req, res, next) {
        const operation = req.body.operation;

        if (!['upload', 'download', 'share'].includes(operation)) {
            return res.status(400).json({
                error: 'Invalid operation.'
            });
        }

        if (operation === 'upload') return next();

        return requireFileOwner(db)(req, res, next);
    }

    router.post(
        '/challenge',
        rateLimit,
        checkOperation,
        async (req, res) => {
            try {
                const doc = await db
                    .collection('voiceTemplates')
                    .doc(req.session.userId)
                    .get();

                if (!doc.exists) {
                    return res.status(409).json({
                        error: 'Voice enrollment required.',
                        code: 'ENROLLMENT_REQUIRED'
                    });
                }

                const challenge = challenges.issue(
                    context(req)
                );

                res.json(challenge);

            } catch {
                res.status(500).json({
                    error: 'Unable to create voice challenge.'
                });
            }
        }
    );

    function saveAudio(file, temporary) {
        if (!file) {
            throw new Error('Missing recording');
        }

        const b = file.buffer;

        if (
            b.length < 44 ||
            b.toString('ascii', 0, 4) !== 'RIFF' ||
            b.toString('ascii', 8, 12) !== 'WAVE'
        ) {
            throw new Error('Invalid WAV recording');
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

        return filename;
    }

    router.post(
        '/verify',
        upload.fields([
            { name: 'challengeAudio', maxCount: 1 },
            { name: 'passphraseAudio', maxCount: 1 }
        ]),
        checkOperation,
        async (req, res) => {
            const temporary = [];

            try {
                const ctx = context(req);

                const challenge = challenges.consume(
                    req.body.challengeId,
                    ctx
                );

                if (!challenge.ok) {
                    return res.status(403).json({
                        error: 'Invalid, expired or used challenge.'
                    });
                }

                const doc = await db
                    .collection('voiceTemplates')
                    .doc(req.session.userId)
                    .get();

                if (!doc.exists) {
                    return res.status(403).json({
                        error: 'Voice enrollment required.'
                    });
                }

                const template = doc.data().embedding;

                const challengeFile = saveAudio(
                    req.files?.challengeAudio?.[0],
                    temporary
                );

                const passphraseFile = saveAudio(
                    req.files?.passphraseAudio?.[0],
                    temporary
                );

                const challengeResult = voice.verify(
                    challengeFile,
                    template,
                    challenge.digits
                );
    if (challengeResult.reason === 'INSUFFICIENT_SPEECH') {
      return res.status(400).json({
        error: 'Not enough clear speech was detected. Speak closer to your microphone and try again.',
        code: 'INSUFFICIENT_SPEECH'
      });
    }


                console.log('[Voice challenge]', {
                    speakerPassed: challengeResult.speakerPassed,
                    challengePassed: challengeResult.challengePassed
                });

                if (!challengeResult.speakerPassed) {
                    return res.status(403).json({
                        error: 'Your voice could not be matched. Please try again using your natural speaking voice.',
                        code: 'SPEAKER_MISMATCH'
                    });
                }

                if (!challengeResult.challengePassed) {
                    return res.status(403).json({
                        error: 'The security code was not recognized correctly. Please speak each digit clearly and try again.',
                        code: 'CHALLENGE_MISMATCH'
                    });
                }

                if (!challengeResult.verified) {
                    return res.status(403).json({
                        error: 'Voice verification failed.'
                    });
                }

                const result = voice.verifySpokenPassphrase(
                    passphraseFile,
                    template
                );
    if (result.reason === 'INSUFFICIENT_SPEECH') {
      return res.status(400).json({
        error: 'Not enough clear speech was detected. Speak closer to your microphone and try again.',
        code: 'INSUFFICIENT_SPEECH'
      });
    }


                if (!result.verified) {
                    return res.status(403).json({
                        error: result.reason === 'SPEAKER_MISMATCH'
    ? 'Your voice matched the challenge but not the passphrase recording. Please try again.'
    : 'Your spoken passphrase could not be recognized clearly.',
code: result.reason === 'SPEAKER_MISMATCH'
    ? 'SPEAKER_MISMATCH'
    : 'PASSPHRASE_MISMATCH'
                    });
                }

                const token = authorization.issue(
                    req,
                    ctx.operation,
                    ctx.fileId,
                    result.passphrase
                );

                res.json({
                    success: true,
                    token,
                    expiresIn: 60,
                    recognizedPassphrase: result.passphrase
                });

            } catch {
                res.status(400).json({
                    error: 'Unable to verify voice recordings.'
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
        console.warn(
            '[Voice upload error]',
            error.code || error.name
        );

        res.status(400).json({
            error: 'Invalid recording upload.'
        });
    });

    return router;
};
