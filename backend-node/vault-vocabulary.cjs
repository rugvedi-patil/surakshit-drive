const crypto = require('node:crypto');

const WORDS = Object.freeze([
    'ocean', 'tiger', 'lemon', 'silver',
    'forest', 'rocket', 'diamond', 'winter',
    'garden', 'planet', 'thunder', 'castle',
    'banana', 'coffee', 'dragon', 'elephant',
    'flower', 'guitar', 'hammer', 'island',
    'jungle', 'kitten', 'mirror', 'orange',
    'pencil', 'rabbit', 'sunset', 'umbrella',
    'violin', 'window', 'yellow', 'zebra'
]);

const MIN_WORDS = 4;
const MAX_WORDS = 12;
const allowed = new Set(WORDS);

function validate(value) {
    if (typeof value !== 'string' || value.length > 256) {
        return { valid: false, reason: 'INVALID_INPUT' };
    }

    const phrase = value.toLowerCase()
        .trim().replace(/\s+/g, ' ');

    const words = phrase.split(' ');

    if (words.length < MIN_WORDS ||
        words.length > MAX_WORDS) {
        return { valid: false, reason: 'INVALID_LENGTH' };
    }

    if (!words.every(word => allowed.has(word))) {
        return { valid: false, reason: 'UNSUPPORTED_WORD' };
    }

    return {
        valid: true,
        passphrase: phrase,
        wordCount: words.length
    };
}

function generate(count = 8) {
    if (!Number.isInteger(count) ||
        count < MIN_WORDS || count > MAX_WORDS) {
        throw new Error('Invalid word count.');
    }

    return Array.from(
        { length: count },
        () => WORDS[crypto.randomInt(WORDS.length)]
    ).join(' ');
}

module.exports = {
    WORDS, MIN_WORDS, MAX_WORDS,
    validate, generate
};
