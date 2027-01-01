import * as groq from './groq.js';
import * as gemini from './gemini.js';
import * as sarvam from './sarvam.js';

const REGISTRY = {
  groq,
  gemini,
  sarvam,
};

export function getProvider(providerId) {
  const provider = typeof providerId === 'string' && Object.hasOwn(REGISTRY, providerId) ? REGISTRY[providerId] : null;
  if (!provider) {
    throw new Error(`Unsupported provider: ${providerId}`);
  }
  return provider;
}
