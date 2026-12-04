import { collectLanguages, renderTopLangs } from '../lib/langs.js';
import { createSvgHandler } from '../lib/handler.js';

export function makeHandler(options = {}) {
  return createSvgHandler(collectLanguages, renderTopLangs, options);
}

export default makeHandler();
