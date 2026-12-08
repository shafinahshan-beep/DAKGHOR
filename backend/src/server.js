import app from "./app.js";
import config from "./config.js";
import logger from "./logger.js";
import pool from "./db/pool.js";
import redis from "./redis.js";

const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, "DakGhor API running");
});

function shutdown(signal) {
    logger.info({ signal }, "Shutting down");
    server.close(async () => {
        await pool.end();
        redis.disconnect();
        process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));