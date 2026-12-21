import { handleApiRequest, type WorkerEnv } from "../../../src/worker";

interface PagesContext {
  request: Request;
  env: WorkerEnv;
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};

export const onRequestOptions = onRequestGet;
export const onRequest = onRequestGet;
