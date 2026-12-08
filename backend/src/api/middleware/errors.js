import logger from "../../logger.js";

export function notFound(req, res) {
    res.status(404).json({
        error: {
            code: "not_found",
            message: `No route for ${req.method} ${req.path}`,
        },
    });
}

export function errorHandler(err, req, res, next) {
    const status = err.status ?? 500;
    const isServerError = status >= 500;

    if (isServerError) {
        logger.error({ err }, "Request failed");
    }

    res.status(status).json({
        error: {
            code: isServerError ? "internal_error" : (err.code ?? "bad_request"),
            message: isServerError ? "Something went wrong" : err.message,
        },
    });
}