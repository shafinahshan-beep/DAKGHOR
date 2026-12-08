import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import pool from "../src/db/pool.js";
import redis from "../src/redis.js";

beforeAll(async () => {
    if (redis.status !== "ready") {
        await new Promise((resolve) => redis.once("ready", resolve));
    }
});

afterAll(async () => {
    await pool.end();
    redis.disconnect();
});

describe("GET /health", () => {
    it("says ok when Postgres and Redis are up", async () => {
        const res = await request(app).get("/health");

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            status: "ok",
            checks: { postgres: "ok", redis: "ok" },
        });
    });
});

describe("unknown routes", () => {
    it("returns 404 in our error shape", async () => {
        const res = await request(app).get("/banana");

        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("not_found");
    });
});