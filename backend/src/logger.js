import pino from "pino";
import config from "./config.js";

const logger = pino({
    level: config.logLevel,
    redact: {
        paths: [
            "password",
            "*.password",
            "req.headers.authorization",
            "req.headers.cookie",
        ],
        censor: "[hidden]",
    },
    transport: config.isDev
        ? {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "SYS:HH:MM:ss" },
        }
        : undefined,
});

export default logger;