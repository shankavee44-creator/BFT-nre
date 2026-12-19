import { handleApiRequest, type WorkerEnv } from "../../src/worker";

export const onRequest = async (context: {
  request: Request;
  env: WorkerEnv;
}): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};
