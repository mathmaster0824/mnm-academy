const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const bucket = '/r2/buckets/mnm-textbook-test';

async function cloudflare(path, label) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    headers:{authorization:`Bearer ${token}`}, redirect:'error', signal:AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.success !== true) throw new Error(`${label} failed (HTTP ${response.status}).`);
  return body.result;
}

try {
  if (typeof account !== 'string' || !/^[0-9a-f]{32}$/.test(account) || !token) {
    throw new Error('Set CLOUDFLARE_ACCOUNT_ID and the Cloudflare deployment token.');
  }
  const [subdomain, worker, managed, custom] = await Promise.all([
    cloudflare('/workers/subdomain','Test Worker subdomain lookup'),
    cloudflare('/workers/scripts/mnm-textbook-test-api/settings','Test Worker settings lookup'),
    cloudflare(`${bucket}/domains/managed`,'Test R2 public URL lookup'),
    cloudflare(`${bucket}/domains/custom`,'Test R2 custom domain lookup'),
  ]);
  if (subdomain?.subdomain !== 'jihagondu' || !worker?.bindings?.some(binding =>
    binding.type === 'r2_bucket' && binding.name === 'TEXTBOOK_BUCKET' && binding.bucket_name === 'mnm-textbook-test')) {
    throw new Error('The Cloudflare account or existing test Worker binding does not match the preview.');
  }
  if (managed?.enabled !== false || !Array.isArray(custom?.domains) || custom.domains.length !== 0) {
    throw new Error('The test R2 bucket must have its public URL disabled and no custom domains.');
  }
  console.log('Verified the existing test Worker and private R2 settings.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
