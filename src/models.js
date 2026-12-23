import { SCOPES } from './paths.js';
import { getPath } from './settings.js';

// Read the family and version out of a model ID, with or without a provider
// prefix, a date or a suffix: claude-opus-5-5, eu.anthropic.claude-opus-5-5,
// claude-opus-4-1-20250805, claude-3-opus-20240229, claude-opus-5-5[1m].
// Returns null for aliases (`opus`) and other names, which carry no version.
export function parseModelId(value) {
  if (typeof value !== 'string') return null;
  let m = value.match(/\bclaude-([a-z]+)-(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?/);
  if (m) return { id: m[0], family: m[1], version: `${m[2]}.${m[3] ?? 0}` };
  m = value.match(/\bclaude-(\d{1,2})(?:[-.](\d{1,2}))?-([a-z]+)/);
  if (m) return { id: m[0], family: m[3], version: `${m[1]}.${m[2] ?? 0}` };
  return null;
}

// The model an entry announces: "Added Claude Opus 5.6 (`claude-opus-5-6`), ..."
export function announcedModel(entry) {
  const m = String(entry).match(/^Added Claude [A-Z][a-z]+ [\d.]+ \(`([^`]+)`\)/);
  return m ? parseModelId(m[1]) : null;
}

// Settings that choose the model you run. Not fallbackModel, where an older
// model is a normal choice, nor availableModels, which is a list of allowed ones.
const MODEL_KEYS = ['model', 'advisorModel'];
const MODEL_ENV = /^(ANTHROPIC_MODEL|ANTHROPIC_DEFAULT_[A-Z]+_MODEL|CLAUDE_CODE_SUBAGENT_MODEL)$/;

// Every place in your files that names one exact Claude model.
export function pinnedModels(files) {
  const out = [];
  for (const scope of SCOPES) {
    const data = files[scope].data;
    const add = (key, value, follow) => {
      const model = parseModelId(value);
      if (model) out.push({ scope, key, model, follow: follow(model) });
    };
    const alias = (model) => `The alias "${model.family}" follows new versions; change nothing to stay.`;
    for (const key of MODEL_KEYS) add(key, getPath(data, key), alias);
    const env = getPath(data, 'env');
    if (env === null || typeof env !== 'object' || Array.isArray(env)) continue;
    for (const [name, value] of Object.entries(env)) {
      if (!MODEL_ENV.test(name)) continue;
      add(`env.${name}`, value, /_DEFAULT_/.test(name) ? () => 'Remove it to follow new versions; change nothing to stay.' : alias);
    }
  }
  return out;
}
