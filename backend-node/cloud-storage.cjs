const { createClient } = require('@supabase/supabase-js');

let client;

function storage() {
    if (!client) {
        const url = process.env.SUPABASE_URL;
        const key = process.env.SUPABASE_SECRET_KEY;

        if (!url || !key || !process.env.SUPABASE_BUCKET) {
            throw new Error('Missing cloud storage configuration');
        }

        client = createClient(url, key, {
            auth: {
                persistSession: false,
                autoRefreshToken: false
            }
        });
    }

    return client.storage.from(process.env.SUPABASE_BUCKET);
}

async function upload(objectKey, buffer) {
    const { error } = await storage().upload(objectKey, buffer, {
        contentType: 'application/octet-stream',
        upsert: false
    });

    if (error) throw error;
    return objectKey;
}

async function download(objectKey) {
    const { data, error } = await storage().download(objectKey);

    if (error) throw error;
    return Buffer.from(await data.arrayBuffer());
}

async function remove(objectKey) {
    const { error } = await storage().remove([objectKey]);

    if (error) throw error;
}

module.exports = { upload, download, remove };
