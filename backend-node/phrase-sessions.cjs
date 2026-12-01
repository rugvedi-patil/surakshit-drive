const crypto = require('node:crypto');

const sessions = new Map();

const TTL = 5 * 60 * 1000;
const MAX_ATTEMPTS = 12;
const MAX_SESSIONS = 50;

function remove(id) {
    const item = sessions.get(id);

    if (!item) return;

    for (const sample of item.samples) {
        sample.fill(0);
    }

    sessions.delete(id);
}

function cleanup() {
    const now = Date.now();

    for (const [id, item] of sessions) {
        if (item.expiresAt <= now && !item.busy) {
            remove(id);
        }
    }
}

function start(req, operation, phrase, identity, revision) {
    cleanup();

    for (const [id, item] of sessions) {
        if (item.userId === req.session.userId) {
            if (item.busy) {
                throw new Error('Enrollment already processing.');
            }

            remove(id);
        }
    }

    if (sessions.size >= MAX_SESSIONS) {
        throw new Error('Enrollment service busy.');
    }

    const id = crypto.randomBytes(32).toString('hex');

    sessions.set(id, {
        userId: req.session.userId,
        sessionId: req.sessionID,
        operation,
        phrase,
        identity,
        revision,
        samples: [],
        hashes: new Set(),
        attempts: 0,
        busy: false,
        expiresAt: Date.now() + TTL
    });

    return id;
}

function get(req, id) {
    cleanup();

    const item = sessions.get(id);

    if (
        !item ||
        item.userId !== req.session.userId ||
        item.sessionId !== req.sessionID ||
        item.expiresAt <= Date.now()
    ) {
        throw new Error('Enrollment session expired.');
    }

    return item;
}

function attempt(item) {
    if (item.attempts >= MAX_ATTEMPTS) {
        throw new Error('Enrollment attempt limit reached.');
    }

    item.attempts++;
}

setInterval(cleanup, 10000).unref();

module.exports = {
    start,
    get,
    attempt,
    remove
};
