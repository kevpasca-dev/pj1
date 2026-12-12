import { proxyDownload } from '../../download';

export async function GET(_request: Request, context: RouteContext<'/unduh/impor/[jobId]'>) {
  const { jobId } = await context.params;
  if (!/^\d{1,12}$/.test(jobId)) return new Response('ID impor tidak valid', { status: 400 });
  return proxyDownload(`/employees/import/${jobId}/errors`);
}
