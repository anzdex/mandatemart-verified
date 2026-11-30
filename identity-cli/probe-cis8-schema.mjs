import fs from 'node:fs';
import { ConcordiumGRPCWebClient, ModuleReference, displayTypeSchemaTemplate } from '@concordium/web-sdk';
const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
const ref = ModuleReference.fromHexString('3236c12fade1b559935906df2e0e43a372234eac5d40599d6e6cb12cdd6b9afd');
const schema = await client.getEmbeddedSchema(ref);
console.log('schema present:', !!schema, 'bytes:', schema?.value?.length ?? schema?.length);
const raw = schema?.value ?? schema;
if (raw) {
  fs.writeFileSync('cis8-schema.bin', Buffer.from(raw));
  try {
    const text = displayTypeSchemaTemplate(raw.buffer ?? raw);
    console.log(text.slice(0, 6000));
    fs.writeFileSync('cis8-schema.txt', text);
  } catch (e) { console.log('display failed:', String(e).slice(0, 200)); }
}
