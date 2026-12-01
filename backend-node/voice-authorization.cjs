const crypto = require('crypto');

const grants = new Map();
const TTL = 60000;

function cleanup() {
    const now = Date.now();

    for (const [token, grant] of grants) {
        if (grant.expiresAt <= now) {
            grants.delete(token);
        }
    }
}

const timer = setInterval(cleanup, 5000);
timer.unref();

function issue(req, operation, fileId, passphrase) {
    cleanup();

    if (
        !req.session?.userId ||
        req.session.faceVerified !== true
    ) {
        throw new Error('Verified session required');
    }

    if (!['upload', 'download', 'share'].includes(operation)) {
        throw new Error('Invalid operation');
    }

    if (operation !== 'upload' && !fileId) {
        throw new Error('File identifier required');
    }

    if (
        typeof passphrase !== 'string' ||
        passphrase.length < 8 ||
        passphrase.length > 128
    ) {
        throw new Error('Invalid spoken passphrase');
    }

    for (const [token, grant] of grants) {
        if (grant.sessionId === req.sessionID) {
            grants.delete(token);
        }
    }

    if (grants.size >= 1000) {
        throw new Error('Authorization service busy');
    }

    const token = crypto.randomBytes(32).toString('hex');

    grants.set(token, {
        userId: req.session.userId,
        sessionId: req.sessionID,
        operation,
        fileId: operation === 'upload' ? null : fileId,
        passphrase,
        expiresAt: Date.now() + TTL
    });

    return token;
}

function requireVoice(operation) {
    return (req, res, next) => {
        cleanup();

        const token = req.get('X-Voice-Authorization');
        const grant = grants.get(token);

        if (
            !grant ||
            req.session?.faceVerified !== true ||
            grant.userId !== req.session?.userId ||
            grant.sessionId !== req.sessionID ||
            grant.operation !== operation ||
            grant.fileId !== (
                operation === 'upload'
                    ? null
                    : req.body?.fileId
            )
        ) {
            return res.status(403).json({
                error: 'Voice authorization required.',
                code: 'VOICE_REQUIRED'
            });
        }

        grants.delete(token);

        // Trust only the server-recognized passphrase.
        req.voicePassphrase = grant.passphrase;

        next();
    };
}

module.exports = {
    issue,
    requireVoice
};
