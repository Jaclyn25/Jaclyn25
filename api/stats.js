import { collectStats, renderStats } from '../lib/stats.js';
import { createSvgHandler } from '../lib/handler.js';

export function makeHandler(options = {}) {
  return createSvgHandler(collectStats, renderStats, options);
}

export default makeHandler();
