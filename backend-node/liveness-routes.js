const crypto = require('crypto');
const engine = require('./liveness-engine');

const challenges = new Map();

function register(app) {
    app.post('/liveness/start', (req, res) => {
        if (!req.session.userId) {
            return res.status(401).json({
                message: 'Please log in again.'
            });
        }

        const now = Date.now();

        for (const [key, value] of challenges) {
            if (value.expires < now && !value.busy) {
                challenges.delete(key);
            }
        }

        const previous = challenges.get(req.sessionID);

        if (previous && previous.expires > now) {
            return res.status(429).json({
                message: 'Wait for the current challenge to expire.'
            });
        }

        const actions = ['left', 'right'];
        const action = actions[crypto.randomInt(actions.length)];

        const challenge = {
            id: crypto.randomBytes(24).toString('hex'),
            userId: req.session.userId,
            expires: now + 30000,
            state: engine.createState(action),
            busy: false,
            lastFrame: 0,
            descriptor: null
        };

        challenges.set(req.sessionID, challenge);

        res.json({
            id: challenge.id,
            action,
            expiresIn: 30
        });
    });

    app.post('/liveness/frame', async (req, res) => {
        const challenge = challenges.get(req.sessionID);

        if (!req.session.userId ||
            !challenge ||
            challenge.userId !== req.session.userId ||
            challenge.id !== req.body.id ||
            challenge.expires < Date.now()) {
            return res.status(403).json({
                message: 'Challenge expired. Please try again.'
            });
        }

        if (challenge.busy ||
            Date.now() - challenge.lastFrame < 200) {
            return res.status(429).json({
                message: 'Please wait for the next capture.'
            });
        }

        if (challenge.state.completed) {
            return res.status(409).json({
                message: 'Challenge already completed.'
            });
        }

        const image = req.body.image;

        if (typeof image !== 'string' ||
            image.length > 95000 ||
            !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
            return res.status(400).json({
                message: 'Invalid camera frame.'
            });
        }

        challenge.busy = true;
        challenge.lastFrame = Date.now();

        try {
            const frame = await engine.analyze(
                Buffer.from(image.split(',')[1], 'base64')
            );

            if (challenge.expires < Date.now() ||
                challenges.get(req.sessionID) !== challenge) {
                throw new Error('Challenge expired.');
            }

            const result = engine.update(challenge.state, frame);

            console.log('[LIVENESS]', {
                action: challenge.state.action,
                ear: Number(frame.ear.toFixed(3)),
                yaw: Number(frame.yaw.toFixed(3)),
                completed: challenge.state.completed
            });

            if (challenge.state.completed) {
                challenge.descriptor = frame.descriptor;
            }

            res.json({
                ...result,
                completed: challenge.state.completed
            });

        } catch (error) {
            challenges.delete(req.sessionID);

            res.status(400).json({
                message: error.message
            });
        } finally {
            challenge.busy = false;
        }
    });
}

function consume(req) {
    const challenge = challenges.get(req.sessionID);

    if (!challenge ||
        challenge.busy ||
        challenge.userId !== req.session.userId ||
        challenge.id !== req.body.challengeId ||
        challenge.expires < Date.now() ||
        !challenge.state.completed ||
        !challenge.descriptor) {
        return null;
    }

    challenges.delete(req.sessionID);
    return challenge;
}

module.exports = { register, consume };
