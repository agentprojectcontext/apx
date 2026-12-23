// A throwaway certificate for a TLS server in a test, written by hand (DER): nothing here needs openssl, and no key
// is kept in the repository.
import { generateKeyPairSync, sign } from "node:crypto";

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const seq = (...parts: Buffer[]) => der(0x30, ...parts);
const ECDSA_SHA256 = seq(der(6, Buffer.from("2a8648ce3d040302", "hex")));

/** Certificate and key for `host`, as one PEM, signed by itself. */
export function testCertificate(host: string): string {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const name = seq(der(0x31, seq(der(6, Buffer.from("550403", "hex")), der(12, Buffer.from(host)))));
  const alt = seq(der(0x82, Buffer.from(host)));
  const body = seq(
    der(0xa0, der(2, Buffer.from([2]))),
    der(2, Buffer.from([1])),
    ECDSA_SHA256,
    name,
    seq(der(0x17, Buffer.from("200101000000Z")), der(0x17, Buffer.from("491231000000Z"))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, seq(seq(der(6, Buffer.from("551d11", "hex")), der(4, alt)))),
  );
  const signature = der(3, Buffer.from([0]), sign("sha256", body, privateKey));
  const lines = seq(body, ECDSA_SHA256, signature).toString("base64").replace(/.{64}/g, "$&\n");
  const key = privateKey.export({ type: "pkcs8", format: "pem" });
  return `-----BEGIN CERTIFICATE-----\n${lines.trim()}\n-----END CERTIFICATE-----\n${key}`;
}
