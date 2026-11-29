import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

/**
 * Dedicated Web Worker for WebLLM SLM execution.
 * Keeps WebGPU shader compilation, tokenization, and weight streaming off the main UI thread.
 */
const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (msg: MessageEvent) => {
  handler.onmessage(msg);
};
