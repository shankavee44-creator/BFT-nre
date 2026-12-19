import { handleApiRequest, type WorkerEnv } from "../../src/worker";

interface PagesContext {
  request: Request;
  env: WorkerEnv;
}

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};

export const onRequestGet = onRequest;
export const onRequestPost = onRequest;
export const onRequestPut = onRequest;
export const onRequestDelete = onRequest;
export const onRequestPatch = onRequest;
export const onRequestOptions = onRequest;
