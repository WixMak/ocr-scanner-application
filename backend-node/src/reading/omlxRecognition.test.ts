import { jest } from '@jest/globals';
import { CombModelUnavailableError } from '../shared/errors.js';
import { createRaster } from '../shared/raster.js';
import { digitsFormat } from '../test/formats.js';
import { allowedCharactersFor } from './allowedCharacters.js';
import {
  createOmlxRecognitionEngine,
  OMLX_COMB_ENGINE_NAME,
  type OmlxConnection,
} from './omlxRecognition.js';

const CROP = createRaster(40, 20, 3, 255);
const EMPTY_CROP = createRaster(0, 0, 3, 255);
const CONNECTION: OmlxConnection = {
  url: 'http://127.0.0.1:8765',
  model: 'paddleocr-vl-empf-2026-12-07.1',
  apiKey: undefined,
};
const DIGITS = allowedCharactersFor('text', digitsFormat());

const toChatAnswer = (content: string, tokenLogprobs: number[] | null) => ({
  choices: [
    {
      message: { content },
      logprobs:
        tokenLogprobs === null ? null : { content: tokenLogprobs.map((logprob) => ({ logprob })) },
    },
  ],
});

const answerWith = (body: unknown, status = 200) =>
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const toSentRequest = (fetchSpy: ReturnType<typeof answerWith>) => {
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  const body: unknown = JSON.parse(String(init?.body));
  return { url, headers: init?.headers, body };
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('createOmlxRecognitionEngine', () => {
  it('asks the comb model to read the crop as it was trained', async () => {
    const fetchSpy = answerWith(toChatAnswer('024', [-0.01]));

    await createOmlxRecognitionEngine(CONNECTION).read(CROP);

    const { url, headers, body } = toSentRequest(fetchSpy);
    expect(url).toBe('http://127.0.0.1:8765/v1/chat/completions');
    expect(headers).toEqual({ 'Content-Type': 'application/json' });
    expect(body).toMatchObject({
      model: CONNECTION.model,
      temperature: 0,
      max_tokens: 48,
      logprobs: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) } },
            { type: 'text', text: 'OCR:' },
          ],
        },
      ],
    });
  });

  it('sends the API key and ignores a slash at the end of the URL', async () => {
    const fetchSpy = answerWith(toChatAnswer('024', [-0.01]));
    const engine = createOmlxRecognitionEngine({
      ...CONNECTION,
      url: 'http://127.0.0.1:8765/',
      apiKey: 'test-key',
    });

    await engine.read(CROP);

    const { url, headers } = toSentRequest(fetchSpy);
    expect(url).toBe('http://127.0.0.1:8765/v1/chat/completions');
    expect(headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer test-key' });
  });

  it("gives the tidied answer, with the least certain token's probability as confidence", async () => {
    answerWith(toChatAnswer('  n369900(3)\n', [-0.01, -0.2, -0.05]));

    const reading = await createOmlxRecognitionEngine(CONNECTION).read(CROP);

    expect(reading).toMatchObject({
      engine: OMLX_COMB_ENGINE_NAME,
      model: CONNECTION.model,
      text: 'N369900(3)',
    });
    expect(reading.confidence).toBeCloseTo(Math.exp(-0.2));
  });

  it('keeps one space between name words', async () => {
    answerWith(toChatAnswer('chan   tai\tman', [-0.01]));

    const reading = await createOmlxRecognitionEngine(CONNECTION).read(CROP);

    expect(reading.text).toBe('CHAN TAI MAN');
  });

  it.each([
    ['a character the field does not allow', toChatAnswer('Q234', [-0.01]), DIGITS],
    ['no token probabilities', toChatAnswer('0234', null), DIGITS],
    ['an empty answer', toChatAnswer('', [-0.01]), DIGITS],
  ])('gives no confidence for %s, so the value goes for review', async (_, answer, allowed) => {
    answerWith(answer);

    const reading = await createOmlxRecognitionEngine(CONNECTION).read(CROP, {
      allowedCharacters: allowed,
    });

    expect(reading.confidence).toBe(0);
  });

  it('accepts any character for a field that allows any', async () => {
    answerWith(toChatAnswer('Q234', [-0.01]));

    const reading = await createOmlxRecognitionEngine(CONNECTION).read(CROP);

    expect(reading).toMatchObject({ text: 'Q234', confidence: Math.exp(-0.01) });
  });

  it('reads an empty crop as unreadable without asking the server', async () => {
    const fetchSpy = answerWith(toChatAnswer('024', [-0.01]));

    const reading = await createOmlxRecognitionEngine(CONNECTION).read(EMPTY_CROP);

    expect(reading).toMatchObject({
      engine: OMLX_COMB_ENGINE_NAME,
      model: CONNECTION.model,
      text: '',
      confidence: 0,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a server that cannot be reached as unavailable', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

    await expect(createOmlxRecognitionEngine(CONNECTION).read(CROP)).rejects.toBeInstanceOf(
      CombModelUnavailableError,
    );
  });

  it.each([
    ['an error status', () => answerWith({ error: 'model not found' }, 404)],
    ['an answer with no choices', () => answerWith({ choices: [] })],
    [
      'a body that is not JSON',
      () =>
        jest
          .spyOn(globalThis, 'fetch')
          .mockImplementation(async () => new Response('<html>proxy error</html>')),
    ],
  ])('reports %s as unavailable', async (_, answer) => {
    answer();

    await expect(createOmlxRecognitionEngine(CONNECTION).read(CROP)).rejects.toMatchObject({
      code: 'ocr_engine_unavailable',
      status: 503,
    });
  });
});
