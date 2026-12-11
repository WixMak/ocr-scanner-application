import { z } from 'zod';
import { boundingBoxSchema } from '../shared/schemas.js';
import { alignFieldArea } from './fieldAlignment.js';

const rasterSchema = z.object({
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  channels: z.union([z.literal(1), z.literal(3)]),
  // `z.instanceof` would type the data as backed by an ArrayBuffer; pages arrive in shared memory.
  data: z.custom<Uint8Array>((value) => value instanceof Uint8Array, 'Expected a Uint8Array'),
});

/** Sent to a worker: line up one field area of a filled page with the blank form. */
export const alignmentTaskSchema = z.object({
  taskId: z.number().int(),
  filledPage: rasterSchema,
  blankPage: rasterSchema,
  area: boundingBoxSchema,
});

/** Sent back by a worker: ready once OpenCV has loaded, then one reply per task. */
export const workerReplySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready') }),
  z.object({
    kind: z.literal('aligned'),
    taskId: z.number().int(),
    fieldArea: z.object({
      origin: z.object({ x: z.number(), y: z.number() }),
      image: rasterSchema,
    }),
  }),
  z.object({ kind: z.literal('failed'), taskId: z.number().int(), errorMessage: z.string() }),
]);

export type AlignmentTask = z.infer<typeof alignmentTaskSchema>;
export type WorkerReply = z.infer<typeof workerReplySchema>;

/** No task could be read from the message, so the reply cannot name one. */
export const UNKNOWN_TASK_ID = -1;

/** What a worker does with each message: line the field up, or say why it could not. */
export const runAlignmentTask = (message: unknown): WorkerReply => {
  const parsed = alignmentTaskSchema.safeParse(message);
  if (!parsed.success) {
    return { kind: 'failed', taskId: UNKNOWN_TASK_ID, errorMessage: String(parsed.error) };
  }
  const { taskId, filledPage, blankPage, area } = parsed.data;
  try {
    return { kind: 'aligned', taskId, fieldArea: alignFieldArea(filledPage, blankPage, area) };
  } catch (error) {
    return { kind: 'failed', taskId, errorMessage: String(error) };
  }
};
