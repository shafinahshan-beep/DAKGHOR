import pg from "pg";
import config from "../config.js";
import logger from "../logger.js";

const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
});

pool.on("error", (err) => {
    logger.error({ err }, "Unexpected Postgre error");
});

export default pool;