import { proxyDownload } from '../download';

export function GET() {
  return proxyDownload('/employees/import/template');
}
