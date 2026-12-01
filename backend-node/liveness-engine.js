const faceEngine = require('./face-engine');

function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function descriptorDistance(a, b) {
    return Math.sqrt(
        a.reduce((sum, value, i) =>
            sum + (value - b[i]) ** 2, 0)
    );
}

function eyeRatio(eye) {
    return (
        distance(eye[1], eye[5]) +
        distance(eye[2], eye[4])
    ) / (2 * Math.max(distance(eye[0], eye[3]), 1));
}

function center(points) {
    return {
        x: points.reduce((s, p) => s + p.x, 0) / points.length,
        y: points.reduce((s, p) => s + p.y, 0) / points.length
    };
}

async function analyze(image) {
    const result = await faceEngine.analyzeFace(image);
    const landmarks = result.landmarks;

    const left = landmarks.getLeftEye();
    const right = landmarks.getRightEye();

    const a = center(left);
    const b = center(right);

    const nose = landmarks.getNose()[3];

    const width = Math.max(distance(a, b), 1);

    const midpoint = {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2
    };

    const yaw = (
        (nose.x - midpoint.x) * (b.x - a.x) +
        (nose.y - midpoint.y) * (b.y - a.y)
    ) / (width * width);

    return {
        descriptor: result.descriptor,
        ear: (eyeRatio(left) + eyeRatio(right)) / 2,
        yaw
    };
}

function createState(action) {
    return {
        action,
        baseline: null,
        phase: 'baseline',
        blinks: 0,
        frames: 0,
        completed: false
    };
}

function update(state, frame) {
    state.frames++;

    if (!Number.isFinite(frame.ear) ||
        !Number.isFinite(frame.yaw)) {
        throw new Error('Invalid facial landmarks.');
    }

    if (!state.baseline) {


        state.baseline = frame;
        state.phase = 'ready';

        return {
            message: state.action === 'blink'
                ? 'Close your eyes briefly, then reopen. Repeat twice.'
                : state.action === 'left'
                    ? 'Turn toward the left side of the preview.'
                    : 'Turn toward the right side of the preview.'
        };
    }

    const consistency = descriptorDistance(
        state.baseline.descriptor,
        frame.descriptor
    );

    if (consistency > 0.45) {
        throw new Error('Face changed during verification.');
    }

    if (state.action === 'blink') {
        const ratio = frame.ear / state.baseline.ear;

        if (ratio < 0.78 && state.phase === 'ready') {
            state.phase = 'closed';
        }

        if (ratio > 0.90 && state.phase === 'closed') {
            state.blinks++;
            state.phase = 'ready';
        }

        if (state.blinks >= 2) {
            state.completed = true;
        }

        return {
            message: state.completed
                ? 'Eye movement verified.'
                : state.phase === 'closed'
                    ? 'Open your eyes now.'
                    : `Close your eyes and hold briefly (${state.blinks}/2 completed).`,
            completed: state.completed
        };
    }

    const movement = frame.yaw - state.baseline.yaw;

    // Camera preview is mirrored.
    const direction = state.action === 'left' ? 1 : -1;

    if (movement * direction > 0.13 &&
        state.phase === 'ready') {
        state.phase = 'turned';

        return { message: 'Now return to the center.' };
    }

    if (state.phase === 'turned' &&
        Math.abs(movement) < 0.07) {
        state.completed = true;
    }

    return {
        message: state.completed
            ? 'Head movement verified.'
            : state.phase === 'turned'
                ? 'Return to the center.'
                : 'Turn your head slowly.',
        completed: state.completed
    };
}

module.exports = {
    analyze,
    createState,
    update,
    descriptorDistance
};
