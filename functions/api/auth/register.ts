import { handleApiRequest, type WorkerEnv } from "../../../src/worker";

interface PagesContext {
  request: Request;
  env: WorkerEnv;
}

export const onRequestPost = async (context: PagesContext): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};

export const onRequestOptions = onRequestPost;
export const onRequest = onRequestPost;
