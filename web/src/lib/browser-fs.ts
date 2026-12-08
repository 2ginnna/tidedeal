export function readFileSync(): never {
  throw new Error("Local keypair files are unavailable in the browser. Connect a wallet to sign.");
}
