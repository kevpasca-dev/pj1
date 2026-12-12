// Membuat pasangan kunci VAPID untuk Web Push (T-08.08). Salin hasilnya ke apps/api/.env.
// Kunci privat bersifat rahasia: jangan di-commit atau dibagikan.
import { generateVAPIDKeys } from 'web-push';

const { publicKey, privateKey } = generateVAPIDKeys();
console.log('# Tempel ke apps/api/.env');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
