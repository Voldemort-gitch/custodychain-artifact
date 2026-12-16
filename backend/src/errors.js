/**
 * HTTP error type and Express error-handling helpers.
 */
class ApiError extends Error {
  /**
   * @param {number} status HTTP status code.
   * @param {string} message Human-readable message.
   * @param {string} [code] Machine-readable code for clients.
   */
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Wraps async route handlers so rejections reach the error middleware. */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/** 404 handler for unmatched routes. */
function notFoundHandler(req, res) {
  res.status(404).json({ error: { message: `No route for ${req.method} ${req.path}`, code: "not_found" } });
}

/** Central error responder. Non-ApiErrors become 500 without leaking internals. */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { message: err.message, code: err.code || "api_error" } });
  }
  console.error("[unhandled]", err);
  return res.status(500).json({ error: { message: "Internal server error", code: "internal" } });
}

module.exports = { ApiError, asyncHandler, notFoundHandler, errorHandler };
