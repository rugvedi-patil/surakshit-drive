const path = require('path');
const canvas = require('@napi-rs/canvas');

const faceapi = require(
    './node_modules/@vladmandic/face-api/dist/face-api.node-wasm.js'
);

let initialization;

function initialize() {
    if (!initialization) {
        initialization = (async () => {
            await faceapi.tf.setBackend('wasm');
            await faceapi.tf.ready();

            faceapi.env.monkeyPatch({
                Canvas: canvas.Canvas,
                Image: canvas.Image,
                ImageData: canvas.ImageData
            });

            const models = path.resolve(
                __dirname, '../public/models'
            );

            await Promise.all([
                faceapi.nets.tinyFaceDetector.loadFromDisk(models),
                faceapi.nets.faceLandmark68Net.loadFromDisk(models),
                faceapi.nets.faceRecognitionNet.loadFromDisk(models)
            ]);

            console.log('[FACE ENGINE] Models ready');
        })().catch(error => {
            initialization = null;
            throw error;
        });
    }

    return initialization;
}

async function analyzeFace(source) {
    await initialize();

    const image = await canvas.loadImage(source);

    const scale = Math.min(
        1, 640 / Math.max(image.width, image.height)
    );

    const frame = canvas.createCanvas(
        Math.max(1, Math.round(image.width * scale)),
        Math.max(1, Math.round(image.height * scale))
    );

    frame.getContext('2d').drawImage(
        image, 0, 0, frame.width, frame.height
    );

    const detections = await faceapi
        .detectAllFaces(
            frame,
            new faceapi.TinyFaceDetectorOptions({
                inputSize: 416,
                scoreThreshold: 0.5
            })
        )
        .withFaceLandmarks()
        .withFaceDescriptors();

    if (detections.length !== 1) {
        throw new Error(
            detections.length === 0
                ? 'No face detected'
                : 'Multiple faces detected'
        );
    }

    const detection = detections[0];

    return {
        descriptor: detection.descriptor,
        landmarks: detection.landmarks
    };
}

async function getDescriptor(source) {
    return (await analyzeFace(source)).descriptor;
}

async function compareFaces(enrolled, captured) {
    const reference = await getDescriptor(enrolled);
    const candidate = await getDescriptor(captured);

    const distance = faceapi.euclideanDistance(
        reference, candidate
    );

    return {
        match: Number.isFinite(distance) && distance < 0.38,
        distance
    };
}

module.exports = {
    initialize,
    analyzeFace,
    getDescriptor,
    compareFaces
};
