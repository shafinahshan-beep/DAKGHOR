import crypto from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const MESSAGES_DIR = path.resolve("data", "messages");

/**
 * Durably persist an accepted SMTP message (.eml) and its envelope metadata (.json)
 * before the SMTP server replies 250 OK.
 */
export default async function saveMessage({ from, recipients, raw }) {
    const id = crypto.randomUUID();

    await mkdir(MESSAGES_DIR, { recursive: true });

    const emlPath = path.join(MESSAGES_DIR, `${id}.eml`);
    const metaPath = path.join(MESSAGES_DIR, `${id}.json`);

    const metadata = {
        id,
        from,
        recipients,
        size: Buffer.byteLength(raw, "utf8"),
        receivedAt: new Date().toISOString(),
    };

    await Promise.all([
        writeFile(emlPath, raw, "utf8"),
        writeFile(metaPath, JSON.stringify(metadata, null, 2), "utf8"),
    ]);

    return { id, emlPath, metaPath };
}
