import type { ProviderAdapter } from './providers.ts';
import { apiJson, publicProviderFetch, ProviderError, readUpstreamErrorCode, withErrorMeta } from './network.ts';

/** Synchronous image generation on OpenAI-compatible gateways often takes 45-180s. */
export const COMPATIBLE_IMAGE_TIMEOUT_MS = 300_000;
export const COMPATIBLE_AUDIO_TIMEOUT_MS = 180_000;

/** Explicit OpenAI-compatible image/speech operations; never guesses a video protocol. */
export const compatibleProvider: ProviderAdapter = {
  async generate(job, context) {
    if (!context.baseUrl) throw new Error('Provider API URL is required');
    const fetcher = context.fetcher === fetch ? publicProviderFetch : context.fetcher;
    const headers = { Authorization: `Bearer ${context.key}`, 'Content-Type': 'application/json' };
    const parameters = { ...job.model.defaults, ...job.parameters };
    if (job.modality === 'audio' && (typeof parameters.voice !== 'string' || !parameters.voice.trim())) {
      throw withErrorMeta(new Error('Choose a voice in parameters.voice'), { upstreamCode: 'invalid_request', errorSource: 'local' });
    }
    await context.progress('submitting');
    if (job.modality === 'audio') {
      const audioSignal = AbortSignal.any([context.signal, AbortSignal.timeout(COMPATIBLE_AUDIO_TIMEOUT_MS)]);
      const init: RequestInit = { method: 'POST', headers, redirect: 'error', signal: audioSignal,
        body: JSON.stringify({ ...parameters, model: job.model.modelId, input: job.prompt }) };
      const response = fetcher === publicProviderFetch
        ? await publicProviderFetch(context.baseUrl + '/audio/speech', init, COMPATIBLE_AUDIO_TIMEOUT_MS)
        : await fetcher(context.baseUrl + '/audio/speech', init);
      if (!response.ok) {
        const upstreamCode = await readUpstreamErrorCode(response);
        throw new ProviderError(`Provider HTTP ${response.status}`, response.status, upstreamCode, 'api');
      }
      return [Buffer.from(await response.arrayBuffer())];
    }
    if (job.modality !== 'image') throw new Error('This compatible provider supports image generation and speech only');
    const result = await apiJson(fetcher, context.baseUrl + '/images/generations', { method: 'POST', headers, signal: context.signal,
      body: JSON.stringify({ ...parameters, model: job.model.modelId, prompt: job.prompt }) }, { timeoutMs: COMPATIBLE_IMAGE_TIMEOUT_MS });
    if (!Array.isArray(result.data) || !result.data.length) throw new Error('Provider returned no images');
    return result.data.slice(0, 8).map((image: { b64_json?: string; url?: string }) => {
      if (typeof image.b64_json === 'string') return Buffer.from(image.b64_json, 'base64');
      if (typeof image.url === 'string') return image.url;
      throw new Error('Provider returned an unsupported image response');
    });
  },
};
