import { Router } from "express";
import pool from "../../db/pool.js";
import redis from "../../redis.js";

const router = Router();

router.get("/health", async (req, res) => {
    const checks = { postgres: "ok", redis: "ok" };

    try {
        await pool.query("SELECT 1");
    } catch {
        checks.postgres = "down";
    }

    if (redis.status !== "ready") {
        checks.redis = "down";
    }

    const healthy = checks.postgres === "ok" && checks.redis === "ok";

    res.status(healthy ? 200 : 503).json({
        status: healthy ? "ok" : "degraded",
        checks,
    });
});

export default router;