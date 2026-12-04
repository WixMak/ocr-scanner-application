import { TestEnvironment } from 'jest-environment-jsdom';

// jsdom has no web streams or text encoding, which the app needs to read extraction results as they
// arrive; browsers have them, so the tests borrow Node's.
export default class JsdomWithStreamsEnvironment extends TestEnvironment {
  constructor(...environmentArguments) {
    super(...environmentArguments);
    Object.assign(this.global, { ReadableStream, TextEncoder, TextDecoder });
  }
}
