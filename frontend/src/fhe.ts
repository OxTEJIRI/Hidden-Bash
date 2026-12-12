// Thin wrapper around Zama's relayer SDK: encrypt bids, decrypt your own chips,
// and fetch public decryptions (with KMS proofs) that the contract verifies.
import { createInstance, initSDK, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import type { JsonRpcSigner } from "ethers";

let instancePromise: Promise<FhevmInstance> | null = null;

export function getFhe(): Promise<FhevmInstance> {
  if (!instancePromise) {
    instancePromise = (async () => {
      await initSDK();
      return createInstance({
        ...SepoliaConfig,
        network: window.ethereum ?? "https://ethereum-sepolia-rpc.publicnode.com",
      });
    })();
    instancePromise.catch(() => (instancePromise = null));
  }
  return instancePromise;
}

export async function encryptBid(contract: string, user: string, amount: number) {
  const fhe = await getFhe();
  const input = fhe.createEncryptedInput(contract, user);
  input.add32(amount);
  const { handles, inputProof } = await input.encrypt();
  return { handle: handles[0], inputProof };
}

// One signature per session lets the player decrypt their own values without more popups.
type Permit = { privateKey: string; publicKey: string; signature: string; start: number; days: number; user: string };
let permit: Permit | null = null;

async function getPermit(contract: string, signer: JsonRpcSigner): Promise<Permit> {
  const user = await signer.getAddress();
  if (permit && permit.user === user) return permit;
  const fhe = await getFhe();
  const kp = fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip712 = fhe.createEIP712(kp.publicKey, [contract], start, days);
  const signature = await signer.signTypedData(
    eip712.domain,
    { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
    eip712.message,
  );
  permit = { privateKey: kp.privateKey, publicKey: kp.publicKey, signature, start, days, user };
  return permit;
}

export async function decryptMine(contract: string, signer: JsonRpcSigner, handle: string): Promise<bigint> {
  const fhe = await getFhe();
  const p = await getPermit(contract, signer);
  const res = await withRetry(
    () =>
      fhe.userDecrypt(
        [{ handle, contractAddress: contract }],
        p.privateKey,
        p.publicKey,
        p.signature.replace("0x", ""),
        [contract],
        p.user,
        p.start,
        p.days,
      ),
    6,
  );
  return BigInt(res[handle as `0x${string}`] as bigint | number | string);
}

// Right after a transaction the relayer needs a few seconds before a new ciphertext can be
// decrypted ("not allowed for public decryption"), so keep trying for up to a minute.
async function withRetry<T>(fn: () => Promise<T>, tries = 12, delayMs = 5000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function publicDecrypt(handle: string) {
  const fhe = await getFhe();
  const res = await withRetry(() => fhe.publicDecrypt([handle]));
  return { value: res.clearValues[handle as `0x${string}`], proof: res.decryptionProof };
}
