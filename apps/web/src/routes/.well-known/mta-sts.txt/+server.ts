// MTA-STS policy for mail to @redports.app, served at
// https://mta-sts.redports.app/.well-known/mta-sts.txt. "testing" asks
// senders to report TLS problems (see the _smtp._tls DNS record) without
// refusing delivery.
const POLICY = ["version: STSv1", "mode: testing", "mx: mx00.ionos.co.uk", "mx: mx01.ionos.co.uk", "max_age: 86400", ""].join(
  "\r\n",
);

export function GET(): Response {
  return new Response(POLICY, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
