import type {IncomingMessage, ServerResponse} from 'node:http';
import {createAiHandler} from '../server/ai.js';
import {serveWebHandler} from '../server/http-function.js';

const handler = createAiHandler();
export default function ai(request: IncomingMessage & {body?: unknown}, response: ServerResponse) {
  return serveWebHandler(handler, request, response);
}
