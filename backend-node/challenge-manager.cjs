const crypto = require('crypto');

class ChallengeManager {
    constructor(ttl = 60000) {
        this.ttl = ttl;
        this.challenges = new Map();
        this.maxPending = 1000;
    }

    cleanup() {
        const now = Date.now();

        for (const [id, challenge] of this.challenges) {
            if (challenge.expiresAt <= now) {
                this.challenges.delete(id);
            }
        }
    }

    issue({ userId, sessionId, operation, fileId = null }) {
        this.cleanup();

        if (!userId || !sessionId) {
            throw new Error('Authentication required');
        }

        if (!['upload', 'download', 'share'].includes(operation)) {
            throw new Error('Invalid operation');
        }

        if (operation !== 'upload' && !fileId) {
            throw new Error('File ID required');
        }

        if (this.challenges.size >= this.maxPending) {
            throw new Error('Too many pending challenges');
        }

        for (const [id, existing] of this.challenges) {
            if (
                existing.userId === userId &&
                existing.sessionId === sessionId
            ) {
                this.challenges.delete(id);
            }
        }

        const id = crypto.randomUUID();

        const digits = Array.from(
            { length: 6 },
            () => crypto.randomInt(0, 10)
        ).join('');

        const challenge = {
            id,
            digits,
            userId,
            sessionId,
            operation,
            fileId,
            expiresAt: Date.now() + this.ttl
        };

        this.challenges.set(id, challenge);

        return {
            id,
            digits,
            expiresAt: challenge.expiresAt
        };
    }

    consume(id, context) {
        const challenge = this.challenges.get(id);

        if (!challenge) {
            return {
                ok: false,
                reason: 'INVALID_OR_USED'
            };
        }

        if (Date.now() >= challenge.expiresAt) {
            this.challenges.delete(id);

            return {
                ok: false,
                reason: 'EXPIRED'
            };
        }

        const matches =
            challenge.userId === context.userId &&
            challenge.sessionId === context.sessionId &&
            challenge.operation === context.operation &&
            challenge.fileId === (context.fileId ?? null);

        if (!matches) {
            return {
                ok: false,
                reason: 'CONTEXT_MISMATCH'
            };
        }

        this.challenges.delete(id);

        return {
            ok: true,
            digits: challenge.digits
        };
    }
}

module.exports = ChallengeManager;
