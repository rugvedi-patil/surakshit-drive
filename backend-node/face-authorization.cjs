const crypto = require('node:crypto');

const grants = new Map();
const TTL = 30000;

const OPERATIONS = new Set([
    'vault-setup',
    'vault-reveal',
    'vault-change'
]);

function cleanup() {
    for (const [token, grant] of grants) {
        if (grant.expiresAt <= Date.now()) {
            grants.delete(token);
        }
    }
}

setInterval(cleanup, 5000).unref();

function issue(req, operation) {
    cleanup();

    if (!req.session?.userId ||
        req.session.faceVerified !== true ||
        !OPERATIONS.has(operation)) {
        throw new Error('Invalid face authorization.');
    }

    for (const [token, grant] of grants) {
        if (grant.sessionId === req.sessionID) {
            grants.delete(token);
        }
    }

    if (grants.size >= 1000) {
        throw new Error('Authorization capacity exceeded.');
    }

    const token = crypto.randomBytes(32).toString('hex');

    grants.set(token, {
        userId: req.session.userId,
        sessionId: req.sessionID,
        operation,
        expiresAt: Date.now() + (
            operation === 'vault-reveal' ? TTL : 120000
        )
    });

    return token;
}

function requireFreshFace(operation) {
    if (!OPERATIONS.has(operation)) {
        throw new Error('Unsupported operation.');
    }

    return (req, res, next) => {
        cleanup();

        const token = req.get('X-Face-Authorization');
        const grant = grants.get(token);

        if (!grant ||
            grant.userId !== req.session?.userId ||
            grant.sessionId !== req.sessionID ||
            grant.operation !== operation ||
            req.session.faceVerified !== true ||
            grant.expiresAt <= Date.now()) {

            return res.status(403).json({
                code: 'FRESH_FACE_REQUIRED',
                error: 'Facial verification required.'
            });
        }

        grants.delete(token);
        next();
    };
}

module.exports = {
    issue,
    requireFreshFace
};
