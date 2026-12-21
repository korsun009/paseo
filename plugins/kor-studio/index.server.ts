import type { PluginServerContext, PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  detailRpc,
  modelsRpc,
  historyRpc,
  startRpc,
  cancelRpc,
  previewRpc,
} from "./shared/studio.js";

async function checkJob(
  { project, session, id }: { project: string; session: string; id: string },
  context: PluginHandlerContext,
) {
  const job = await context.paseo.providers.getStudioJob(id);
  if (job.project !== project || job.session !== session)
    throw new Error("Задание недоступно в этой сессии.");
  return job;
}
export default function contribute(server: PluginServerContext) {
  server.handle(detailRpc, checkJob);
  server.handle(modelsRpc, (filter, { paseo }) => paseo.providers.listStudioModels(filter));
  server.handle(historyRpc, async (filter, { paseo }) => {
    const jobs = await paseo.providers.listStudioJobs(filter);
    return jobs.filter((job) => job.project === filter.project);
  });
  server.handle(startRpc, (input, { paseo }) => paseo.providers.startStudioJob(input));
  server.handle(cancelRpc, async (input, context) => {
    await checkJob(input, context);
    return context.paseo.providers.cancelStudioJob(input.id);
  });
  server.handle(previewRpc, async (input, context) => {
    await checkJob(input, context);
    return context.paseo.providers.readStudioPreview(input.id, input.index);
  });
  return () => {};
}
