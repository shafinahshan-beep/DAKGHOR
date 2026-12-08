function required(name) {
    const value = process.env[name];
    if (value === undefined || value === "") {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
}

function toPort(name, fallback) {
    const raw = process.env[name] ?? String(fallback);
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${name} must be a port number (1-65535), got "${raw}"`);
    }
    return port;
}

const env = process.env.NODE_ENV ?? "development";

const config = Object.freeze({
    env,
    isDev: env === "development",
    port: toPort("PORT", 3000),
    logLevel: process.env.LOG_LEVEL ?? "info",
    databaseUrl: required("DATABASE_URL"),
    redisUrl: required("REDIS_URL"),
});

export default config;
