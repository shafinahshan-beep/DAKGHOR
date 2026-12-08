import { Redis } from "ioredis";
import config from "./config.js";
import logger from "./logger.js";

const redis = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
});

redis.on("error", (err) => {
    logger.error({ err }, "Redis error");
});

export default redis;