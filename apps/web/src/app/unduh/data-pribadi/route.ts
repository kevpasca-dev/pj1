import { proxyDownload } from '../download';

/** Salinan data pribadi pengguna yang login (JSON, hak akses UU PDP). */
export function GET() {
  return proxyDownload('/me/data-export');
}
