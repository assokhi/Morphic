/**
 * Minimal leveled logger.
 *
 * Wraps `console` so log verbosity is controlled by config rather than by
 * commenting lines out, and so a real logger (pino/winston) can be swapped in
 * behind this interface without touching call sites.
 */

const { config } = require('../config');

/** Numeric severity per level — messages below the configured level are dropped. */
const LEVEL_WEIGHT = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

const threshold = LEVEL_WEIGHT[config.logLevel] ?? LEVEL_WEIGHT.info;

/**
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {(...args: unknown[]) => void} sink
 * @returns {(...args: unknown[]) => void}
 */
function makeLogFn(level, sink) {
  return (...args) => {
    if (LEVEL_WEIGHT[level] < threshold) return;
    sink(`[${level.toUpperCase()}]`, ...args);
  };
}

const logger = {
  debug: makeLogFn('debug', console.debug),
  info: makeLogFn('info', console.info),
  warn: makeLogFn('warn', console.warn),
  error: makeLogFn('error', console.error)
};

module.exports = { logger };
