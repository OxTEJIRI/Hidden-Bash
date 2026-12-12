import { BrowserProvider, Contract, JsonRpcSigner } from "ethers";
import abi from "./abi.json";

// Live Sepolia deployment. Override with VITE_CONTRACT_ADDRESS in frontend/.env to use your own.
export const CONTRACT_ADDRESS: string =
  import.meta.env.VITE_CONTRACT_ADDRESS || "0x7923B4eEf763b74271c5Ca94dF15eE48B4808e71";
export const SEPOLIA_CHAIN_ID = 11155111n;
export const EXPLORER = "https://sepolia.etherscan.io";

export enum Phase {
  Lobby,
  SnatchBidding,
  SnatchRevealing,
  PotatoPassing,
  PotatoChecking,
  Ended,
}

export type RoomState = {
  host: string;
  phase: Phase;
  lot: number;
  holder: number;
  thrower: number;
  passCount: number;
  deadline: number;
  players: string[];
  scores: number[];
  hasBid: boolean[];
};

declare global {
  interface Window {
    ethereum?: any;
  }
}

export type Wallet = { provider: BrowserProvider; signer: JsonRpcSigner; address: string; game: Contract };

export async function connectWallet(): Promise<Wallet> {
  if (!window.ethereum) throw new Error("No wallet found. Install MetaMask or Rabby to play.");
  const provider = new BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  const net = await provider.getNetwork();
  if (net.chainId !== SEPOLIA_CHAIN_ID) {
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
    } catch {
      throw new Error("Please switch your wallet to the Sepolia testnet.");
    }
    return connectWallet();
  }
  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  const game = new Contract(CONTRACT_ADDRESS, abi, signer);
  return { provider, signer, address, game };
}

export async function readRoom(game: Contract, roomId: bigint): Promise<RoomState> {
  const r = await game.getRoom(roomId);
  return {
    host: r.host,
    phase: Number(r.phase),
    lot: Number(r.lot),
    holder: Number(r.holder),
    thrower: Number(r.thrower),
    passCount: Number(r.passCount),
    deadline: Number(r.deadline),
    players: [...r.players],
    scores: r.scores.map(Number),
    hasBid: [...r.hasBid],
  };
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
