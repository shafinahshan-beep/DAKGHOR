import express from "express";
import healthRouter from "./api/routes/health.js";
import { notFound, errorHandler } from "./api/middleware/errors.js";

const app = express();

app.use(express.json({ limit: "1mb" }));
app.use(healthRouter);

app.use(notFound);
app.use(errorHandler);

export default app;