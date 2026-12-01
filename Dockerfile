FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y \
    ca-certificates curl bzip2 ffmpeg \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend-node/package*.json ./backend-node/

RUN cd backend-node && npm ci --omit=dev

COPY . .

RUN mkdir -p backend-node/models/voice/whisper

RUN curl -fL --retry 3 \
    https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx \
    -o backend-node/models/voice/campplus.onnx

RUN curl -fL --retry 3 \
    https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.en.tar.bz2 \
    -o /tmp/whisper.tar.bz2 \
    && tar -xjf /tmp/whisper.tar.bz2 -C /tmp \
    && cp /tmp/sherpa-onnx-whisper-tiny.en/tiny.en-encoder.int8.onnx backend-node/models/voice/whisper/ \
    && cp /tmp/sherpa-onnx-whisper-tiny.en/tiny.en-decoder.int8.onnx backend-node/models/voice/whisper/ \
    && cp /tmp/sherpa-onnx-whisper-tiny.en/tiny.en-tokens.txt backend-node/models/voice/whisper/ \
    && rm -rf /tmp/whisper.tar.bz2 /tmp/sherpa-onnx-whisper-tiny.en

RUN curl -fL --retry 3 \
    https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx \
    -o backend-node/models/voice/silero_vad.onnx

RUN mkdir -p backend-node/voice-recordings \
    && chown -R node:node /app

ENV NODE_ENV=production
ENV PORT=10000

USER node

WORKDIR /app/backend-node

EXPOSE 10000

CMD ["node", "app.js"]
