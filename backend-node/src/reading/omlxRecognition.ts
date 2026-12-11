import { z } from 'zod';
import { CombModelUnavailableError } from '../shared/errors.js';
import { encodePng } from '../pages/page.js';
import { isEmptyRaster, type Raster } from '../shared/raster.js';
import { millisecondsSince, startTimer } from '../shared/timing.js';
import type { AllowedCharacters } from './allowedCharacters.js';
import type { CropReader, ReadCropOptions, Reading } from './types.js';

export const OMLX_COMB_ENGINE_NAME = 'omlx-comb';
// The comb model was trained and tested with exactly this prompt, greedy decoding and answer length.
const READ_PROMPT = 'OCR:';
const GREEDY_TEMPERATURE = 0;
const MAX_ANSWER_TOKENS = 48;
// The first request after oMLX starts also loads the model, which takes a few seconds.
const REQUEST_TIMEOUT_MS = 30_000;
const UNREADABLE_CONFIDENCE = 0;
const WHITESPACE_RUN = /\s+/g;
const CHAT_COMPLETIONS_PATH = '/v1/chat/completions';

/** Where the oMLX server is and which of its models reads comb fields. */
export type OmlxConnection = { url: string; model: string; apiKey: string | undefined };

const choiceSchema = z.object({
  message: z.object({ content: z.string() }),
  logprobs: z.object({ content: z.array(z.object({ logprob: z.number() })).nullish() }).nullish(),
});

const chatCompletionSchema = z.object({ choices: z.tuple([choiceSchema], choiceSchema) });

type ModelAnswer = { text: string; tokenLogprobs: number[] };

const toHeaders = (apiKey: string | undefined): Record<string, string> =>
  apiKey === undefined
    ? { 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };

const withoutTrailingSlash = (url: string): string => (url.endsWith('/') ? url.slice(0, -1) : url);

const postJson = async (
  { url, apiKey }: OmlxConnection,
  path: string,
  body: string,
): Promise<unknown> => {
  const response = await fetch(`${withoutTrailingSlash(url)}${path}`, {
    method: 'POST',
    body,
    headers: toHeaders(apiKey),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((): never => {
    throw new CombModelUnavailableError(url);
  });
  if (!response.ok) {
    throw new CombModelUnavailableError(url);
  }
  return response.json().catch((): never => {
    throw new CombModelUnavailableError(url);
  });
};

const toChatRequest = (model: string, png: Buffer) => ({
  model,
  temperature: GREEDY_TEMPERATURE,
  max_tokens: MAX_ANSWER_TOKENS,
  logprobs: true,
  messages: [
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } },
        { type: 'text', text: READ_PROMPT },
      ],
    },
  ],
});

const askModel = async (connection: OmlxConnection, png: Buffer): Promise<ModelAnswer> => {
  const body = JSON.stringify(toChatRequest(connection.model, png));
  const parsed = chatCompletionSchema.safeParse(
    await postJson(connection, CHAT_COMPLETIONS_PATH, body),
  );
  if (!parsed.success) {
    throw new CombModelUnavailableError(connection.url);
  }
  const [choice] = parsed.data.choices;
  return {
    text: choice.message.content,
    tokenLogprobs: choice.logprobs?.content?.map((token) => token.logprob) ?? [],
  };
};

/** The model writes upper case, with one space between name words, as in its training labels. */
const normaliseAnswer = (text: string): string =>
  text.toUpperCase().replace(WHITESPACE_RUN, ' ').trim();

const hasOnlyAllowedCharacters = (
  text: string,
  allowedCharacters: AllowedCharacters | undefined,
): boolean =>
  allowedCharacters === undefined || [...text].every((character) => allowedCharacters.has(character));

/**
 * As for Paddle, the least certain token's probability: one doubtful character is enough. The
 * model cannot be steered to a field's characters as Paddle is, so an answer holding any other
 * character goes for review instead of being changed.
 */
const toConfidence = (
  text: string,
  tokenLogprobs: readonly number[],
  allowedCharacters: AllowedCharacters | undefined,
): number => {
  const isUnreadable = text === '' || tokenLogprobs.length === 0;
  if (isUnreadable || !hasOnlyAllowedCharacters(text, allowedCharacters)) {
    return UNREADABLE_CONFIDENCE;
  }
  return Math.exp(Math.min(...tokenLogprobs));
};

/**
 * Reads a cropped comb field with a vision-language model served by oMLX. Unlike for Paddle, the
 * crop is not cut to its writing: the model was trained on whole field crops.
 */
export const createOmlxRecognitionEngine = (connection: OmlxConnection): CropReader => {
  const read = async (crop: Raster, { allowedCharacters }: ReadCropOptions = {}): Promise<Reading> => {
    const startedAt = startTimer();
    const toReading = (text: string, confidence: number): Reading => ({
      engine: OMLX_COMB_ENGINE_NAME,
      model: connection.model,
      text,
      confidence,
      durationMs: millisecondsSince(startedAt),
    });
    if (isEmptyRaster(crop)) {
      return toReading('', UNREADABLE_CONFIDENCE);
    }
    const answer = await askModel(connection, await encodePng(crop));
    const text = normaliseAnswer(answer.text);
    return toReading(text, toConfidence(text, answer.tokenLogprobs, allowedCharacters));
  };

  return { name: OMLX_COMB_ENGINE_NAME, read };
};
