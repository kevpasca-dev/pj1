import { redirectToDocument } from '../../../download';

export async function GET(
  _request: Request,
  context: RouteContext<'/unduh/dokumen/[employeeId]/[documentId]'>,
) {
  const { employeeId, documentId } = await context.params;
  return redirectToDocument(employeeId, documentId);
}
